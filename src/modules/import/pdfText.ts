/**
 * 叠影 Crossfade · PDF 文本提取
 *
 * 依据：《crossfade 改进需求 3.0》需求 1
 * 「导入界面中的『从文件导入』功能应当可以导入 word、pdf 等主流文本文件。」
 *
 * ── 为什么需要自己写 ────────────────────────────────────────────────
 * 真实世界的中文 PDF（Word / WPS / 各类报告导出）几乎都是：
 *   字体：Type0 + Identity-H（2 字节 CID 编码）
 *   文本：内容流里写成 `<0690> Tj` 这样的十六进制 CID
 *   映射：字体对象带一个 ToUnicode CMap，把 CID 还原成 Unicode
 *
 * 只做「扫十六进制串」会得到一堆乱码；必须：
 *   1. 解析 PDF 对象（`N 0 obj … endobj`）
 *   2. 找到每个字体的 /ToUnicode 流，解析出 CID → Unicode 表
 *   3. 逐页找到 /Resources /Font，把字体名（如 /F4）对应到各自的映射表
 *   4. 解析内容流，跟踪当前字体（`/F4 12 Tf`），用对应表解码文本
 *
 * 注意第 3 步不能省：同一页里常同时有「常规字重」和「粗体」两个子集字体，
 * 它们的 CID→Unicode 映射**不一样**，合并会串字。
 *
 * 覆盖范围：未加密、经典 xref 的常规 PDF（绝大多数场景）。
 * 不支持：扫描件（无文字层）、加密文档、对象流（ObjStm）里放页面的 PDF
 * （后者会退化为「没取到文字」的明确提示，而不是乱码）。
 */

import { decodeText, inflateZlib } from './binary'

/** PDF 对象 */
interface PdfObject {
  /** 对象号 */
  num: number
  /** 字典部分（`stream` 关键字之前的内容） */
  dict: string
  /** 流数据（已解压）；不是流对象则为 null */
  stream: Uint8Array | null
  /** 该对象是否为间接引用目标（出现在 `N 0 R` 里） */
  indirect: boolean
}

/** CID → Unicode 映射表 */
export type CMap = Map<number, string>

/** 字体信息 */
interface PdfFont {
  /** CID → Unicode */
  cmap: CMap | null
  /** 是否按 2 字节读取 CID */
  twoByte: boolean
}

// ---------------------------------------------------------------------------
// 对象扫描
// ---------------------------------------------------------------------------

/**
 * 扫描 PDF 里的所有间接对象。
 *
 * 不依赖 xref 表，直接按 `N 0 obj` 扫描 —— 对常规 PDF 足够，
 * 且能兼容 xref 表损坏但对象完好的文件。
 *
 * @param bytes PDF 字节
 * @returns 对象号 → 对象
 */
function scanObjects(bytes: Uint8Array): Map<number, PdfObject> {
  const raw = new TextDecoder('latin1').decode(bytes)
  const objects = new Map<number, PdfObject>()
  const objRe = /(?:^|[\r\n\s])(\d+)\s+(\d+)\s+obj\b/g
  let m: RegExpExecArray | null

  while ((m = objRe.exec(raw)) !== null) {
    const num = Number(m[1])
    const bodyStart = m.index + m[0].length

    // 先找 'stream' 关键字（它一定在 'endobj' 之前）
    const streamIdx = raw.indexOf('stream', bodyStart)
    const endObjIdx = raw.indexOf('endobj', bodyStart)
    const hasStream = streamIdx >= 0 && (endObjIdx < 0 || streamIdx < endObjIdx)

    let dict: string
    let stream: Uint8Array | null = null
    let skipTo = bodyStart

    if (hasStream) {
      dict = raw.slice(bodyStart, streamIdx)
      let dataStart = streamIdx + 'stream'.length
      if (raw[dataStart] === '\r') dataStart += 1
      if (raw[dataStart] === '\n') dataStart += 1

      // 优先用 /Length 定位流长度（间接引用的 /Length 除外）
      let dataEnd = -1
      const lenMatch = /\/Length\s+(\d+)(?!\s+\d+\s+R)/.exec(dict)
      if (lenMatch) {
        const declared = Number(lenMatch[1])
        if (declared > 0 && dataStart + declared <= bytes.length) {
          dataEnd = dataStart + declared
        }
      }
      if (dataEnd < 0) {
        const endStream = raw.indexOf('endstream', dataStart)
        dataEnd = endStream >= 0 ? endStream : bytes.length
        while (dataEnd > dataStart && (raw[dataEnd - 1] === '\n' || raw[dataEnd - 1] === '\r')) {
          dataEnd -= 1
        }
      }
      stream = bytes.subarray(dataStart, dataEnd)
      skipTo = Math.max(dataEnd, endObjIdx >= 0 ? endObjIdx + 6 : bodyStart)
    } else {
      dict = raw.slice(bodyStart, endObjIdx >= 0 ? endObjIdx : raw.length)
      skipTo = endObjIdx >= 0 ? endObjIdx + 6 : bodyStart
    }

    objects.set(num, { num, dict, stream, indirect: false })

    // 跳过流内容：否则二进制里的「12 0 obj」会被误当成对象，
    // 既污染对象表，也会把后续对象的字典截断。
    if (skipTo > objRe.lastIndex) objRe.lastIndex = skipTo
  }

  return objects
}

/**
 * 按需解压对象流。
 *
 * @param obj 对象
 * @returns 解压后的字节；不是流或解压失败则返回原样
 */
async function objectData(obj: PdfObject): Promise<Uint8Array | null> {
  if (!obj.stream) return null
  if (!/\/FlateDecode/.test(obj.dict)) return obj.stream
  try {
    return await inflateZlib(obj.stream)
  } catch {
    return null
  }
}

/**
 * 解析对象的字典项（支持直接字典与间接引用）。
 *
 * @param objects 对象表
 * @param source 字典文本（某个对象的 dict，或引用到的对象的 dict）
 * @param key 键名（如 `/ToUnicode`）
 * @returns 引用到的对象号；没有则为 null
 */
function resolveRef(objects: Map<number, PdfObject>, source: string, key: string): number | null {
  const re = new RegExp(`${key.replace('/', '\\/')}\\s+(\\d+)\\s+\\d+\\s+R`)
  const m = re.exec(source)
  if (!m) return null
  const num = Number(m[1])
  return objects.has(num) ? num : null
}

/**
 * 从一段文本里取出以 key 开头的字典内容（可能嵌套）。
 *
 * @param source 源文本
 * @param key 键名
 * @returns 字典内容（含外层 << >>），没有则返回 null
 */
function extractDict(source: string, key: string): string | null {
  const idx = source.indexOf(key)
  if (idx < 0) return null
  const start = source.indexOf('<<', idx)
  if (start < 0) return null

  let depth = 0
  let i = start
  while (i < source.length) {
    const c = source[i]
    if (c === '(') {
      // 跳过字面量串
      let d = 1
      i += 1
      while (i < source.length && d > 0) {
        if (source[i] === '\\') i += 1
        else if (source[i] === '(') d += 1
        else if (source[i] === ')') d -= 1
        i += 1
      }
      continue
    }
    if (c === '<') {
      if (source[i + 1] === '<') {
        depth += 1
        i += 2
        continue
      }
      // 十六进制串
      const close = source.indexOf('>', i)
      i = close >= 0 ? close + 1 : source.length
      continue
    }
    if (c === '>') {
      if (source[i + 1] === '>') {
        depth -= 1
        i += 2
        if (depth === 0) return source.slice(start, i)
        continue
      }
      i += 1
      continue
    }
    i += 1
  }
  return null
}

// ---------------------------------------------------------------------------
// ToUnicode CMap 解析
// ---------------------------------------------------------------------------

/**
 * 解析 ToUnicode CMap，得到 CID → Unicode 表。
 *
 * 支持两种标准写法：
 * - `beginbfchar <src> <dst> … endbfchar`
 * - `beginbfrange <lo> <hi> <dst> … endbfrange`（含数组形式）
 *
 * @param cmapBytes CMap 流字节
 * @returns CID → Unicode
 */
export function parseToUnicodeCMap(cmapBytes: Uint8Array): CMap {
  const text = decodeText(cmapBytes)
  const map: CMap = new Map()

  const hexToStr = (hex: string): string => {
    const clean = hex.replace(/\s+/g, '')
    let out = ''
    for (let i = 0; i + 3 < clean.length; i += 4) {
      const code = parseInt(clean.slice(i, i + 4), 16)
      if (!Number.isNaN(code)) out += String.fromCharCode(code)
    }
    return out
  }

  // beginbfchar
  const charRe = /beginbfchar([\s\S]*?)endbfchar/g
  let m: RegExpExecArray | null
  while ((m = charRe.exec(text)) !== null) {
    const pairRe = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g
    let p: RegExpExecArray | null
    while ((p = pairRe.exec(m[1])) !== null) {
      map.set(parseInt(p[1], 16), hexToStr(p[2]))
    }
  }

  // beginbfrange
  const rangeRe = /beginbfrange([\s\S]*?)endbfrange/g
  while ((m = rangeRe.exec(text)) !== null) {
    const body = m[1]
    // 形式一：<lo> <hi> <dst>
    const simpleRe = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g
    let p: RegExpExecArray | null
    while ((p = simpleRe.exec(body)) !== null) {
      const lo = parseInt(p[1], 16)
      const hi = parseInt(p[2], 16)
      const base = hexToStr(p[3])
      if (!base) continue
      const code = base.codePointAt(0) ?? 0
      for (let cid = lo; cid <= hi && cid - lo < 65536; cid += 1) {
        map.set(cid, String.fromCodePoint(code + (cid - lo)))
      }
    }
    // 形式二：<lo> <hi> [ <d1> <d2> … ]
    const arrRe = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*\[([\s\S]*?)\]/g
    while ((p = arrRe.exec(body)) !== null) {
      const lo = parseInt(p[1], 16)
      const items = [...p[3].matchAll(/<([0-9a-fA-F]+)>/g)]
      items.forEach((it, idx) => {
        map.set(lo + idx, hexToStr(it[1]))
      })
    }
  }

  return map
}

// ---------------------------------------------------------------------------
// 内容流解析
// ---------------------------------------------------------------------------

/** 内容流里的一个 token */
type Token =
  | { kind: 'hex'; value: string }
  | { kind: 'literal'; value: string }
  | { kind: 'name'; value: string }
  | { kind: 'number'; value: number }
  | { kind: 'op'; value: string }

/**
 * 把内容流切成 token。
 *
 * @param stream 内容流文本
 * @returns token 列表
 */
export function tokenizeContent(stream: string): Token[] {
  const out: Token[] = []
  let i = 0

  while (i < stream.length) {
    const c = stream[i]
    if (c === ' ' || c === '\n' || c === '\r' || c === '\t') {
      i += 1
      continue
    }
    if (c === '%') {
      while (i < stream.length && stream[i] !== '\n') i += 1
      continue
    }
    if (c === '<') {
      if (stream[i + 1] === '<') {
        // 字典，交给上层按字典处理，这里跳过
        let depth = 0
        while (i < stream.length) {
          if (stream[i] === '<' && stream[i + 1] === '<') { depth += 1; i += 2; continue }
          if (stream[i] === '>' && stream[i + 1] === '>') { depth -= 1; i += 2; if (depth === 0) break; continue }
          i += 1
        }
        out.push({ kind: 'op', value: '<<dict>>' })
        continue
      }
      const close = stream.indexOf('>', i)
      const end = close >= 0 ? close : stream.length
      out.push({ kind: 'hex', value: stream.slice(i + 1, end) })
      i = end + 1
      continue
    }
    if (c === '(') {
      let depth = 1
      let j = i + 1
      let buf = ''
      while (j < stream.length && depth > 0) {
        const ch = stream[j]
        if (ch === '\\') {
          const n = stream[j + 1]
          const esc: Record<string, string> = {
            n: '\n', r: '\r', t: '\t', b: '\b', f: '\f',
            '(': '(', ')': ')', '\\': '\\',
          }
          if (n in esc) {
            buf += esc[n]
            j += 2
          } else if (/[0-7]/.test(n)) {
            const oct = stream.slice(j + 1, j + 4).match(/^[0-7]{1,3}/)?.[0] ?? '0'
            buf += String.fromCharCode(parseInt(oct, 8))
            j += 1 + oct.length
          } else {
            j += 2
          }
          continue
        }
        if (ch === '(') depth += 1
        if (ch === ')') {
          depth -= 1
          if (depth === 0) { j += 1; break }
        }
        buf += ch
        j += 1
      }
      out.push({ kind: 'literal', value: buf })
      i = j
      continue
    }
    if (c === '/') {
      let j = i + 1
      while (j < stream.length && !/[\s/[\]()<>]/.test(stream[j])) j += 1
      out.push({ kind: 'name', value: stream.slice(i + 1, j) })
      i = j
      continue
    }
    if (c === '[' || c === ']') {
      out.push({ kind: 'op', value: c })
      i += 1
      continue
    }
    // 数字或操作符
    let j = i
    while (j < stream.length && !/[\s/[\]()<>]/.test(stream[j])) j += 1
    const word = stream.slice(i, j)
    if (word === '') {
      i += 1
      continue
    }
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(word)) {
      out.push({ kind: 'number', value: Number(word) })
    } else {
      out.push({ kind: 'op', value: word })
    }
    i = j
  }

  return out
}

/**
 * 用 CMap 解码一段十六进制串。
 *
 * @param hex 十六进制内容
 * @param font 当前字体
 * @returns 解码后的文本
 */
function decodeHex(hex: string, font: PdfFont | null): string {
  const clean = hex.replace(/[^0-9a-fA-F]/g, '')
  if (!clean) return ''

  if (font?.cmap) {
    const twoByte = font.twoByte
    const step = twoByte ? 4 : 2
    let out = ''
    for (let i = 0; i + step <= clean.length; i += step) {
      const cid = parseInt(clean.slice(i, i + step), 16)
      const mapped = font.cmap.get(cid)
      if (mapped !== undefined) out += mapped
    }
    if (out) return out
  }

  // 没有 CMap 时按 UTF-16BE 兜底（简单 PDF 常用）
  if (clean.length % 4 === 0 && clean.length >= 4) {
    let out = ''
    for (let i = 0; i + 3 < clean.length; i += 4) {
      const code = parseInt(clean.slice(i, i + 4), 16)
      if (code >= 32 || code === 10 || code === 13 || code === 9) {
        out += String.fromCharCode(code)
      }
    }
    if (out.trim()) return out
  }

  return ''
}

/**
 * 解码一段字面量串。
 *
 * @param literal 字面量内容
 * @param font 当前字体
 * @returns 解码后的文本
 */
function decodeLiteral(literal: string, font: PdfFont | null): string {
  if (font?.cmap && font.twoByte) {
    let out = ''
    for (let i = 0; i + 1 < literal.length; i += 2) {
      const cid = (literal.charCodeAt(i) << 8) | literal.charCodeAt(i + 1)
      const mapped = font.cmap.get(cid)
      if (mapped !== undefined) out += mapped
    }
    if (out) return out
  }
  return literal
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

/**
 * 从 PDF 中提取文本。
 *
 * @param bytes PDF 字节
 * @returns 提取出的文本；可能为空串
 */
export async function extractPdfText(bytes: Uint8Array): Promise<string> {
  const raw = new TextDecoder('latin1').decode(bytes)

  // 加密检测
  if (/\/Encrypt\b/.test(raw)) {
    throw new Error('pdf-encrypted')
  }

  const objects = scanObjects(bytes)

  // 1) 解析所有字体的 ToUnicode 表
  const cmapsByFontObj = new Map<number, CMap>()
  const twoByteByFontObj = new Map<number, boolean>()
  for (const obj of objects.values()) {
    if (!/\/Type\s*\/Font/.test(obj.dict) && !/\/ToUnicode/.test(obj.dict)) continue
    const ref = resolveRef(objects, obj.dict, '/ToUnicode')
    if (ref === null) continue
    const cmapObj = objects.get(ref)
    if (!cmapObj) continue
    const data = await objectData(cmapObj)
    if (!data) continue
    const map = parseToUnicodeCMap(data)
    if (map.size > 0) {
      cmapsByFontObj.set(obj.num, map)
      twoByteByFontObj.set(
        obj.num,
        /\/Type0/.test(obj.dict) || /Identity-[HV]/.test(obj.dict),
      )
    }
  }

  // 2) 逐页解析
  const pages: string[] = []
  for (const obj of objects.values()) {
    if (!/\/Type\s*\/Page\b/.test(obj.dict)) continue

    // 页面资源里的字体表
    const fontMaps = await resolvePageFonts(objects, obj, cmapsByFontObj, twoByteByFontObj)

    // 页面内容流
    const contents = await resolvePageContents(objects, obj)
    if (contents.length === 0) continue

    const text = contents
      .map((c) => extractTextFromContent(c, fontMaps))
      .filter((t) => t.trim())
      .join('\n')
    if (text.trim()) pages.push(text)
  }

  const result = pages.join('\n\n').replace(/\n{3,}/g, '\n\n').trim()

  // 兜底：整份 PDF 没解析出页面时，走简易扫描
  if (!result) {
    return extractPdfTextFallback(bytes)
  }
  return result
}

/**
 * 解析页面的字体名 → 字体信息映射。
 *
 * @param objects 对象表
 * @param page 页对象
 * @param cmaps 字体对象号 → CMap
 * @param twoByte 字体对象号 → 是否 2 字节
 * @returns 字体名（如 F4）→ 字体信息
 */
async function resolvePageFonts(
  objects: Map<number, PdfObject>,
  page: PdfObject,
  cmaps: Map<number, CMap>,
  twoByte: Map<number, boolean>,
): Promise<Map<string, PdfFont>> {
  const out = new Map<string, PdfFont>()

  // /Resources 可能是直接字典，也可能是引用
  let resources = extractDict(page.dict, '/Resources')
  const resRef = resolveRef(objects, page.dict, '/Resources')
  if (resRef !== null) {
    const resObj = objects.get(resRef)
    if (resObj) resources = resObj.dict
  }
  if (!resources) return out

  // /Font 可能是直接字典，也可能是引用
  let fontDict = extractDict(resources, '/Font')
  const fontRef = resolveRef(objects, resources, '/Font')
  if (fontRef !== null) {
    const fontObj = objects.get(fontRef)
    if (fontObj) fontDict = fontObj.dict
  }
  if (!fontDict) return out

  // 逐个字体名解析
  const nameRe = /\/([A-Za-z0-9#+._-]+)\s+(\d+)\s+\d+\s+R/g
  let m: RegExpExecArray | null
  while ((m = nameRe.exec(fontDict)) !== null) {
    const name = m[1]
    const num = Number(m[2])
    const cmap = cmaps.get(num) ?? null
    out.set(name, { cmap, twoByte: twoByte.get(num) ?? false })
  }

  return out
}

/**
 * 取出一页的内容流文本。
 *
 * @param objects 对象表
 * @param page 页对象
 * @returns 内容流文本数组
 */
async function resolvePageContents(
  objects: Map<number, PdfObject>,
  page: PdfObject,
): Promise<string[]> {
  const out: string[] = []
  const dict = page.dict

  // /Contents 可以是 `N 0 R`，也可以是 `[N 0 R N 0 R]`
  const singleRef = resolveRef(objects, dict, '/Contents')
  const refs: number[] = []
  if (singleRef !== null) {
    refs.push(singleRef)
  } else {
    const arrMatch = /\/Contents\s*\[([\s\S]*?)\]/.exec(dict)
    if (arrMatch) {
      const r = /(\d+)\s+\d+\s+R/g
      let rm: RegExpExecArray | null
      while ((rm = r.exec(arrMatch[1])) !== null) refs.push(Number(rm[1]))
    }
  }

  for (const num of refs) {
    const obj = objects.get(num)
    if (!obj) continue
    const data = await objectData(obj)
    if (!data) continue
    out.push(new TextDecoder('latin1').decode(data))
  }

  return out
}

/**
 * 从内容流里提取文本。
 *
 * @param content 内容流文本
 * @param fonts 字体名 → 字体信息
 * @returns 文本
 */
export function extractTextFromContent(
  content: string,
  fonts: Map<string, PdfFont>,
): string {
  const tokens = tokenizeContent(content)
  let out = ''
  let currentFont: PdfFont | null = null
  let pendingName = ''
  /** 最近的数字（用于还原 Td / Tm 的坐标） */
  const nums: number[] = []
  /** 当前文字基线的 Y 坐标 */
  let curY: number | null = null
  /** TJ 数组里是否刚出现过一个调整值 */
  let sawAdjust = false
  let inArray = false

  const pushText = (s: string) => {
    out += s
  }

  /** 结束当前行（避免连续换行） */
  const newline = () => {
    if (out.length > 0 && !out.endsWith('\n')) out += '\n'
  }

  for (const tk of tokens) {
    switch (tk.kind) {
      case 'name':
        pendingName = tk.value
        break

      case 'number':
        nums.push(tk.value)
        if (nums.length > 8) nums.shift()
        // TJ 数组里的负数是字距调整，幅度大意味着空格
        if (inArray && sawAdjust && tk.value < -180) pushText(' ')
        sawAdjust = inArray
        break

      case 'hex':
      case 'literal': {
        const decoded =
          tk.kind === 'hex'
            ? decodeHex(tk.value, currentFont)
            : decodeLiteral(tk.value, currentFont)
        if (decoded) pushText(decoded)
        sawAdjust = false
        break
      }

      case 'op':
        switch (tk.value) {
          case 'Tf':
            // 当前字体：pendingName 是字体名，紧邻的数字是字号
            currentFont = fonts.get(pendingName) ?? currentFont
            pendingName = ''
            break

          case "'":
          case '"':
          case 'T*':
            newline()
            break

          case 'Td':
          case 'TD': {
            // 操作符前两个数字是 (tx, ty)
            const ty: number = nums[nums.length - 1] ?? 0
            const nextY: number = (curY ?? 0) + ty
            if (curY !== null && Math.abs(nextY - curY) > 0.5) newline()
            curY = nextY
            break
          }

          case 'Tm': {
            // 操作符前两个数字是 (e, f)，f 即基线 Y
            const f: number = nums[nums.length - 1] ?? 0
            if (curY !== null && Math.abs(f - curY) > 0.5) newline()
            curY = f
            break
          }

          case '[':
            inArray = true
            sawAdjust = false
            break

          case ']':
            inArray = false
            sawAdjust = false
            break

          case 'BT':
            // 不要重置 curY：新段落通常以新的 BT…Tm 块开始，
            // 靠 Tm 的 Y 与上一块比较才能识别出换行。
            break

          default:
            break
        }
        break
    }
  }

  return out
}

/**
 * 没有识别出页面时的简易兜底扫描。
 *
 * 覆盖「文本直接以字面量写在内容流里」的简单 PDF。
 *
 * @param bytes PDF 字节
 * @returns 文本
 */
export async function extractPdfTextFallback(bytes: Uint8Array): Promise<string> {
  const raw = new TextDecoder('latin1').decode(bytes)
  const pieces: string[] = []
  const streamRe = /stream\r?\n?([\s\S]*?)\r?\n?endstream/g
  let m: RegExpExecArray | null

  while ((m = streamRe.exec(raw)) !== null) {
    const body = m[1]
    if (!body) continue
    const extracted = extractSimpleStrings(body)
    if (extracted.trim()) pieces.push(extracted.trim())
  }

  return pieces.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

/**
 * 从内容流里抽取字面量串（简单 PDF 用）。
 *
 * @param stream 内容流文本
 * @returns 文本
 */
function extractSimpleStrings(stream: string): string {
  const out: string[] = []
  let i = 0
  while (i < stream.length) {
    if (stream[i] !== '(') {
      i += 1
      continue
    }
    let depth = 1
    let j = i + 1
    let buf = ''
    while (j < stream.length && depth > 0) {
      const ch = stream[j]
      if (ch === '\\') {
        j += 2
        continue
      }
      if (ch === '(') depth += 1
      if (ch === ')') {
        depth -= 1
        if (depth === 0) { j += 1; break }
      }
      buf += ch
      j += 1
    }
    // 只保留可打印内容
    if (/^[\x20-\x7E一-鿿　-〿＀-￯\n\r\t]+$/.test(buf)) {
      out.push(buf)
    }
    i = j
  }
  return out.join('\n')
}
