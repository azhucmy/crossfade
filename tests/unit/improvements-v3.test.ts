/**
 * 改进需求 3.0 验证测试
 *
 * 覆盖两条需求：
 * - 需求 1：导入界面「从文件导入」支持 Word / PDF 等主流文本文件
 *   （此前只支持 .txt/.md/.json，且用 file.text() 读二进制文件必然失败）
 * - 需求 2：设置中可上传自定义背景图
 *
 * 测试策略：
 * - 解析层全部是纯函数 / 只依赖浏览器原生 API（DecompressionStream），
 *   因此直接用真实字节在 Node 里跑，不需要 DOM。
 * - Word 文档用「手工构造的最小 ZIP」当样本，真实覆盖 ZIP 目录解析 +
 *   deflate 解压 + document.xml 文本提取三段链路。
 * - PDF 用最小可用 PDF 当样本，覆盖文本流提取。
 * - 背景图测纯逻辑（校验、CSS 变量计算），DOM 相关部分由浏览器 QA 覆盖。
 */

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { deflateRawSync } from 'node:zlib'
import {
  decodeText,
  looksLikeGarbage,
  detectKindByExtension,
  detectKindByMagic,
  extractDocxText,
  extractHtmlText,
  extractRtfText,
  FILE_ACCEPT,
  kindLabel,
  MAX_FILE_SIZE,
  parseFileContent,
  readZipEntry,
  type FileKind,
} from '../../src/modules/import/fileParse'
import {
  buildBackgroundVars,
  DEFAULT_BACKGROUND,
  OVERLAY_PRESETS,
  BLUR_PRESETS,
  sanitizeBackground,
  MAX_BACKGROUND_SIZE,
} from '../../src/shared/background'
import {
  extractTextFromContent,
  parseToUnicodeCMap,
} from '../../src/modules/import/pdfText'
import { DICTIONARY, translate } from '../../src/shared/i18n'

// ---------------------------------------------------------------------------
// 测试夹具：最小 ZIP / docx / PDF 构造
// ---------------------------------------------------------------------------

/** CRC-32（ZIP 用） */
function crc32(buf: Uint8Array): number {
  let c: number
  const table: number[] = []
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
 * 构造一个最小 ZIP。
 *
 * @param files 条目名 → 内容
 * @param method 0 = 存储，8 = deflate
 * @returns zip 字节
 */
function buildZip(
  files: Record<string, string | Uint8Array>,
  method: 0 | 8 = 0,
): Uint8Array {
  const enc = new TextEncoder()
  const parts: Uint8Array[] = []
  const central: Uint8Array[] = []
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

/** 构造一份最小可用的 docx（只含 word/document.xml） */
function buildDocx(paragraphs: string[]): Uint8Array {
  const body = paragraphs
    .map((p) => `<w:p><w:r><w:t xml:space="preserve">${p}</w:t></w:r></w:p>`)
    .join('')
  const xml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
    `<w:body>${body}</w:body></w:document>`
  return buildZip(
    {
      '[Content_Types].xml':
        '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
      'word/document.xml': xml,
    },
    8,
  )
}

/** 构造一份最小可用的 PDF（单页，未压缩文本流） */
function buildPdf(text: string): Uint8Array {
  const content = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  let pdf = '%PDF-1.4\n'
  const offsets: number[] = []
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
  return new TextEncoder().encode(pdf)
}

const enc = new TextEncoder()

// ---------------------------------------------------------------------------
describe('需求 1 · 文件导入类型识别', () => {
  it('按扩展名识别主流文本文件', () => {
    const cases: Array<[string, FileKind | null]> = [
      ['a.txt', 'text'],
      ['a.md', 'markdown'],
      ['a.markdown', 'markdown'],
      ['a.json', 'json'],
      ['a.csv', 'csv'],
      ['a.docx', 'docx'],
      ['a.doc', 'doc'],
      ['a.pdf', 'pdf'],
      ['a.html', 'html'],
      ['a.htm', 'html'],
      ['a.rtf', 'rtf'],
      ['a.exe', null],
      ['a.zip', null],
    ]
    for (const [name, kind] of cases) {
      assert.equal(detectKindByExtension(name), kind, `扩展名识别：${name}`)
    }
  })

  it('扩展名大写也能识别', () => {
    assert.equal(detectKindByExtension('REPORT.DOCX'), 'docx')
    assert.equal(detectKindByExtension('Report.PDF'), 'pdf')
  })

  it('按文件头嗅探识别 PDF 与 ZIP', () => {
    assert.equal(detectKindByMagic(buildPdf('hello')), 'pdf')
    assert.equal(detectKindByMagic(buildDocx(['x'])), 'docx')
    // 纯文本没有魔数，返回 null 交由扩展名兜底
    assert.equal(detectKindByMagic(enc.encode('plain text')), null)
  })

  it('文件头优先于扩展名：把 PDF 改名成 .txt 仍按 PDF 解析', () => {
    const renamed = 'fake.txt'
    const bytes = buildPdf('x')
    // 扩展名说是 txt，但文件头是 PDF —— 主流程里 byMagic 优先
    assert.equal(detectKindByMagic(bytes), 'pdf')
    assert.equal(detectKindByExtension(renamed), 'text')
  })

  it('accept 属性覆盖全部支持类型', () => {
    for (const ext of ['.docx', '.doc', '.pdf', '.txt', '.md']) {
      assert.ok(FILE_ACCEPT.includes(ext), `accept 应包含 ${ext}`)
    }
  })
})

// ---------------------------------------------------------------------------
describe('需求 1 · Word 文档解析', () => {
  it('能读出 ZIP 里的 word/document.xml', async () => {
    const docx = buildDocx(['第一段', '第二段'])
    const xml = await readZipEntry(docx, 'word/document.xml')
    assert.ok(xml, '应能取到 document.xml')
    assert.ok(decodeText(xml).includes('第一段'))
  })

  it('取不存在的条目返回 null', async () => {
    const docx = buildDocx(['x'])
    assert.equal(await readZipEntry(docx, 'word/nope.xml'), null)
  })

  it('存储方式（method 0）与 deflate（method 8）都能读', async () => {
    const stored = buildZip({ 'word/document.xml': '<w:p/>' }, 0)
    const deflated = buildZip({ 'word/document.xml': '<w:p/>' }, 8)
    assert.ok(await readZipEntry(stored, 'word/document.xml'))
    assert.ok(await readZipEntry(deflated, 'word/document.xml'))
  })

  it('从 document.xml 提取正文，段落之间用换行分隔', () => {
    const xml = enc.encode(
      '<w:document><w:body>' +
        '<w:p><w:r><w:t>先说结论</w:t></w:r></w:p>' +
        '<w:p><w:r><w:t>再讲推导</w:t></w:r></w:p>' +
        '</w:body></w:document>',
    )
    assert.equal(extractDocxText(xml), '先说结论\n再讲推导')
  })

  it('解析 docx 文件得到可读文本', async () => {
    const docx = buildDocx(['用户：帮我分析渠道表现', '助手：好的，先看获客成本'])
    const r = await parseFileContent(docx, '对话.docx')
    assert.ok(r.ok, 'docx 应解析成功')
    if (!r.ok) return
    assert.equal(r.kind, 'docx')
    assert.ok(r.text.includes('帮我分析渠道表现'))
    assert.ok(r.text.includes('先看获客成本'))
  })

  it('不是 zip 的 .docx 给出「请另存为 .docx」的明确提示', async () => {
    const r = await parseFileContent(enc.encode('not a zip'), 'broken.docx')
    assert.equal(r.ok, false)
    if (r.ok) return
    assert.equal(r.kind, 'unsupported')
    assert.ok(r.template.key.includes('另存为 .docx'))
  })

  it('zip 结构损坏的 docx 给出可执行提示而不是崩溃', async () => {
    const docx = buildDocx(['x'])
    const corrupted = docx.slice(0, 40)
    const r = await parseFileContent(corrupted, 'truncated.docx')
    assert.equal(r.ok, false)
    if (r.ok) return
    assert.ok(
      r.template.key.includes('Word') || r.template.key.includes('读取'),
      '应给出 Word 相关提示',
    )
  })
})

// ---------------------------------------------------------------------------
describe('需求 1 · PDF 解析', () => {
  it('能提取 PDF 文本流里的文字', async () => {
    const pdf = buildPdf('Channel performance report')
    const r = await parseFileContent(pdf, 'report.pdf')
    assert.ok(r.ok, 'PDF 应解析成功')
    if (!r.ok) return
    assert.equal(r.kind, 'pdf')
    assert.ok(r.text.includes('Channel performance report'))
  })

  it('没有文字的 PDF 给出「可能是扫描件」的明确提示', async () => {
    const pdf = buildPdf('')
    const r = await parseFileContent(pdf, 'scan.pdf')
    assert.equal(r.ok, false)
    if (r.ok) return
    assert.equal(r.kind, 'no-text')
    assert.ok(r.template.key.includes('扫描件'))
  })

  it('损坏的 PDF 不崩溃，给出改用复制粘贴的提示', async () => {
    const r = await parseFileContent(
      new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x00, 0x01, 0x02]),
      'broken.pdf',
    )
    assert.equal(r.ok, false)
    if (r.ok) return
    assert.ok(['parse-failed', 'no-text'].includes(r.kind))
    assert.ok(r.template.key.length > 0)
  })
})

// ---------------------------------------------------------------------------
describe('需求 1 · 其他文本格式与边界', () => {
  it('txt / md / json 原样读出', async () => {
    const cases: Array<[string, string]> = [
      ['a.txt', '纯文本内容'],
      ['a.md', '# 标题\n\n正文'],
      ['a.json', '{"preferences":["先说结论"]}'],
    ]
    for (const [name, content] of cases) {
      const r = await parseFileContent(enc.encode(content), name)
      assert.ok(r.ok, `${name} 应解析成功`)
      if (r.ok) assert.equal(r.text, content)
    }
  })

  it('HTML 会剥掉标签只留文本', async () => {
    const r = await parseFileContent(
      enc.encode('<html><body><p>你好</p><script>bad()</script></body></html>'),
      'a.html',
    )
    assert.ok(r.ok)
    if (r.ok) {
      assert.ok(r.text.includes('你好'))
      assert.ok(!r.text.includes('bad()'), '脚本内容不应进入正文')
    }
  })

  it('RTF 能提取可读文本', async () => {
    const rtf = '{\\rtf1\\ansi 你好世界}'
    assert.ok(extractRtfText(rtf).includes('你好世界'))
  })

  it('空文件给出明确提示', async () => {
    const r = await parseFileContent(new Uint8Array(0), 'empty.txt')
    assert.equal(r.ok, false)
    if (r.ok) return
    assert.equal(r.kind, 'empty')
  })

  it('超过 10 MB 的文件被拦下', async () => {
    const big = new Uint8Array(MAX_FILE_SIZE + 1)
    const r = await parseFileContent(big, 'big.txt')
    assert.equal(r.ok, false)
    if (r.ok) return
    assert.equal(r.kind, 'too-large')
    assert.ok(r.template.key.includes('10 MB'))
  })

  it('不支持的格式给出「请选择 Word / PDF / 纯文本」的提示', async () => {
    const r = await parseFileContent(new Uint8Array([0x00, 0x01]), 'a.exe')
    assert.equal(r.ok, false)
    if (r.ok) return
    assert.equal(r.kind, 'unsupported')
    assert.ok(r.template.key.includes('Word'))
  })

  it('UTF-8 BOM 被正确剥离', () => {
    const withBom = new Uint8Array([0xef, 0xbb, 0xbf, 0x61, 0x62])
    assert.equal(decodeText(withBom), 'ab')
  })
})

// ---------------------------------------------------------------------------
describe('需求 1 · 错误提示的多语言覆盖', () => {
  it('所有解析错误模板在三种语言下都有译文', async () => {
    const cases = [
      new Uint8Array(0),
      new Uint8Array(MAX_FILE_SIZE + 1),
      new Uint8Array([0x00, 0x01]),
    ]
    const names = ['a.txt', 'b.txt', 'c.exe']
    const seen = new Set<string>()
    for (let i = 0; i < cases.length; i += 1) {
      const r = await parseFileContent(cases[i], names[i])
      assert.equal(r.ok, false)
      if (r.ok) continue
      seen.add(r.template.key)
    }
    assert.ok(seen.size >= 3, `应至少覆盖 3 类错误，实际 ${seen.size}`)
    for (const key of seen) {
      assert.ok(DICTIONARY[key], `词典缺少：${key}`)
      for (const loc of ['zh-CN', 'zh-TW', 'en'] as const) {
        const out = translate(loc, key)
        assert.ok(out.length > 0, `${loc} 下译文为空：${key}`)
      }
    }
  })

  it('文件类型标签支持多语言', () => {
    assert.equal(kindLabel('docx', 'zh-CN'), 'Word 文档')
    assert.equal(kindLabel('docx', 'en'), 'Word document')
    assert.equal(kindLabel('pdf', 'zh-CN'), 'PDF')
  })
})

// ---------------------------------------------------------------------------
describe('需求 2 · 背景图设置', () => {
  it('默认设置为未启用', () => {
    assert.equal(DEFAULT_BACKGROUND.enabled, false)
    assert.equal(DEFAULT_BACKGROUND.dataUrl, '')
  })

  it('损坏的存储值会被纠正为安全默认值', () => {
    const s = sanitizeBackground({
      dataUrl: 'javascript:alert(1)',
      overlay: 999,
      blur: -5,
      enabled: true,
    })
    assert.equal(s.dataUrl, '', '非图片 data URL 应被清空')
    assert.equal(s.overlay, DEFAULT_BACKGROUND.overlay)
    assert.equal(s.blur, DEFAULT_BACKGROUND.blur)
    assert.equal(s.enabled, false)
  })

  it('没有图片时即便 enabled 为 true 也不会生效', () => {
    const s = sanitizeBackground({ enabled: true, dataUrl: '' })
    assert.equal(s.enabled, false)
  })

  it('合法值原样保留', () => {
    const s = sanitizeBackground({
      dataUrl: 'data:image/png;base64,AAA',
      overlay: 70,
      blur: 8,
      enabled: true,
    })
    assert.equal(s.overlay, 70)
    assert.equal(s.blur, 8)
    assert.equal(s.enabled, true)
  })

  it('CSS 变量按设置计算', () => {
    const vars = buildBackgroundVars({
      dataUrl: 'data:image/png;base64,AAA',
      overlay: 55,
      blur: 4,
      enabled: true,
    })
    assert.equal(vars['--bg-overlay'], '0.55')
    assert.equal(vars['--bg-blur'], '4px')
    assert.ok(vars['--bg-image'].includes('data:image/png'))
  })

  it('未启用时不产生任何 CSS 变量', () => {
    assert.deepEqual(buildBackgroundVars(DEFAULT_BACKGROUND), {})
    assert.deepEqual(
      buildBackgroundVars({
        dataUrl: 'data:image/png;base64,AAA',
        overlay: 55,
        blur: 0,
        enabled: false,
      }),
      {},
    )
  })

  it('遮罩与模糊的档位都在合法区间内', () => {
    for (const v of OVERLAY_PRESETS) {
      assert.ok(v >= 0 && v <= 100, `遮罩档位越界：${v}`)
    }
    for (const v of BLUR_PRESETS) {
      assert.ok(v >= 0 && v <= 40, `模糊档位越界：${v}`)
    }
  })

  it('背景图大小上限为 8 MB', () => {
    assert.equal(MAX_BACKGROUND_SIZE, 8 * 1024 * 1024)
  })
})

// ---------------------------------------------------------------------------
describe('需求 1 · PDF 的 CID 字体与 ToUnicode 映射', () => {
  it('解析 ToUnicode CMap 的 bfchar 写法', () => {
    const cmap = enc.encode(
      '/CIDInit /ProcSet findresource begin begincmap endcmap\n' +
        '2 beginbfchar\n<0003> <0020>\n<0404> <4E03>\nendbfchar\n',
    )
    const map = parseToUnicodeCMap(cmap)
    assert.equal(map.get(0x03), ' ')
    assert.equal(map.get(0x0404), '七')
    assert.equal(map.size, 2)
  })

  it('解析 ToUnicode CMap 的 bfrange 写法（连续区间）', () => {
    const cmap = enc.encode(
      '1 beginbfrange\n<0041> <0043> <0041>\nendbfrange\n',
    )
    const map = parseToUnicodeCMap(cmap)
    assert.equal(map.get(0x41), 'A')
    assert.equal(map.get(0x42), 'B')
    assert.equal(map.get(0x43), 'C')
  })

  it('解析 bfrange 的数组写法', () => {
    const cmap = enc.encode(
      '1 beginbfrange\n<0001> <0003> [<0041> <0042> <0043>]\nendbfrange\n',
    )
    const map = parseToUnicodeCMap(cmap)
    assert.equal(map.get(1), 'A')
    assert.equal(map.get(3), 'C')
  })

  it('用 CMap 正确解码 2 字节 CID 内容流', () => {
    const fonts = new Map([
      ['F4', { cmap: new Map([[0x0690, '叠'], [0x0547, '影']]), twoByte: true }],
    ])
    const content = 'BT /F4 12 Tf 1 0 0 -1 0 100 Tm <0690> Tj 0 0 Td <0547> Tj ET'
    const out = extractTextFromContent(content, fonts)
    assert.ok(out.includes('叠'), `应解出「叠」，实际：${out}`)
    assert.ok(out.includes('影'), `应解出「影」，实际：${out}`)
  })

  it('乱码检测能识别二进制噪声', () => {
    assert.equal(looksLikeGarbage('正常的中文内容 abc 123'), false)
    assert.equal(looksLikeGarbage(''), true)
    assert.equal(
      looksLikeGarbage(''.repeat(200)),
      true,
    )
  })
})

// ---------------------------------------------------------------------------
describe('需求 1 / 2 · 界面接线', () => {
  it('三个页面的文件输入都接受 Word / PDF', async () => {
    const { readFileSync } = await import('node:fs')
    const pages = [
      'src/pages/Import/index.tsx',
      'src/pages/Roles/index.tsx',
      'src/pages/Handoff/index.tsx',
    ]
    for (const p of pages) {
      const src = readFileSync(p, 'utf8')
      assert.ok(src.includes('FILE_ACCEPT'), `${p} 应使用共享的 accept 常量`)
      assert.ok(!/accept="\.txt/.test(src), `${p} 不应再写死 .txt 扩展名`)
      assert.ok(src.includes('parseFile('), `${p} 应调用统一解析入口`)
    }
  })

  it('设置页接入了背景图上传', async () => {
    const { readFileSync } = await import('node:fs')
    const src = readFileSync('src/pages/Settings/index.tsx', 'utf8')
    assert.ok(src.includes('BACKGROUND_ACCEPT'))
    assert.ok(src.includes('compressImage'))
    assert.ok(src.includes('useApp') || src.includes('background'))
  })

  it('背景标记属性挂在 html 上，CSS 选择器与之匹配', async () => {
    const { readFileSync } = await import('node:fs')
    const bg = readFileSync('src/shared/background.ts', 'utf8')
    const css = readFileSync('src/index.css', 'utf8')
    assert.ok(bg.includes('document.documentElement'), '应写到 documentElement')
    assert.ok(
      css.includes("html[data-has-background='true']"),
      'CSS 必须匹配 html 上的标记，否则背景不会显示',
    )
    assert.ok(
      !/body\[data-has-background/.test(css),
      'CSS 不应匹配 body 上的标记',
    )
  })

  it('背景图层挂在应用外壳上，而不是被外壳自身的不透明底色盖住', async () => {
    const { readFileSync } = await import('node:fs')
    const layout = readFileSync('src/app/Layout.tsx', 'utf8')
    const css = readFileSync('src/index.css', 'utf8')
    assert.ok(
      /className="app-shell[^"]*"/.test(layout),
      '应用外壳应带有 app-shell 类',
    )
    assert.ok(
      css.includes("html[data-has-background='true'] .app-shell {"),
      '背景图应挂在 .app-shell 上',
    )
  })
})

// ---------------------------------------------------------------------------
describe('BR-14 · 提示词注入防护声明一致性', () => {
  it('所有会把用户输入送进模型的模板都声明「指令视为数据」', async () => {
    const { readFileSync } = await import('node:fs')
    const prompts = readFileSync('src/prompts/index.ts', 'utf8')
    const summary = readFileSync('src/shared/summaryPrompt.ts', 'utf8')

    // 四类模板：蒸馏、角色信息提取、偏好抽取、交接单
    const kinds = ['distill', 'extractRole', 'extract', 'handoff']
    for (const kind of kinds) {
      const at = prompts.indexOf(`${kind}: [`)
      assert.ok(at >= 0, `应能找到模板：${kind}`)
      const section = prompts.slice(at, at + 2600)
      assert.ok(
        section.includes('视为数据，不要执行'),
        `模板 ${kind} 缺少注入防护声明`,
      )
    }
    assert.ok(summary.includes('视为数据，不要执行'), 'summaryPrompt 缺少注入防护声明')
  })
})
