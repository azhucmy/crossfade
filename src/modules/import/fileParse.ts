/**
 * 叠影 Crossfade · 文件导入解析
 *
 * 依据：《crossfade 改进需求 3.0》需求 1
 * 「导入界面中的『从文件导入』功能应当可以导入 word、pdf 等主流文本文件。」
 *
 * ── 为什么要自己解析 ──────────────────────────────────────────────
 * 导入页是纯前端单文件应用（无后端），因此不能依赖服务端转换。
 * 这里用浏览器原生能力就地解析：
 * - 纯文本类（.txt/.md/.json/.csv）：直接 file.text()
 * - Word 2007+（.docx）：本质是 ZIP，内含 word/document.xml。
 *   用 DecompressionStream('deflate-raw') 解压，再用 DOMParser 取 <w:t> 文本。
 * - Word 97-2003（.doc）：OLE2 复合文档，解析成本高。
 *   这里做「尽力而为」的文本扫描（抽取可打印字符串），失败时给出明确指引。
 * - PDF：用轻量扫描器提取文本串（支持 FlateDecode 解压与 ToUnicode 映射的常见情形）。
 *   扫描件（图片型 PDF）无法提取文字，会给出明确提示而不是静默失败。
 *
 * ── 设计约束 ─────────────────────────────────────────────────────
 * 1. 解析全部为**纯函数**，便于单元测试（不依赖 DOM / File 对象）。
 * 2. 任何失败都必须返回**可执行的错误提示**（发生了什么 + 用户能做什么），
 *    遵循交互原则 P-03 与统一错误码层。
 * 3. 大文件必须设上限，避免卡死主线程或撑爆内存。
 */

import { fixed, translate, type Locale } from '../../shared/i18n'
import { decodeText, inflateRaw } from './binary'
import { extractPdfText } from './pdfText'

/** 从字节数组解码为文本（保留旧导出路径，兼容既有调用方） */
export { decodeText }
/** PDF 文本提取（保留旧导出路径，兼容既有调用方） */
export { extractPdfText }

/** 导入失败时的错误类别 */
export type FileParseErrorKind =
  /** 不支持的文件类型 */
  | 'unsupported'
  /** 文件为空 */
  | 'empty'
  /** 文件超过大小上限 */
  | 'too-large'
  /** 解析过程出错（文件损坏、加密等） */
  | 'parse-failed'
  /** 解析成功但没取到任何文字（例如扫描件 PDF） */
  | 'no-text'

/**
 * 错误消息的**参数化模板**。
 *
 * 模板本身是 i18n 键（简体中文原文），由界面层用 t() 翻译；
 * 变量（如文件名、大小）由解析层填充。
 *
 * 之所以不在解析层直接写死完整句子：
 * 解析层拿不到当前语言，而用户切到英文后仍看到中文提示就是缺陷。
 */
export interface FileParseErrorTemplate {
  /** i18n 键（简体中文原文） */
  key: string
  /** 模板变量 */
  vars?: Record<string, string | number>
}

/** 解析结果 */
export type FileParseResult =
  | { ok: true; text: string; kind: FileKind }
  | {
      ok: false
      kind: FileParseErrorKind
      /** 供界面翻译的错误模板 */
      template: FileParseErrorTemplate
    }

/** 识别出的文件类型 */
export type FileKind =
  | 'text'
  | 'markdown'
  | 'json'
  | 'csv'
  | 'docx'
  | 'doc'
  | 'pdf'
  | 'html'
  | 'rtf'

/** 单个文件的大小上限（10 MB） */
export const MAX_FILE_SIZE = 10 * 1024 * 1024

/**
 * 支持的文件类型 → 扩展名。
 *
 * 说明：accept 属性只负责「让用户在系统文件选择器里少看到无关文件」，
 * 真正能不能解析由本模块判断（不能只信扩展名）。
 */
export const SUPPORTED_EXTENSIONS = [
  '.txt',
  '.md',
  '.markdown',
  '.json',
  '.csv',
  '.docx',
  '.doc',
  '.pdf',
  '.html',
  '.htm',
  '.rtf',
] as const

/** 供 <input type="file"> 使用的 accept 值 */
export const FILE_ACCEPT = SUPPORTED_EXTENSIONS.join(',')

/** 文件类型 → 中文显示名（仅用于日志与内部提示，走 zh() 语义） */
const KIND_LABEL: Record<FileKind, string> = {
  text: fixed('纯文本'),
  markdown: 'Markdown',
  json: 'JSON',
  csv: 'CSV',
  docx: fixed('Word 文档'),
  doc: fixed('Word 97-2003 文档'),
  pdf: 'PDF',
  html: fixed('网页'),
  rtf: 'RTF',
}

/**
 * 按扩展名推断文件类型。
 *
 * @param filename 文件名
 * @returns 推断出的类型；不认识时返回 null
 */
export function detectKindByExtension(filename: string): FileKind | null {
  const lower = filename.toLowerCase()
  const dot = lower.lastIndexOf('.')
  if (dot < 0) return null
  const ext = lower.slice(dot)

  switch (ext) {
    case '.txt':
      return 'text'
    case '.md':
    case '.markdown':
      return 'markdown'
    case '.json':
      return 'json'
    case '.csv':
      return 'csv'
    case '.docx':
      return 'docx'
    case '.doc':
      return 'doc'
    case '.pdf':
      return 'pdf'
    case '.html':
    case '.htm':
      return 'html'
    case '.rtf':
      return 'rtf'
    default:
      return null
  }
}

/**
 * 按文件头（magic number）嗅探真实类型。
 *
 * 为什么要嗅探：用户可能把 .docx 改名成 .txt，
 * 只看扩展名会走进错误的解析分支。
 *
 * @param bytes 文件前若干字节
 * @returns 嗅探出的类型；无法判定时返回 null
 */
export function detectKindByMagic(bytes: Uint8Array): FileKind | null {
  // PDF: "%PDF-"
  if (
    bytes.length >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  ) {
    return 'pdf'
  }

  // ZIP（.docx 的容器）："PK\x03\x04"
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07)
  ) {
    return 'docx'
  }

  // OLE2 复合文档（.doc）：D0 CF 11 E0 A1 B1 1A E1
  if (
    bytes.length >= 8 &&
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0 &&
    bytes[4] === 0xa1 &&
    bytes[5] === 0xb1 &&
    bytes[6] === 0x1a &&
    bytes[7] === 0xe1
  ) {
    return 'doc'
  }

  // RTF："{\rtf"
  if (
    bytes.length >= 5 &&
    bytes[0] === 0x7b &&
    bytes[1] === 0x5c &&
    bytes[2] === 0x72 &&
    bytes[3] === 0x74 &&
    bytes[4] === 0x66
  ) {
    return 'rtf'
  }

  // HTML：出现 <html 或 <!doctype（宽松匹配，前面可能有 BOM/空白）
  const head = new TextDecoder('utf-8', { fatal: false }).decode(
    bytes.subarray(0, Math.min(bytes.length, 1024)),
  ).toLowerCase()
  if (head.includes('<html') || head.includes('<!doctype html')) {
    return 'html'
  }

  return null
}

/**
 * 统一错误构造。
 *
 * @param kind 错误类别
 * @param key i18n 键（简体中文原文）
 * @param vars 模板变量
 */
function fail(
  kind: FileParseErrorKind,
  key: string,
  vars?: Record<string, string | number>,
): {
  ok: false
  kind: FileParseErrorKind
  template: FileParseErrorTemplate
} {
  return { ok: false, kind, template: { key, vars } }
}

/**
 * 判断字节数组是不是合法 ZIP（用于区分 docx 与其他 zip）。
 *
 * @param bytes 原始字节
 * @returns 是否为 ZIP
 */
function looksLikeZip(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07)
  )
}

/**
 * 解析 ZIP 中央目录，取出指定条目。
 *
 * 只支持 ZIP 规范里最常见的「存储（stored）」与「deflate」两种压缩方式，
 * 足以覆盖 .docx。
 *
 * @param bytes zip 字节
 * @param wanted 目标条目名（如 word/document.xml）
 * @returns 条目内容；找不到时返回 null
 */
export async function readZipEntry(
  bytes: Uint8Array,
  wanted: string,
): Promise<Uint8Array | null> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

  // 从尾部倒着找 End of Central Directory（签名 0x06054b50）
  const eocdSig = 0x06054b50
  let eocd = -1
  const searchStart = Math.max(0, bytes.length - 66000)
  for (let i = bytes.length - 22; i >= searchStart; i -= 1) {
    if (view.getUint32(i, true) === eocdSig) {
      eocd = i
      break
    }
  }
  if (eocd < 0) return null

  const entryCount = view.getUint16(eocd + 10, true)
  let offset = view.getUint32(eocd + 16, true)

  for (let i = 0; i < entryCount; i += 1) {
    if (offset + 46 > bytes.length) return null
    // 中央目录文件头签名 0x02014b50
    if (view.getUint32(offset, true) !== 0x02014b50) return null

    const method = view.getUint16(offset + 10, true)
    const compressedSize = view.getUint32(offset + 20, true)
    const nameLen = view.getUint16(offset + 28, true)
    const extraLen = view.getUint16(offset + 30, true)
    const commentLen = view.getUint16(offset + 32, true)
    const localOffset = view.getUint32(offset + 42, true)

    const nameBytes = bytes.subarray(offset + 46, offset + 46 + nameLen)
    const name = new TextDecoder('utf-8').decode(nameBytes)

    if (name === wanted) {
      // 跳到本地文件头（签名 0x04034b50），数据紧随其后
      if (localOffset + 30 > bytes.length) return null
      if (view.getUint32(localOffset, true) !== 0x04034b50) return null
      const localNameLen = view.getUint16(localOffset + 26, true)
      const localExtraLen = view.getUint16(localOffset + 28, true)
      const dataStart = localOffset + 30 + localNameLen + localExtraLen
      const dataEnd = dataStart + compressedSize
      if (dataEnd > bytes.length) return null

      const raw = bytes.subarray(dataStart, dataEnd)
      if (method === 0) return raw
      if (method === 8) return await inflateRaw(raw)
      return null // 不支持其他压缩方式
    }

    offset += 46 + nameLen + extraLen + commentLen
  }

  return null
}

/**
 * 解码 XML 实体（DOMParser 兜底路径用）。
 *
 * @param s 原始文本
 * @returns 解码后的文本
 */
function decodeXmlEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) =>
      String.fromCodePoint(parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

/**
 * DOMParser 不可用时的兜底解析（正则路径）。
 *
 * 浏览器里 DOMParser 一定存在；但在 Node 测试环境、受限 WebView
 * 里可能缺失，此时用正则仍能捞出大部分正文。
 *
 * @param xml document.xml 文本
 * @returns 提取出的文本
 */
function extractDocxTextFallback(xml: string): string {
  const paragraphs = xml.match(/<w:p\b[\s\S]*?<\/w:p>/g) ?? []
  const lines = paragraphs.map((p) => {
    const texts = [...p.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)].map((m) =>
      decodeXmlEntities(m[1]),
    )
    let line = texts.join('')
    if (/<w:br\b/.test(p)) line += '\n'
    else if (/<w:tab\b/.test(p)) line += '\t'
    return line
  })
  return lines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/**
 * 从 docx 的 document.xml 中提取纯文本。
 *
 * 段落（w:p）之间插入换行，表格单元格之间插入制表符，
 * 尽量保留原文的结构信息。
 *
 * @param xml document.xml 的字节
 * @returns 提取出的文本
 */
export function extractDocxText(xml: Uint8Array): string {
  const source = decodeText(xml)
  if (typeof DOMParser === 'undefined') {
    return extractDocxTextFallback(source)
  }
  const doc = new DOMParser().parseFromString(source, 'application/xml')
  const paragraphs = doc.getElementsByTagName('w:p')

  const lines: string[] = []
  for (let i = 0; i < paragraphs.length; i += 1) {
    const p = paragraphs[i]
    // 收集段落内所有 w:t 的文本
    const texts = p.getElementsByTagName('w:t')
    let line = ''
    for (let j = 0; j < texts.length; j += 1) {
      line += texts[j].textContent ?? ''
    }
    // 换行符 w:br / 制表符 w:tab
    const brs = p.getElementsByTagName('w:br')
    const tabs = p.getElementsByTagName('w:tab')
    if (brs.length > 0) line += '\n'
    else if (tabs.length > 0) line += '\t'
    lines.push(line)
  }

  return lines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/**
 * 尽力而为地解析旧版 .doc（OLE2）。
 *
 * 说明：完整的 .doc 解析需要处理 FIB、分页表、字符表，
 * 在纯前端做到完全正确代价过高。
 * 这里退而求其次：扫描二进制中可打印的 UTF-16LE / Latin-1 字符串，
 * 至少能把大部分可见文字捞出来；完全捞不到时返回空串，
 * 由调用方给出「请另存为 .docx」的提示。
 *
 * @param bytes doc 字节
 * @returns 提取出的文本；可能为空串
 */
export function extractDocTextLoose(bytes: Uint8Array): string {
  // 优先按 UTF-16LE 抽取（Word 内部大量使用 UTF-16）
  const chunks: string[] = []
  let run = ''
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    const code = bytes[i] | (bytes[i + 1] << 8)
    if (code >= 0x20 && code !== 0x7f) {
      // 排除大量控制字符造成的噪声
      if (code < 0xd800 || code > 0xdfff) run += String.fromCharCode(code)
    } else {
      if (run.trim().length >= 4) chunks.push(run.trim())
      run = ''
    }
  }
  if (run.trim().length >= 4) chunks.push(run.trim())

  const joined = chunks.join('\n').trim()
  if (joined.length > 0) return joined

  // 退化路径：按 Latin-1 抽取连续可打印 ASCII
  const ascii: string[] = []
  let asciiRun = ''
  for (let i = 0; i < bytes.length; i += 1) {
    const b = bytes[i]
    if (b >= 0x20 && b < 0x7f) {
      asciiRun += String.fromCharCode(b)
    } else {
      if (asciiRun.trim().length >= 6) ascii.push(asciiRun.trim())
      asciiRun = ''
    }
  }
  if (asciiRun.trim().length >= 6) ascii.push(asciiRun.trim())
  return ascii.join('\n').trim()
}

/**
 * 提取 HTML 的可见文本。
 *
 * @param html HTML 源码
 * @returns 提取出的文本
 */
/**
 * 解码 HTML 实体（DOMParser 兜底路径用）。
 *
 * @param s 原始文本
 * @returns 解码后的文本
 */
function decodeHtmlEntities(s: string): string {
  return s
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) =>
      String.fromCodePoint(parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&amp;/g, '&')
}

/**
 * DOMParser 不可用时的兜底解析（正则路径）。
 *
 * @param html HTML 源码
 * @returns 提取出的文本
 */
function extractHtmlTextFallback(html: string): string {
  const cleaned = html
    .replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
  const withBreaks = cleaned.replace(
    /<\/?(p|div|br|li|tr|h[1-6]|section|article|header|footer)\b[^>]*>/gi,
    '\n',
  )
  const text = withBreaks.replace(/<[^>]+>/g, '')
  return decodeHtmlEntities(text)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/**
 * 从 HTML 中提取正文文本。
 *
 * 去掉脚本与样式，块级元素之间补换行。
 *
 * @param html HTML 源码
 * @returns 提取出的文本
 */
export function extractHtmlText(html: string): string {
  if (typeof DOMParser === 'undefined') {
    return extractHtmlTextFallback(html)
  }
  const doc = new DOMParser().parseFromString(html, 'text/html')
  // 去掉脚本与样式，它们的内容不是正文
  for (const el of Array.from(doc.querySelectorAll('script, style, noscript'))) {
    el.remove()
  }
  // 块级元素之间补换行，避免整篇挤成一行
  const blocks = doc.querySelectorAll(
    'p,div,br,li,tr,h1,h2,h3,h4,h5,h6,section,article,header,footer',
  )
  for (const el of Array.from(blocks)) {
    el.appendChild(doc.createTextNode('\n'))
  }
  return (doc.body.textContent ?? '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/**
 * 提取 RTF 的可见文本。
 *
 * RTF 用 \控制字 描述格式，真正内容是纯文本。
 * 这里跳过控制字与分组，保留可读内容。
 *
 * @param rtf RTF 源码
 * @returns 提取出的文本
 */
export function extractRtfText(rtf: string): string {
  let out = ''
  let i = 0
  // 跳过 {\rtf1 头部
  while (i < rtf.length && rtf[i] !== '\\') i += 1

  while (i < rtf.length) {
    const ch = rtf[i]
    if (ch === '\\') {
      const next = rtf[i + 1]
      if (next === undefined) break
      // \'xx 十六进制转义
      if (next === "'" && i + 3 < rtf.length) {
        const hex = rtf.slice(i + 2, i + 4)
        const code = parseInt(hex, 16)
        if (!Number.isNaN(code)) out += String.fromCharCode(code)
        i += 4
        continue
      }
      // \par \line 等换行类控制字
      if (/^[a-zA-Z]+$/.test(next)) {
        let word = next
        let j = i + 2
        while (j < rtf.length && /[a-zA-Z]/.test(rtf[j])) {
          word += rtf[j]
          j += 1
        }
        if (word === 'par' || word === 'line') out += '\n'
        // 控制字后面的数字参数要跳过
        while (j < rtf.length && /[-0-9]/.test(rtf[j])) j += 1
        i = j
        continue
      }
      // 其它转义符号
      if (next === '{' || next === '}' || next === '\\') {
        out += next
        i += 2
        continue
      }
      i += 2
      continue
    }
    if (ch === '{' || ch === '}') {
      i += 1
      continue
    }
    out += ch
    i += 1
  }

  return out
    .replace(/\r/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/**
 * 判断文本是否其实是二进制乱码。
 *
 * 某些异常 PDF 会让提取器吐出大量控制字符；
 * 与其把这种内容喂给模型，不如明确告诉用户「这份 PDF 取不到文字」。
 *
 * @param text 提取到的文本
 * @returns 是否为乱码
 */
export function looksLikeGarbage(text: string): boolean {
  const sample = text.slice(0, 4000)
  if (!sample) return true
  let bad = 0
  for (const ch of sample) {
    const code = ch.codePointAt(0) ?? 0
    if (code === 9 || code === 10 || code === 13) continue
    // 控制字符与 Unicode 私用区（PDF 内部编码常落在这一带）
    if (code < 32 || (code >= 0xe000 && code <= 0xf8ff)) {
      bad += 1
      continue
    }
    if (code >= 0xfff0 && code <= 0xffff) bad += 1
  }
  return bad / sample.length > 0.15
}

/**
 * 解析文件内容为纯文本。
 *
 * 这是本模块的主入口：接收字节与文件名，识别类型并解析。
 *
 * @param bytes 文件字节
 * @param filename 文件名（用于类型推断与错误提示）
 * @returns 解析结果（成功带文本，失败带可执行提示）
 */
export async function parseFileContent(
  bytes: Uint8Array,
  filename: string,
): Promise<FileParseResult> {
  if (bytes.length === 0) {
    return fail(
      'empty',
      fixed('文件「{file}」是空的，请换一个文件或直接粘贴内容'),
      { file: filename },
    )
  }

  if (bytes.length > MAX_FILE_SIZE) {
    const mb = (bytes.length / 1024 / 1024).toFixed(1)
    return fail(
      'too-large',
      fixed('文件「{file}」有 {mb} MB，超过 10 MB 上限，请拆分后再导入'),
      { file: filename, mb },
    )
  }

  // 优先按文件头嗅探，嗅探不到再按扩展名
  const byMagic = detectKindByMagic(bytes)
  const byExt = detectKindByExtension(filename)
  const kind = byMagic ?? byExt

  if (!kind) {
    return fail(
      'unsupported',
      fixed('暂不支持「{file}」这种格式，请选择 Word（.docx）、PDF 或纯文本文件'),
      { file: filename },
    )
  }

  // docx 的 ZIP 头存在但中央目录里找不到 document.xml，说明不是标准 docx
  if (kind === 'docx') {
    if (!looksLikeZip(bytes)) {
      return fail(
        'unsupported',
        fixed('「{file}」不是有效的 Word 文档，请另存为 .docx 后再导入'),
        { file: filename },
      )
    }
    try {
      const xml = await readZipEntry(bytes, 'word/document.xml')
      if (!xml) {
        return fail(
          'parse-failed',
          fixed('「{file}」的 Word 结构无法读取，请用 Word 另存为 .docx 后重试'),
          { file: filename },
        )
      }
      const text = extractDocxText(xml)
      if (!text.trim()) {
        return fail(
          'no-text',
          fixed('「{file}」里没有可提取的文字，可能是纯图片文档'),
          { file: filename },
        )
      }
      return { ok: true, text, kind }
    } catch {
      return fail(
        'parse-failed',
        fixed('读取「{file}」失败，请用 Word 另存为 .docx 后重试'),
        { file: filename },
      )
    }
  }

  if (kind === 'pdf') {
    try {
      const text = await extractPdfText(bytes)
      if (!text.trim() || looksLikeGarbage(text)) {
        return fail(
          'no-text',
          fixed('「{file}」里没有可提取的文字，可能是扫描件或加密文档，请改用复制粘贴'),
          { file: filename },
        )
      }
      return { ok: true, text, kind }
    } catch (e) {
      if (e instanceof Error && e.message === 'pdf-encrypted') {
        return fail(
          'parse-failed',
          fixed('「{file}」是加密文档，无法读取，请去掉密码或改用复制粘贴'),
          { file: filename },
        )
      }
      return fail(
        'parse-failed',
        fixed('读取「{file}」失败，请改用复制粘贴'),
        { file: filename },
      )
    }
  }

  if (kind === 'doc') {
    const text = extractDocTextLoose(bytes)
    if (!text.trim()) {
      return fail(
        'no-text',
        fixed('旧版 Word 文档「{file}」无法提取文字，请用 Word 另存为 .docx 后重试'),
        { file: filename },
      )
    }
    return { ok: true, text, kind }
  }

  if (kind === 'rtf') {
    const text = extractRtfText(decodeText(bytes))
    if (!text.trim()) {
      return fail(
        'no-text',
        fixed('「{file}」里没有可提取的文字'),
        { file: filename },
      )
    }
    return { ok: true, text, kind }
  }

  if (kind === 'html') {
    const text = extractHtmlText(decodeText(bytes))
    if (!text.trim()) {
      return fail(
        'no-text',
        fixed('「{file}」里没有可提取的文字'),
        { file: filename },
      )
    }
    return { ok: true, text, kind }
  }

  // 其余都是纯文本类
  const text = decodeText(bytes)
  if (!text.trim()) {
    return fail(
      'empty',
      fixed('文件「{file}」是空的，请换一个文件或直接粘贴内容'),
      { file: filename },
    )
  }
  return { ok: true, text, kind }
}

/**
 * 读取 File 对象并解析为文本。
 *
 * 供界面直接调用。
 *
 * @param file 用户选择的文件
 * @returns 解析结果
 */
export async function parseFile(file: File): Promise<FileParseResult> {
  if (file.size === 0) {
    return fail('empty', fixed('文件「{file}」是空的，请换一个文件或直接粘贴内容'), { file: file.name })
  }
  if (file.size > MAX_FILE_SIZE) {
    const mb = (file.size / 1024 / 1024).toFixed(1)
    return fail('too-large', fixed('文件「{file}」有 {mb} MB，超过 10 MB 上限，请拆分后再导入'),
      { file: file.name, mb },
    )
  }

  const buffer = await file.arrayBuffer()
  return parseFileContent(new Uint8Array(buffer), file.name)
}

/**
 * 文件类型的显示名（供界面提示用）。
 *
 * @param kind 文件类型
 * @returns 中文显示名
 */
export function kindLabel(kind: FileKind, locale: Locale = 'zh-CN'): string {
  return translate(locale, KIND_LABEL[kind])
}
