/**
 * MOD-08 · 编辑与导出域
 *
 * 依据：《叠影-开发交接文档-v3.0》
 * - 6.2 MOD-08 职责：分栏编辑器、条目级编辑与定位、复制 / Markdown / PDF 导出
 *   **不修改原始产出**
 * - BR-07.2 映射表永不出现在导出文件
 */

import type { EnhanceResult, HandoffDoc } from '../../schemas'

// ---------------------------------------------------------------------------
// 增强结果 → 可读文本
// ---------------------------------------------------------------------------

/** 把增强结果渲染成五段结构的纯文本（用于复制与导出） */
export function enhanceToText(result: EnhanceResult): string {
  const lines: string[] = []

  lines.push('【角色设定】')
  lines.push(`角色：${result.roleSetting.roleName}`)
  lines.push(`定位：${result.roleSetting.positioning}`)
  if (result.roleSetting.tone) {
    lines.push(`语气：${result.roleSetting.tone}`)
  }
  lines.push('')

  lines.push('【任务描述】')
  lines.push(result.taskDescription)
  lines.push('')

  lines.push('【约束与偏好】')
  if (result.constraints.length === 0) {
    lines.push('无额外要求')
  } else {
    result.constraints.forEach((c, i) => {
      const sourceLabel = c.source === 'manual' ? '手动' : '学习'
      lines.push(`${i + 1}. ${c.content}（来源：${sourceLabel}）`)
      if (c.evidence) {
        lines.push(`   依据：「${c.evidence}」`)
      }
    })
  }
  lines.push('')

  lines.push('【输出格式】')
  lines.push(result.outputFormat)
  lines.push('')

  lines.push('【预期产出】')
  lines.push(result.expectedDeliverable)

  return lines.join('\n')
}

/** 把增强结果渲染成 Markdown（用于导出文件） */
export function enhanceToMarkdown(result: EnhanceResult): string {
  const lines: string[] = []

  lines.push('# 增强后的提示词')
  lines.push('')
  lines.push(`> 置信度：${(result.confidence * 100).toFixed(0)}%`)
  lines.push('')

  lines.push('## 一、角色设定')
  lines.push('')
  lines.push(`- **角色**：${result.roleSetting.roleName}`)
  lines.push(`- **定位**：${result.roleSetting.positioning}`)
  if (result.roleSetting.tone) {
    lines.push(`- **语气**：${result.roleSetting.tone}`)
  }
  lines.push('')

  lines.push('## 二、任务描述')
  lines.push('')
  lines.push(result.taskDescription)
  lines.push('')

  lines.push('## 三、约束与偏好')
  lines.push('')
  if (result.constraints.length === 0) {
    lines.push('无额外要求')
  } else {
    result.constraints.forEach((c, i) => {
      const sourceLabel = c.source === 'manual' ? '手动' : '学习'
      lines.push(`${i + 1}. ${c.content}（来源：${sourceLabel}）`)
      if (c.evidence) {
        lines.push(`   > 依据：「${c.evidence}」`)
      }
    })
  }
  lines.push('')

  lines.push('## 四、输出格式')
  lines.push('')
  lines.push(result.outputFormat)
  lines.push('')

  lines.push('## 五、预期产出')
  lines.push('')
  lines.push(result.expectedDeliverable)

  return lines.join('\n')
}

// ---------------------------------------------------------------------------
// 交接单 → 可读文本
// ---------------------------------------------------------------------------

/** 把交接单渲染成七区块纯文本 */
export function handoffToText(doc: HandoffDoc): string {
  const lines: string[] = []

  lines.push('【角色设定】')
  lines.push(`角色：${doc.roleSetting.roleName}`)
  lines.push(`定位：${doc.roleSetting.positioning}`)
  if (doc.roleSetting.tone) {
    lines.push(`语气：${doc.roleSetting.tone}`)
  }
  if (doc.roleSetting.keyPreferences.length > 0) {
    lines.push('关键偏好：')
    doc.roleSetting.keyPreferences.forEach((p) => lines.push(`  · ${p}`))
  }
  lines.push('')

  lines.push('【背景与目标】')
  lines.push(doc.background)
  lines.push('')

  lines.push('【已完成事项】')
  if (doc.completed.length === 0) {
    lines.push('（无）')
  } else {
    doc.completed.forEach((c) => lines.push(`· ${c}`))
  }
  lines.push('')

  lines.push('【关键决策与理由】')
  if (doc.decisions.length === 0) {
    lines.push('（无）')
  } else {
    doc.decisions.forEach((d) => {
      lines.push(`· 决策：${d.decision}`)
      lines.push(`  理由：${d.reason}`)
    })
  }
  lines.push('')

  lines.push('【已排除方案】')
  if (doc.rejectedApproaches.length === 0) {
    lines.push('（无）')
  } else {
    doc.rejectedApproaches.forEach((r) => lines.push(`· ${r}`))
  }
  lines.push('')

  lines.push('【待办与下一步】')
  if (doc.todos.length === 0) {
    lines.push('（无）')
  } else {
    const sorted = [...doc.todos].sort((a, b) => a.order - b.order)
    sorted.forEach((t) => lines.push(`${t.order}. ${t.task}`))
  }
  lines.push('')

  lines.push('【术语附注】')
  if (doc.terminologyNote.length === 0) {
    lines.push('（无）')
  } else {
    doc.terminologyNote.forEach((t) => lines.push(`· ${t.zh} → ${t.en}`))
  }

  return lines.join('\n')
}

/** 把交接单渲染成 Markdown */
export function handoffToMarkdown(doc: HandoffDoc): string {
  const lines: string[] = []

  lines.push('# 交接单')
  lines.push('')
  lines.push(`> 置信度：${(doc.confidence * 100).toFixed(0)}%`)
  lines.push('')

  lines.push('## 角色设定')
  lines.push('')
  lines.push(`- **角色**：${doc.roleSetting.roleName}`)
  lines.push(`- **定位**：${doc.roleSetting.positioning}`)
  if (doc.roleSetting.tone) {
    lines.push(`- **语气**：${doc.roleSetting.tone}`)
  }
  if (doc.roleSetting.keyPreferences.length > 0) {
    lines.push('- **关键偏好**：')
    doc.roleSetting.keyPreferences.forEach((p) => lines.push(`  - ${p}`))
  }
  lines.push('')

  lines.push('## 背景与目标')
  lines.push('')
  lines.push(doc.background)
  lines.push('')

  lines.push('## 已完成事项')
  lines.push('')
  if (doc.completed.length === 0) {
    lines.push('（无）')
  } else {
    doc.completed.forEach((c) => lines.push(`- ${c}`))
  }
  lines.push('')

  lines.push('## 关键决策与理由')
  lines.push('')
  if (doc.decisions.length === 0) {
    lines.push('（无）')
  } else {
    doc.decisions.forEach((d) => {
      lines.push(`- **决策**：${d.decision}`)
      lines.push(`  - 理由：${d.reason}`)
    })
  }
  lines.push('')

  lines.push('## 已排除方案')
  lines.push('')
  if (doc.rejectedApproaches.length === 0) {
    lines.push('（无）')
  } else {
    doc.rejectedApproaches.forEach((r) => lines.push(`- ${r}`))
  }
  lines.push('')

  lines.push('## 待办与下一步')
  lines.push('')
  if (doc.todos.length === 0) {
    lines.push('（无）')
  } else {
    const sorted = [...doc.todos].sort((a, b) => a.order - b.order)
    sorted.forEach((t) => lines.push(`${t.order}. ${t.task}`))
  }
  lines.push('')

  lines.push('## 术语附注')
  lines.push('')
  if (doc.terminologyNote.length === 0) {
    lines.push('（无）')
  } else {
    lines.push('| 中文 | 英文 |')
    lines.push('| --- | --- |')
    doc.terminologyNote.forEach((t) => lines.push(`| ${t.zh} | ${t.en} |`))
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
      message: `导出失败，内容已保留，请重试（${
        error instanceof Error ? error.message : '未知错误'
      }）`,
    }
  }
}

/** 复制到剪贴板 */
export async function copyToClipboard(
  text: string,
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
      return { ok: false, message: '复制失败，请手动选中后复制' }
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
