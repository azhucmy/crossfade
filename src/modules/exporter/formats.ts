/**
 * 交接单多格式导出
 *
 * 依据：《crossfade 改进需求 2.0》需求 1.4：
 * 交接单功能保持不变，增添导出格式选项：文本、PDF、Word。
 *
 * 实现约束：本项目不引入后端，因此
 * - 文本：直接下载 .txt
 * - Word：用 docx 库在浏览器端生成 .docx
 * - PDF：用浏览器原生打印能力生成（打印对话框中选「另存为 PDF」）
 *
 * 三种格式都不经过任何服务器。
 */

import {
  Document,
  Packer,
  Paragraph,
  TextRun,
  HeadingLevel,
  AlignmentType,
} from 'docx'
import type { HandoffDoc } from '../../schemas'
import { fixed, translate, zh, type Locale } from '../../shared/i18n'

/** 导出格式 */
export type ExportFormat = 'text' | 'pdf' | 'word'

/** 格式选项（界面下拉用） */
export const EXPORT_FORMATS: Array<{ value: ExportFormat; label: string }> = [
  { value: 'text', label: fixed('文本') },
  { value: 'pdf', label: fixed('PDF') },
  { value: 'word', label: fixed('Word') },
]

/** 触发浏览器下载 */
function triggerDownload(blob: Blob, filename: string): boolean {
  try {
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
    return true
  } catch {
    return false
  }
}

// ---------------------------------------------------------------------------
// 文本
// ---------------------------------------------------------------------------

/** 导出为 .txt */
export function exportAsText(content: string, filename: string): boolean {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' })
  return triggerDownload(blob, filename)
}

// ---------------------------------------------------------------------------
// Word
// ---------------------------------------------------------------------------

/** 交接单 → Word 段落数组 */
/**
 * 生成 Word 文档的段落结构（纯函数）。
 *
 * 导出为 public，便于测试直接校验「导出内容随语言变化」。
 */
export function buildWordParagraphs(doc: HandoffDoc, locale: Locale): Paragraph[] {
  const t = (key: string, vars?: Record<string, string | number>) =>
    translate(locale, key, vars)
  const p: Paragraph[] = []

  const h1 = (text: string) =>
    new Paragraph({
      text,
      heading: HeadingLevel.HEADING_1,
      spacing: { after: 240 },
    })

  const h2 = (text: string) =>
    new Paragraph({
      text,
      heading: HeadingLevel.HEADING_2,
      spacing: { before: 240, after: 120 },
    })

  const body = (text: string) =>
    new Paragraph({
      children: [new TextRun({ text, size: 22 })],
      spacing: { after: 120 },
    })

  const bullet = (text: string) =>
    new Paragraph({
      children: [new TextRun({ text, size: 22 })],
      bullet: { level: 0 },
      spacing: { after: 80 },
    })

  // 标题
  p.push(
    new Paragraph({
      children: [new TextRun({ text: t('交接单'), bold: true, size: 36 })],
      alignment: AlignmentType.CENTER,
      spacing: { after: 120 },
    }),
  )
  p.push(
    new Paragraph({
      children: [
        new TextRun({
          text: t('置信度 {n}%', { n: (doc.confidence * 100).toFixed(0) }),
          size: 18,
          color: '888888',
        }),
      ],
      alignment: AlignmentType.CENTER,
      spacing: { after: 360 },
    }),
  )

  // 角色设定
  p.push(h1(t('角色设定')))
  p.push(body(t('角色：{v}', { v: doc.roleSetting.roleName })))
  p.push(body(t('定位：{v}', { v: doc.roleSetting.positioning })))
  if (doc.roleSetting.tone) {
    p.push(body(t('语气：{v}', { v: doc.roleSetting.tone })))
  }
  if (doc.roleSetting.keyPreferences.length > 0) {
    p.push(body(t('关键偏好：{v}', { v: doc.roleSetting.keyPreferences.join('；') })))
  }

  // 背景与目标
  p.push(h1(t('背景与目标')))
  doc.background.split('\n').forEach((line) => {
    if (line.trim()) p.push(body(line))
  })

  // 已完成事项
  p.push(h1(t('已完成事项')))
  if (doc.completed.length === 0) p.push(body(t('（无）')))
  doc.completed.forEach((c) => p.push(bullet(c)))

  // 关键决策与理由
  p.push(h1(t('关键决策与理由')))
  if (doc.decisions.length === 0) p.push(body(t('（无）')))
  doc.decisions.forEach((d) => {
    p.push(h2(t('决策：{v}', { v: d.decision })))
    p.push(body(t('理由：{v}', { v: d.reason })))
  })

  // 已排除方案
  p.push(h1(t('已排除方案')))
  if (doc.rejectedApproaches.length === 0) p.push(body(t('（无）')))
  doc.rejectedApproaches.forEach((r) => p.push(bullet(r)))

  // 待办与下一步
  p.push(h1(t('待办与下一步')))
  if (doc.todos.length === 0) p.push(body(t('（无）')))
  ;[...doc.todos]
    .sort((a, b) => a.order - b.order)
    .forEach((t) => p.push(body(`${t.order}. ${t.task}`)))

  // 术语附注
  p.push(h1(t('术语附注')))
  if (doc.terminologyNote.length === 0) p.push(body(t('（无）')))
  doc.terminologyNote.forEach((t) => p.push(body(`${t.zh} → ${t.en}`)))

  return p
}

/**
 * 导出为 .docx。
 * 在浏览器端生成，不经过任何服务器。
 */
export async function exportAsWord(
  doc: HandoffDoc,
  filename: string,
  /** 界面语言：决定文档里的标签措辞 */
  locale: Locale = 'zh-CN',
): Promise<boolean> {
  try {
    const document = new Document({
      sections: [
        {
          properties: {},
          children: buildWordParagraphs(doc, locale),
        },
      ],
    })

    const blob = await Packer.toBlob(document)
    return triggerDownload(blob, filename)
  } catch (error) {
    console.error(zh('[叠影] Word 导出失败：'), error)
    return false
  }
}

// ---------------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------------

/** HTML 转义 */
function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/**
 * 导出为 PDF。
 *
 * 做法：把交接单渲染成打印友好的 HTML，打开浏览器打印对话框，
 * 用户在其中选择「另存为 PDF」。
 *
 * 为什么不用库生成：纯前端生成中文 PDF 需要内嵌中文字体，
 * 体积大且在各浏览器表现不一；浏览器原生打印的字体与排版更可靠。
 */
/**
 * 生成打印用的 HTML（纯函数）。
 *
 * 导出为 public，便于测试直接校验「导出内容随语言变化」。
 */
export function buildPdfHtml(
  doc: HandoffDoc,
  title: string,
  locale: Locale = 'zh-CN',
): string {
  const e = escapeHtml
  const t = (key: string, vars?: Record<string, string | number>) =>
    translate(locale, key, vars)
  const none = '<p class="none">' + e(t('（无）')) + '</p>'
  const li = (items: string[]) =>
    items.length === 0
      ? none
      : `<ul>${items.map((i) => `<li>${e(i)}</li>`).join('')}</ul>`

  const html = `<!doctype html>
<html lang="${locale}">
<head>
<meta charset="utf-8">
<title>${e(title)}</title>
<style>
  @page { size: A4; margin: 20mm 18mm; }
  body {
    font-family: "PingFang SC","Hiragino Sans GB","Microsoft YaHei",system-ui,sans-serif;
    font-size: 11pt; line-height: 1.7; color: #1c1917; margin: 0;
  }
  h1 {
    font-size: 20pt; text-align: center; margin: 0 0 4pt;
    letter-spacing: -0.01em;
  }
  .meta { text-align: center; color: #78716c; font-size: 9pt; margin-bottom: 20pt; }
  h2 {
    font-size: 13pt; margin: 18pt 0 6pt; padding-bottom: 4pt;
    border-bottom: 1px solid #e7e5e4; font-weight: 600;
  }
  h3 { font-size: 11pt; margin: 10pt 0 2pt; font-weight: 600; }
  p { margin: 0 0 6pt; }
  ul { margin: 0 0 8pt; padding-left: 18pt; }
  li { margin-bottom: 3pt; }
  .none { color: #a8a29e; }
  .reason { color: #57534e; margin: 0 0 8pt; }
  .term { font-family: ui-monospace, Consolas, monospace; }
  @media print { body { -webkit-print-color-adjust: exact; } }
</style>
</head>
<body>
  <h1>${e(t('交接单'))}</h1>
  <div class="meta">${e(t('置信度：{n}%', { n: (doc.confidence * 100).toFixed(0) }))}</div>

  <h2>${e(t('角色设定'))}</h2>
  <p>${e(t('角色：{v}', { v: doc.roleSetting.roleName }))}</p>
  <p>${e(t('定位：{v}', { v: doc.roleSetting.positioning }))}</p>
  ${doc.roleSetting.tone ? `<p>${e(t('语气：{v}', { v: doc.roleSetting.tone }))}</p>` : ''}
  ${
    doc.roleSetting.keyPreferences.length > 0
      ? `<p>${e(t('关键偏好：{v}', { v: doc.roleSetting.keyPreferences.join('；') }))}</p>`
      : ''
  }

  <h2>${e(t('背景与目标'))}</h2>
  <p>${e(doc.background).replace(/\n/g, '<br>')}</p>

  <h2>${e(t('已完成事项'))}</h2>
  ${li(doc.completed)}

  <h2>${e(t('关键决策与理由'))}</h2>
  ${
    doc.decisions.length === 0
      ? none
      : doc.decisions
          .map(
            (d) =>
              `<h3>${e(t('决策：{v}', { v: d.decision }))}</h3><p class="reason">${e(t('理由：{v}', { v: d.reason }))}</p>`,
          )
          .join('')
  }

  <h2>${e(t('已排除方案'))}</h2>
  ${li(doc.rejectedApproaches)}

  <h2>${e(t('待办与下一步'))}</h2>
  ${
    doc.todos.length === 0
      ? none
      : `<ol>${[...doc.todos]
          .sort((a, b) => a.order - b.order)
          .map((t2) => `<li>${e(t2.task)}</li>`)
          .join('')}</ol>`
  }

  <h2>${e(t('术语附注'))}</h2>
  ${
    doc.terminologyNote.length === 0
      ? none
      : `<ul>${doc.terminologyNote
          .map((t2) => `<li class="term">${e(t2.zh)} → ${e(t2.en)}</li>`)
          .join('')}</ul>`
  }

  <script>
    // Auto-open the print dialog once the document is rendered.
    window.addEventListener('load', function () {
      setTimeout(function () { window.print() }, 150)
    })
  </script>
</body>
</html>`
  return html
}

/** 导出为 PDF：生成 HTML 后唤起浏览器打印 */
export function exportAsPdf(
  doc: HandoffDoc,
  title: string,
  /** 界面语言：决定文档里的标签措辞 */
  locale: Locale = 'zh-CN',
): boolean {
  const html = buildPdfHtml(doc, title, locale)

  try {
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const win = window.open(url, '_blank')
    if (!win) {
      URL.revokeObjectURL(url)
      return false
    }
    // Release the object URL after printing finishes
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
    return true
  } catch (error) {
    console.error(zh('[叠影] PDF 导出失败：'), error)
    return false
  }
}
