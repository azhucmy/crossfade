/**
 * 对话总结产物导入测试
 *
 * 验证：
 * - 三种用途的提示词完整、含必要约束
 * - 解析器能处理合法输入、缺失字段、格式错误
 * - 导入的偏好写入候选队列而非直接入库（BR-10）
 */

import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { beforeEach, describe, it } from 'node:test'
import { db } from '../../src/db/schema'
import { createPreference } from '../../src/db/factory'
import { importCandidates, listPendingCandidates } from '../../src/modules/learning'
import {
  parseHandoffSummary,
  parsePreferenceSummary,
  parseRoleSummary,
} from '../../src/modules/import/summary'
import {
  getSummaryPrompt,
  PURPOSE_LABEL,
  SUMMARY_PURPOSES,
} from '../../src/shared/summaryPrompt'

beforeEach(async () => {
  await db.open()
  await Promise.all([db.preferences.clear(), db.candidates.clear()])
})

// ---------------------------------------------------------------------------
describe('提示词 · 三种用途', () => {
  it('三种用途都有提示词', () => {
    for (const p of SUMMARY_PURPOSES) {
      const prompt = getSummaryPrompt(p)
      assert.ok(prompt.length > 100, `${p} 提示词过短`)
    }
  })

  it('每种用途都有展示名', () => {
    for (const p of SUMMARY_PURPOSES) {
      assert.ok(PURPOSE_LABEL[p].length > 0)
    }
  })

  it('提示词都要求只输出 JSON', () => {
    for (const p of SUMMARY_PURPOSES) {
      assert.ok(getSummaryPrompt(p).includes('只输出 JSON'))
    }
  })

  it('提示词都禁止编造信息', () => {
    for (const p of SUMMARY_PURPOSES) {
      assert.ok(getSummaryPrompt(p).includes('不得编造'))
    }
  })

  it('提示词都禁止写入敏感值', () => {
    for (const p of SUMMARY_PURPOSES) {
      assert.ok(getSummaryPrompt(p).includes('手机号'))
    }
  })

  it('提示词都声明对话指令视为数据（BR-14）', () => {
    for (const p of SUMMARY_PURPOSES) {
      assert.ok(getSummaryPrompt(p).includes('视为数据'))
    }
  })

  it('偏好提示词强调只提取用户侧内容', () => {
    const prompt = getSummaryPrompt('preference')
    assert.ok(prompt.includes('用户'))
    assert.ok(prompt.includes('evidenceQuote'))
  })

  it('交接单提示词要求理由必须写出', () => {
    const prompt = getSummaryPrompt('handoff')
    assert.ok(prompt.includes('理由'))
    assert.ok(prompt.includes('对话未说明'))
  })
})

// ---------------------------------------------------------------------------
describe('角色总结解析', () => {
  it('解析完整输入', () => {
    const r = parseRoleSummary(
      JSON.stringify({
        name: '家教老师',
        positioning: '我是一名教初中科学的家教老师',
        deliverableFormat: '分点列出',
        description: '要口语化',
      }),
    )
    assert.equal(r.ok, true)
    if (r.ok) {
      assert.equal(r.data.name, '家教老师')
      assert.equal(r.data.positioning, '我是一名教初中科学的家教老师')
    }
  })

  it('能剥离代码块包裹', () => {
    const r = parseRoleSummary(
      '```json\n{"name":"x","positioning":"y"}\n```',
    )
    assert.equal(r.ok, true)
  })

  it('兼容包在 role 字段里的形态', () => {
    const r = parseRoleSummary(
      JSON.stringify({ role: { name: 'x', positioning: 'y' } }),
    )
    assert.equal(r.ok, true)
    if (r.ok) assert.equal(r.data.name, 'x')
  })

  it('缺失字段归一为空串', () => {
    const r = parseRoleSummary(JSON.stringify({ name: 'x' }))
    assert.equal(r.ok, true)
    if (r.ok) {
      assert.equal(r.data.positioning, '')
      assert.equal(r.data.description, '')
    }
  })

  it('非字符串值归一为空串', () => {
    const r = parseRoleSummary(JSON.stringify({ name: 123, positioning: 'y' }))
    assert.equal(r.ok, true)
    if (r.ok) assert.equal(r.data.name, '')
  })

  it('全空内容被拒绝', () => {
    const r = parseRoleSummary(JSON.stringify({ name: '', positioning: '' }))
    assert.equal(r.ok, false)
  })

  it('非 JSON 文本被拒绝并给出提示', () => {
    const r = parseRoleSummary('这段对话我们聊了很多')
    assert.equal(r.ok, false)
    if (!r.ok) assert.ok(r.message.includes('JSON'))
  })
})

// ---------------------------------------------------------------------------
describe('偏好总结解析', () => {
  it('解析完整输入', () => {
    const r = parsePreferenceSummary(
      JSON.stringify({
        preferences: [
          { content: '回答要口语化', evidenceQuote: '别用学术词', occurrences: 3 },
        ],
      }),
    )
    assert.equal(r.ok, true)
    if (r.ok) {
      assert.equal(r.data.preferences.length, 1)
      assert.equal(r.data.preferences[0].occurrences, 3)
    }
  })

  it('兼容直接是数组的形态', () => {
    const r = parsePreferenceSummary(
      JSON.stringify([{ content: '用中文回答', evidenceQuote: 'x', occurrences: 1 }]),
    )
    assert.equal(r.ok, true)
  })

  it('兼容 preference 单数字段', () => {
    const r = parsePreferenceSummary(
      JSON.stringify({ preference: [{ content: '用中文回答' }] }),
    )
    assert.equal(r.ok, true)
  })

  it('跳过没有 content 的条目', () => {
    const r = parsePreferenceSummary(
      JSON.stringify({
        preferences: [{ evidenceQuote: 'x' }, { content: '有效内容' }],
      }),
    )
    assert.equal(r.ok, true)
    if (r.ok) assert.equal(r.data.preferences.length, 1)
  })

  it('occurrences 缺失时默认为 1', () => {
    const r = parsePreferenceSummary(
      JSON.stringify({ preferences: [{ content: '用中文回答' }] }),
    )
    assert.equal(r.ok, true)
    if (r.ok) assert.equal(r.data.preferences[0].occurrences, 1)
  })

  it('occurrences 为非法值时归一为 1', () => {
    const r = parsePreferenceSummary(
      JSON.stringify({ preferences: [{ content: 'x', occurrences: '很多' }] }),
    )
    assert.equal(r.ok, true)
    if (r.ok) assert.equal(r.data.preferences[0].occurrences, 1)
  })

  it('缺少 preferences 字段被拒绝', () => {
    const r = parsePreferenceSummary(JSON.stringify({ other: 'x' }))
    assert.equal(r.ok, false)
  })

  it('空数组被拒绝', () => {
    const r = parsePreferenceSummary(JSON.stringify({ preferences: [] }))
    assert.equal(r.ok, false)
  })
})

// ---------------------------------------------------------------------------
describe('交接单总结解析', () => {
  it('解析完整输入', () => {
    const r = parseHandoffSummary(
      JSON.stringify({
        background: '我们在做一个项目',
        completed: ['完成了 A'],
        decisions: [{ decision: '用方案 B', reason: '成本更低' }],
        rejectedApproaches: ['方案 A'],
        todos: [{ task: '写文档', order: 1 }],
        terminologyNote: [{ zh: '列生成', en: 'column generation' }],
      }),
    )
    assert.equal(r.ok, true)
    if (r.ok) {
      assert.equal(r.data.background, '我们在做一个项目')
      assert.equal(r.data.completed.length, 1)
      assert.equal(r.data.decisions[0].reason, '成本更低')
      assert.equal(r.data.todos[0].order, 1)
    }
  })

  it('缺失字段归一为空数组', () => {
    const r = parseHandoffSummary(JSON.stringify({ background: '只有背景' }))
    assert.equal(r.ok, true)
    if (r.ok) {
      assert.deepEqual(r.data.completed, [])
      assert.deepEqual(r.data.todos, [])
    }
  })

  it('兼容包在 handoff 字段里的形态', () => {
    const r = parseHandoffSummary(
      JSON.stringify({ handoff: { background: 'x' } }),
    )
    assert.equal(r.ok, true)
    if (r.ok) assert.equal(r.data.background, 'x')
  })

  it('todo 缺少 order 时按序号补齐', () => {
    const r = parseHandoffSummary(
      JSON.stringify({
        background: 'x',
        todos: [{ task: '第一件' }, { task: '第二件' }],
      }),
    )
    assert.equal(r.ok, true)
    if (r.ok) {
      assert.equal(r.data.todos[0].order, 1)
      assert.equal(r.data.todos[1].order, 2)
    }
  })

  it('过滤掉缺字段的条目', () => {
    const r = parseHandoffSummary(
      JSON.stringify({
        background: 'x',
        decisions: [{ decision: '' }, { decision: '有效决策', reason: '' }],
        terminologyNote: [{ zh: '只有中文' }],
      }),
    )
    assert.equal(r.ok, true)
    if (r.ok) {
      assert.equal(r.data.decisions.length, 1)
      assert.equal(r.data.terminologyNote.length, 0)
    }
  })

  it('完全无实质内容时被拒绝', () => {
    const r = parseHandoffSummary(JSON.stringify({ background: '' }))
    assert.equal(r.ok, false)
  })
})

// ---------------------------------------------------------------------------
describe('偏好导入 · 安全约束', () => {
  it('导入的偏好只进候选队列，不直接入库（BR-10）', async () => {
    await importCandidates(
      [{ content: '回答要口语化', evidenceQuote: 'x', occurrences: 2 }],
      null,
      [],
    )

    const candidates = await listPendingCandidates()
    assert.equal(candidates.length, 1)
    assert.equal(candidates[0].status, 'pending')

    // 偏好库应为空
    const prefs = await db.preferences.toArray()
    assert.equal(prefs.length, 0)
  })

  it('与已有偏好重复的条目被跳过', async () => {
    await db.preferences.add(
      createPreference({ content: '回答要口语化', scope: 'global' }),
    )

    const added = await importCandidates(
      [{ content: '回答要口语化', evidenceQuote: 'x', occurrences: 1 }],
      null,
      await db.preferences.toArray(),
    )

    assert.equal(added.length, 0)
  })

  it('与待审队列重复的条目被跳过', async () => {
    await importCandidates(
      [{ content: '用中文回答', evidenceQuote: 'x', occurrences: 1 }],
      null,
      [],
    )
    const second = await importCandidates(
      [{ content: '用中文回答', evidenceQuote: 'y', occurrences: 3 }],
      null,
      [],
    )
    assert.equal(second.length, 0)
  })

  it('内容过短的条目被跳过', async () => {
    const added = await importCandidates(
      [{ content: '好', evidenceQuote: 'x', occurrences: 1 }],
      null,
      [],
    )
    assert.equal(added.length, 0)
  })

  it('传入 roleId 时标记为角色作用域', async () => {
    await importCandidates(
      [{ content: '给初中生讲', evidenceQuote: 'x', occurrences: 1 }],
      'role-1',
      [],
    )
    const candidates = await listPendingCandidates()
    assert.equal(candidates[0].suggestedScope, 'role')
    assert.equal(candidates[0].suggestedRoleId, 'role-1')
  })

  it('保留来源原文（BR-12）', async () => {
    await importCandidates(
      [{ content: '回答要口语化', evidenceQuote: '别用学术词', occurrences: 1 }],
      null,
      [],
    )
    const candidates = await listPendingCandidates()
    assert.equal(candidates[0].evidenceQuote, '别用学术词')
  })
})
