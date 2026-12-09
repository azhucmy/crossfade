/**
 * MOD-08 · 编辑与导出域
 *
 * 依据：《叠影-开发交接文档-v3.0》
 * - 6.2 MOD-08 职责：分栏编辑器、条目级编辑与定位、复制 / Markdown / PDF 导出
 *   **不修改原始产出**
 * - BR-07.2 映射表永不出现在导出文件
 */

import type { EnhanceResult, HandoffDoc } from '../../schemas'
import { translate, type Locale } from '../../shared/i18n'

// ---------------------------------------------------------------------------
// 增强结果 → 可读文本
// ---------------------------------------------------------------------------

/** 把增强结果渲染成五段结构的纯文本（用于复制与导出） */
export function enhanceToText(
  result: EnhanceResult,
  locale: Locale = 'zh-CN',
): string {
  const t = (key: string, vars?: Record<string, string | number>) =>
    translate(locale, key, vars)
  const lines: string[] = []

  lines.push(t('【角色设定】'))
  lines.push(t('角色：{v}', { v: result.roleSetting.roleName }))
  lines.push(t('定位：{v}', { v: result.roleSetting.positioning }))
  if (result.roleSetting.tone) {
    lines.push(t('语气：{v}', { v: result.roleSetting.tone }))
  }
  lines.push('')

  lines.push(t('【任务描述】'))
  lines.push(result.taskDescription)
  lines.push('')

  lines.push(t('【约束与偏好】'))
  if (result.constraints.length === 0) {
    lines.push(t('无额外要求'))
  } else {
    result.constraints.forEach((c, i) => {
      const sourceLabel = c.source === 'manual' ? t('手动') : t('学习')
      lines.push(`${i + 1}. ${c.content}（${t('来源：{v}', { v: sourceLabel })}）`)
      if (c.evidence) {
        lines.push(`   ${t('依据：「{v}」', { v: c.evidence })}`)
      }
    })
  }
  lines.push('')

  lines.push(t('【输出格式】'))
  lines.push(result.outputFormat)
  lines.push('')

  lines.push(t('【预期产出】'))
  lines.push(result.expectedDeliverable)

  return lines.join('\n')
}

/** 把增强结果渲染成 Markdown（用于导出文件） */
export function enhanceToMarkdown(
  result: EnhanceResult,
  locale: Locale = 'zh-CN',
): string {
  const t = (key: string, vars?: Record<string, string | number>) =>
    translate(locale, key, vars)
  const lines: string[] = []

  lines.push(`# ${t('增强后的提示词')}`)
  lines.push('')
  lines.push(`> ${t('置信度：{n}%', { n: (result.confidence * 100).toFixed(0) })}`)
  lines.push('')

  lines.push(`## ${t('一、角色设定')}`)
  lines.push('')
  lines.push(`- **${t('角色')}**：${result.roleSetting.roleName}`)
  lines.push(`- **${t('定位')}**：${result.roleSetting.positioning}`)
  if (result.roleSetting.tone) {
    lines.push(`- **${t('语气')}**：${result.roleSetting.tone}`)
  }
  lines.push('')

  lines.push(`## ${t('二、任务描述')}`)
  lines.push('')
  lines.push(result.taskDescription)
  lines.push('')

  lines.push(`## ${t('三、约束与偏好')}`)
  lines.push('')
  if (result.constraints.length === 0) {
    lines.push(t('无额外要求'))
  } else {
    result.constraints.forEach((c, i) => {
      const sourceLabel = c.source === 'manual' ? t('手动') : t('学习')
      lines.push(`${i + 1}. ${c.content}（${t('来源：{v}', { v: sourceLabel })}）`)
      if (c.evidence) {
        lines.push(`   > ${t('依据：「{v}」', { v: c.evidence })}`)
      }
    })
  }
  lines.push('')

  lines.push(`## ${t('四、输出格式')}`)
  lines.push('')
  lines.push(result.outputFormat)
  lines.push('')

  lines.push(`## ${t('五、预期产出')}`)
  lines.push('')
  lines.push(result.expectedDeliverable)

  return lines.join('\n')
}

// ---------------------------------------------------------------------------
// 交接单 → 可读文本
// ---------------------------------------------------------------------------

/** 把交接单渲染成七区块纯文本 */
export function handoffToText(doc: HandoffDoc, locale: Locale = 'zh-CN'): string {
  const t = (key: string, vars?: Record<string, string | number>) =>
    translate(locale, key, vars)
  const lines: string[] = []

  lines.push(t('【角色设定】'))
  lines.push(t('角色：{v}', { v: doc.roleSetting.roleName }))
  lines.push(t('定位：{v}', { v: doc.roleSetting.positioning }))
  if (doc.roleSetting.tone) {
    lines.push(t('语气：{v}', { v: doc.roleSetting.tone }))
  }
  if (doc.roleSetting.keyPreferences.length > 0) {
    lines.push(t('关键偏好：'))
    doc.roleSetting.keyPreferences.forEach((p) => lines.push(`  · ${p}`))
  }
  lines.push('')

  lines.push(t('【背景与目标】'))
  lines.push(doc.background)
  lines.push('')

  lines.push(t('【已完成事项】'))
  if (doc.completed.length === 0) {
    lines.push(t('（无）'))
  } else {
    doc.completed.forEach((c) => lines.push(`· ${c}`))
  }
  lines.push('')

  lines.push(t('【关键决策与理由】'))
  if (doc.decisions.length === 0) {
    lines.push(t('（无）'))
  } else {
    doc.decisions.forEach((d) => {
      lines.push(`· ${t('决策：{v}', { v: d.decision })}`)
      lines.push(`  ${t('理由：{v}', { v: d.reason })}`)
    })
  }
  lines.push('')

  lines.push(t('【已排除方案】'))
  if (doc.rejectedApproaches.length === 0) {
    lines.push(t('（无）'))
  } else {
    doc.rejectedApproaches.forEach((r) => lines.push(`· ${r}`))
  }
  lines.push('')

  lines.push(t('【待办与下一步】'))
  if (doc.todos.length === 0) {
    lines.push(t('（无）'))
  } else {
    const sorted = [...doc.todos].sort((a, b) => a.order - b.order)
    sorted.forEach((t2) => lines.push(`${t2.order}. ${t2.task}`))
  }
  lines.push('')

  lines.push(t('【术语附注】'))
  if (doc.terminologyNote.length === 0) {
    lines.push(t('（无）'))
  } else {
    doc.terminologyNote.forEach((t2) => lines.push(`· ${t2.zh} → ${t2.en}`))
  }

  return lines.join('\n')
}

/** 把交接单渲染成 Markdown */
export function handoffToMarkdown(
  doc: HandoffDoc,
  locale: Locale = 'zh-CN',
): string {
  const t = (key: string, vars?: Record<string, string | number>) =>
    translate(locale, key, vars)
  const lines: string[] = []

  lines.push(`# ${t('交接单')}`)
  lines.push('')
  lines.push(`> ${t('置信度：{n}%', { n: (doc.confidence * 100).toFixed(0) })}`)
  lines.push('')

  lines.push(`## ${t('角色设定')}`)
  lines.push('')
  lines.push(`- **${t('角色')}**：${doc.roleSetting.roleName}`)
  lines.push(`- **${t('定位')}**：${doc.roleSetting.positioning}`)
  if (doc.roleSetting.tone) {
    lines.push(`- **${t('语气')}**：${doc.roleSetting.tone}`)
  }
  if (doc.roleSetting.keyPreferences.length > 0) {
    lines.push(`- **${t('关键偏好')}**：`)
    doc.roleSetting.keyPreferences.forEach((p) => lines.push(`  - ${p}`))
  }
  lines.push('')

  lines.push(`## ${t('背景与目标')}`)
  lines.push('')
  lines.push(doc.background)
  lines.push('')

  lines.push(`## ${t('已完成事项')}`)
  lines.push('')
  if (doc.completed.length === 0) {
    lines.push(t('（无）'))
  } else {
    doc.completed.forEach((c) => lines.push(`- ${c}`))
  }
  lines.push('')

  lines.push(`## ${t('关键决策与理由')}`)
  lines.push('')
  if (doc.decisions.length === 0) {
    lines.push(t('（无）'))
  } else {
    doc.decisions.forEach((d) => {
      lines.push(`- **${t('决策：{v}', { v: d.decision })}**`)
      lines.push(`  - ${t('理由：{v}', { v: d.reason })}`)
    })
  }
  lines.push('')

  lines.push(`## ${t('已排除方案')}`)
  lines.push('')
  if (doc.rejectedApproaches.length === 0) {
    lines.push(t('（无）'))
  } else {
    doc.rejectedApproaches.forEach((r) => lines.push(`- ${r}`))
  }
  lines.push('')

  lines.push(`## ${t('待办与下一步')}`)
  lines.push('')
  if (doc.todos.length === 0) {
    lines.push(t('（无）'))
  } else {
    const sorted = [...doc.todos].sort((a, b) => a.order - b.order)
    sorted.forEach((t2) => lines.push(`${t2.order}. ${t2.task}`))
  }
  lines.push('')

  lines.push(`## ${t('术语附注')}`)
  lines.push('')
  if (doc.terminologyNote.length === 0) {
    lines.push(t('（无）'))
  } else {
    lines.push(t('| 中文 | 英文 |'))
    lines.push('| --- | --- |')
    doc.terminologyNote.forEach((t2) => lines.push(`| ${t2.zh} | ${t2.en} |`))
  }

  return lines.join('\n')
}

// ---------------------------------------------------------------------------
// 导出
// ---------------------------------------------------------------------------

/**
 * 触发浏览器下载。
 *
 * 注意（BR-07.2）：导出内容里绝不包含脱敏映射表。
 */
export function downloadText(
  content: string,
  filename: string,
  mimeType = 'text/markdown;charset=utf-8',
  /** 界面语言：决定失败提示的措辞 */
  locale: Locale = 'zh-CN',
): { ok: true } | { ok: false; message: string } {
  try {
    const blob = new Blob([content], { type: mimeType })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = filename
    document.body.appendChild(anchor)
    anchor.click()
    document.body.removeChild(anchor)
    URL.revokeObjectURL(url)
    return { ok: true }
  } catch (error) {
    return {
      ok: false,
      message: translate(locale, '导出失败，内容已保留，请重试（{reason}）', {
        reason:
          error instanceof Error ? error.message : translate(locale, '未知错误'),
      }),
    }
  }
}

/** 复制到剪贴板 */
export async function copyToClipboard(
  text: string,
  /** 界面语言：决定失败提示的措辞 */
  locale: Locale = 'zh-CN',
): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    await navigator.clipboard.writeText(text)
    return { ok: true }
  } catch {
    // 降级：用临时 textarea
    try {
      const textarea = document.createElement('textarea')
      textarea.value = text
      textarea.style.position = 'fixed'
      textarea.style.opacity = '0'
      document.body.appendChild(textarea)
      textarea.select()
      document.execCommand('copy')
      document.body.removeChild(textarea)
      return { ok: true }
    } catch {
      return {
        ok: false,
        message: translate(locale, '复制失败，请手动选中后复制'),
      }
    }
  }
}

/** 生成文件名（带时间戳） */
export function makeFilename(prefix: string, ext: string): string {
  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(
    now.getDate(),
  )}-${pad(now.getHours())}${pad(now.getMinutes())}`
  return `${prefix}-${stamp}.${ext}`
}
