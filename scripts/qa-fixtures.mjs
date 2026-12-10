/**
 * QA 测试素材生成器
 *
 * 生成**真实可解析**的 Word / PDF / PNG 素材，让验收脚本不依赖任何
 * 本机私有文件（此前 qa-v3.mjs 引用的是本机的需求文档与报告原件，
 * 别人 clone 下来根本没法跑）。
 *
 * 生成的 PDF 刻意采用真实中文 PDF 的典型结构：
 *   Type0 复合字体 + Identity-H 编码 + ToUnicode CMap + 2 字节 CID
 *   内容流用 /FlateDecode（zlib 封装）压缩
 * 因此能真正覆盖 PDF 解析器最关键的两条分支，
 * 而不是只测一个「字面量直接写在流里」的玩具 PDF。
 *
 * 用法：node scripts/qa-fixtures.mjs
 */

import { deflateRawSync, deflateSync } from 'node:zlib'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ASSETS } from './qa-config.mjs'

// ---------------------------------------------------------------------------
// 通用工具
// ---------------------------------------------------------------------------

/** CRC-32（ZIP / PNG 都用） */
function crc32(buf) {
  let c
  const table = []
  for (let n = 0; n < 256; n += 1) {
    c = n
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[n] = c >>> 0
  }
  let crc = 0xffffffff
  for (let i = 0; i < buf.length; i += 1) {
    crc = (crc >>> 8) ^ table[(crc ^ buf[i]) & 0xff]
  }
  return (crc ^ 0xffffffff) >>> 0
}

/**
 * 构造最小 ZIP。
 *
 * @param {Record<string, string | Uint8Array>} files 条目名 → 内容
 * @param {0 | 8} method 0 = 存储，8 = deflate
 * @returns {Uint8Array} zip 字节
 */
function buildZip(files, method = 0) {
  const enc = new TextEncoder()
  const parts = []
  const central = []
  let offset = 0

  for (const [name, content] of Object.entries(files)) {
    const raw = typeof content === 'string' ? enc.encode(content) : content
    const data = method === 8 ? new Uint8Array(deflateRawSync(raw)) : raw
    const nameBytes = enc.encode(name)
    const crc = crc32(raw)

    const lh = new Uint8Array(30 + nameBytes.length)
    const lv = new DataView(lh.buffer)
    lv.setUint32(0, 0x04034b50, true)
    lv.setUint16(4, 20, true)
    lv.setUint16(8, method, true)
    lv.setUint32(14, crc, true)
    lv.setUint32(18, data.length, true)
    lv.setUint32(22, raw.length, true)
    lv.setUint16(26, nameBytes.length, true)
    lh.set(nameBytes, 30)

    const ch = new Uint8Array(46 + nameBytes.length)
    const cv = new DataView(ch.buffer)
    cv.setUint32(0, 0x02014b50, true)
    cv.setUint16(4, 20, true)
    cv.setUint16(6, 20, true)
    cv.setUint16(10, method, true)
    cv.setUint32(16, crc, true)
    cv.setUint32(20, data.length, true)
    cv.setUint32(24, raw.length, true)
    cv.setUint16(28, nameBytes.length, true)
    cv.setUint32(42, offset, true)
    ch.set(nameBytes, 46)

    parts.push(lh, data)
    central.push(ch)
    offset += lh.length + data.length
  }

  const centralSize = central.reduce((n, c) => n + c.length, 0)
  const eocd = new Uint8Array(22)
  const ev = new DataView(eocd.buffer)
  ev.setUint32(0, 0x06054b50, true)
  ev.setUint16(8, central.length, true)
  ev.setUint16(10, central.length, true)
  ev.setUint32(12, centralSize, true)
  ev.setUint32(16, offset, true)

  const total = parts.reduce((n, p) => n + p.length, 0)
  const out = new Uint8Array(total + centralSize + 22)
  let pos = 0
  for (const p of [...parts, ...central, eocd]) {
    out.set(p, pos)
    pos += p.length
  }
  return out
}

// ---------------------------------------------------------------------------
// Word（.docx）
// ---------------------------------------------------------------------------

/**
 * 构造一份真实可解析的 .docx。
 *
 * @param {string[]} paragraphs 段落文本
 * @returns {Uint8Array} docx 字节
 */
function buildDocx(paragraphs) {
  const body = paragraphs
    .map((p) => `<w:p><w:r><w:t xml:space="preserve">${p}</w:t></w:r></w:p>`)
    .join('')
  const xml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    `<w:body>${body}</w:body></w:document>`

  return buildZip(
    {
      '[Content_Types].xml':
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
        '</Types>',
      '_rels/.rels':
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
        '</Relationships>',
      'word/document.xml': xml,
    },
    8,
  )
}

// ---------------------------------------------------------------------------
// PDF（Type0 + Identity-H + ToUnicode CMap）
// ---------------------------------------------------------------------------

/**
 * 构造一份中文 PDF。
 *
 * 结构与 Word/WPS 导出的中文 PDF 一致：
 *   - 复合字体 /Type0 + /Encoding /Identity-H
 *   - 子字体 CIDFontType2
 *   - /ToUnicode CMap（beginbfchar）把 CID 映射回 Unicode
 *   - 内容流用 /FlateDecode（zlib 封装）压缩
 *   - 内容流里文字写成 <0690> Tj 这样的 2 字节 CID
 *
 * @param {string[]} lines 每行文本
 * @returns {Uint8Array} pdf 字节
 */
function buildPdf(lines) {
  // 1) 建立字符表：CID 从 1 递增，中文用 UTF-16 码点
  const chars = []
  const cidOf = new Map()
  let nextCid = 1
  for (const line of lines) {
    for (const ch of line) {
      if (ch === '\n') continue
      if (!cidOf.has(ch)) {
        cidOf.set(ch, nextCid)
        nextCid += 1
        chars.push(ch)
      }
    }
  }

  // 2) ToUnicode CMap
  const bf = chars
    .map((ch) => {
      const cid = cidOf.get(ch)
      const code = ch.codePointAt(0)
      return `<${cid.toString(16).padStart(4, '0')}> <${code.toString(16).padStart(4, '0')}>`
    })
    .join('\n')
  const cmap =
    '/CIDInit /ProcSet findresource begin\n' +
    '12 dict begin\nbegincmap\n' +
    '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n' +
    '/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n' +
    '1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n' +
    `${chars.length} beginbfchar\n${bf}\nendbfchar\n` +
    'endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend'

  // 3) 内容流：每行一个 Td + Tj
  const contentLines = []
  lines.forEach((line, i) => {
    const y = 760 - i * 24
    const hex = [...line]
      .filter((c) => c !== '\n')
      .map((c) => cidOf.get(c).toString(16).padStart(4, '0'))
      .join('')
    contentLines.push('BT /F1 12 Tf 1 0 0 1 60 ' + y + ' Tm <' + hex + '> Tj ET')
  })
  const content = contentLines.join('\n')
  const compressed = new Uint8Array(deflateSync(Buffer.from(content, 'latin1')))

  // 4) 组装对象
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] ' +
      '/Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${compressed.length} /Filter /FlateDecode >>\nstream\n${latin1(compressed)}\nendstream`,
    '<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /Identity-H ' +
      '/DescendantFonts [6 0 R] /ToUnicode 7 0 R >>',
    '<< /Type /Font /Subtype /CIDFontType2 /BaseFont /STSong-Light ' +
      '/CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 2 >> ' +
      '/DW 1000 >>',
    `<< /Length ${cmap.length} >>\nstream\n${cmap}\nendstream`,
  ]

  let pdf = '%PDF-1.4\n'
  const offsets = []
  objects.forEach((body, i) => {
    offsets.push(pdf.length)
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`
  })
  const xrefPos = pdf.length
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const off of offsets) {
    pdf += `${String(off).padStart(10, '0')} 00000 n \n`
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`
  // 必须用 latin1 编码：压缩流里含任意字节，UTF-8 会把 >0x7F 的字节扩成两字节
  return new Uint8Array(Buffer.from(pdf, 'latin1'))
}

/** 把字节数组转成 latin1 字符串（用于把二进制流塞进 PDF 源码） */
function latin1(bytes) {
  let out = ''
  for (const b of bytes) out += String.fromCharCode(b)
  return out
}

// ---------------------------------------------------------------------------
// PNG（背景图素材）
// ---------------------------------------------------------------------------

/**
 * 构造一张纯色 PNG。
 *
 * @param {number} w 宽
 * @param {number} h 高
 * @param {[number, number, number]} rgb 颜色
 * @returns {Uint8Array} png 字节
 */
function buildPng(w, h, rgb) {
  const raw = []
  for (let y = 0; y < h; y += 1) {
    raw.push(0) // filter: none
    for (let x = 0; x < w; x += 1) {
      raw.push(rgb[0], rgb[1], rgb[2])
    }
  }
  const idat = new Uint8Array(deflateSync(Buffer.from(raw)))

  const chunk = (type, data) => {
    const typeBytes = Buffer.from(type, 'latin1')
    const body = Buffer.concat([typeBytes, Buffer.from(data)])
    // 布局：长度(4) + 类型(4) + 数据(n) + CRC(4)
    const out = Buffer.alloc(8 + body.length)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(crc32(body), 4 + body.length)
    return out
  }

  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 2 // color type: truecolor
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0

  return new Uint8Array(
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk('IHDR', ihdr),
      chunk('IDAT', idat),
      chunk('IEND', Buffer.alloc(0)),
    ]),
  )
}

// ---------------------------------------------------------------------------
// 输出
// ---------------------------------------------------------------------------

mkdirSync(ASSETS, { recursive: true })

const docxParagraphs = [
  '项目背景：这是用于自动化验收的示例 Word 文档。',
  '第一段正文：叠影 Crossfade 是一个角色驱动的跨 AI 工作台。',
  '第二段正文：它支持提示词增强、角色档案、偏好学习与交接单生成。',
  '第三段正文：本文件用于验证 docx 解析链路能否正确读取正文并保留换行。',
  '结尾：以上内容由 scripts/qa-fixtures.mjs 自动生成。',
]

const pdfLines = [
  '叠影 Crossfade 验收用示例 PDF',
  '',
  '本 PDF 由 scripts/qa-fixtures.mjs 自动生成，采用真实中文 PDF 的典型结构：',
  'Type0 复合字体、Identity-H 编码、ToUnicode CMap 映射、FlateDecode 压缩内容流。',
  '',
  '第 1 节 概述',
  '叠影是一个角色驱动的跨 AI 工作台，目标是让同一套角色与偏好贯穿多个 AI 之间。',
  '',
  '第 2 节 功能',
  '提示词增强：把一句自然需求扩写成五段结构化提示词。',
  '角色档案：管理角色定位、交付物与输出格式。',
  '偏好与待审：从对话中抽取候选偏好，必须由用户确认后才写入。',
  '交接单：把整段对话压缩成七区块背景文档，方便交给下一个 AI。',
  '',
  '第 3 节 数据与隐私',
  '所有数据保存在浏览器本地 IndexedDB，不上传任何服务器。',
  'API Key 使用 WebCrypto AES-GCM 加密后存储。',
  '脱敏映射表只保存哈希，不保存明文原值。',
  '',
  '第 4 节 工程实现',
  'PDF 文本提取为自研实现，覆盖 Type0 / Identity-H / ToUnicode CMap 场景。',
  'Word 解析基于 ZIP 目录加 document.xml 文本节点提取。',
  '全站支持简体中文、繁体中文与英文三种界面语言。',
  '',
  '第 5 节 结束',
  '若你能读到本段中文，说明 PDF 解析链路工作正常。',
]

const files = [
  ['sample.docx', buildDocx(docxParagraphs)],
  ['sample.pdf', buildPdf(pdfLines)],
  ['test-bg.png', buildPng(64, 64, [56, 116, 203])],
]

for (const [name, bytes] of files) {
  const path = join(ASSETS, name)
  writeFileSync(path, bytes)
  console.log(`已生成 ${path}（${bytes.length} 字节）`)
}

console.log(`\n素材目录：${ASSETS}`)
