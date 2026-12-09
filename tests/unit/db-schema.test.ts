/**
 * T-01 验收测试：Dexie schema 与迁移框架
 *
 * 文档 T-01 验收标准：能创建库、写入读取各表、索引生效。
 *
 * 用法：npm test
 */

import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { beforeEach, describe, it } from 'node:test'
import {
  createAuditLog,
  createCandidate,
  createGeneration,
  createHandoff,
  createPiiMap,
  createPreference,
  createRole,
  createTerminology,
} from '../../src/db/factory'
import { db } from '../../src/db/schema'

/** 每个用例前清空所有表，保证互不干扰 */
beforeEach(async () => {
  await db.open()
  await Promise.all([
    db.roles.clear(),
    db.preferences.clear(),
    db.terminologies.clear(),
    db.handoffs.clear(),
    db.generations.clear(),
    db.candidates.clear(),
    db.piiMap.clear(),
    db.auditLogs.clear(),
  ])
})

describe('T-01 · 数据库创建与表结构', () => {
  it('能创建数据库并打开', async () => {
    await db.open()
    assert.equal(db.isOpen(), true)
  })

  it('8 张表全部存在', async () => {
    const names = db.tables.map((t) => t.name).sort()
    assert.deepEqual(names, [
      'auditLogs',
      'candidates',
      'generations',
      'handoffs',
      'piiMap',
      'preferences',
      'roles',
      'terminologies',
    ])
  })
})

describe('T-01 · 各表写入与读取', () => {
  it('roles：写入后能读回，isBuiltin 恒为 false', async () => {
    const role = createRole({ name: '家教老师', positioning: '我是一名家教' })
    await db.roles.add(role)

    const got = await db.roles.get(role.id)
    assert.equal(got?.name, '家教老师')
    assert.equal(got?.isBuiltin, false)
    assert.equal(got?.isHidden, false)
  })

  it('roles：角色名超过 24 字被截断', () => {
    const long = '一'.repeat(40)
    const role = createRole({ name: long, positioning: 'x' })
    assert.equal(role.name.length, 24)
  })

  it('preferences：手动偏好的默认值符合文档 9.2', async () => {
    const pref = createPreference({ content: '回答要口语化', scope: 'global' })
    await db.preferences.add(pref)

    const got = await db.preferences.get(pref.id)
    assert.equal(got?.source, 'manual')
    assert.equal(got?.strength, 0.6)
    assert.equal(got?.hitCount, 0)
    assert.equal(got?.status, 'active')
    assert.equal(got?.roleId, null)
    assert.equal(got?.evidenceQuote, null)
  })

  it('preferences：global 作用域强制 roleId 为 null', () => {
    const pref = createPreference({
      content: 'x',
      scope: 'global',
      roleId: 'some-role-id',
    })
    assert.equal(pref.roleId, null)
  })

  it('preferences：learned 来源缺证据原文时抛错（BR-12）', () => {
    assert.throws(
      () =>
        createPreference({ content: 'x', scope: 'global', source: 'learned' }),
      /evidenceQuote/,
    )
  })

  it('preferences：正文超过 120 字被截断', () => {
    const pref = createPreference({ content: '字'.repeat(200), scope: 'global' })
    assert.equal(pref.content.length, 120)
  })

  it('terminologies：写入后能读回', async () => {
    const role = createRole({ name: '研究者', positioning: 'x' })
    await db.roles.add(role)

    const term = createTerminology({
      roleId: role.id,
      zh: '列生成',
      en: 'column generation',
      note: '不要译成 list generation',
    })
    await db.terminologies.add(term)

    const got = await db.terminologies.get(term.id)
    assert.equal(got?.en, 'column generation')
    assert.equal(got?.note, '不要译成 list generation')
  })

  it('handoffs：默认值符合文档 9.2', async () => {
    const role = createRole({ name: 'x', positioning: 'x' })
    await db.roles.add(role)

    const handoff = createHandoff({
      roleId: role.id,
      content: '交接单正文',
      sourceLength: 1200,
    })
    await db.handoffs.add(handoff)

    const got = await db.handoffs.get(handoff.id)
    assert.equal(got?.language, 'zh')
    assert.equal(got?.lengthTier, 'standard')
    assert.equal(got?.piiMasked, true)
    assert.equal(got?.generationId, null)
  })

  it('generations：默认值符合文档 9.2', async () => {
    const role = createRole({ name: 'x', positioning: 'x' })
    await db.roles.add(role)

    const gen = createGeneration({
      type: 'enhance',
      roleId: role.id,
      modelId: 'deepseek-chat',
      modelName: 'DeepSeek',
      promptVersion: 'v1',
      ruleVersion: 'v1',
      durationMs: 1500,
      confidence: 0.82,
      preferenceIds: ['p1', 'p2'],
    })
    await db.generations.add(gen)

    const got = await db.generations.get(gen.id)
    assert.equal(got?.degraded, false)
    assert.equal(got?.schemaRetries, 0)
    assert.equal(got?.edited, false)
    assert.deepEqual(got?.preferenceIds, ['p1', 'p2'])
  })

  it('candidates：默认 pending 且未处理', async () => {
    const cand = createCandidate({
      content: '偏好候选',
      evidenceQuote: '原文',
      evidenceContext: '上下文',
    })
    await db.candidates.add(cand)

    const got = await db.candidates.get(cand.id)
    assert.equal(got?.status, 'pending')
    assert.equal(got?.resolvedAt, null)
    assert.equal(got?.occurrences, 1)
    assert.equal(got?.suggestedScope, 'global')
    assert.deepEqual(got?.conflictWith, [])
  })

  it('piiMap：只存哈希，不存明文', async () => {
    const map = createPiiMap('[姓名1]', 'a1b2c3hash', 'name')
    await db.piiMap.add(map)

    const got = await db.piiMap.get(map.id)
    assert.equal(got?.placeholder, '[姓名1]')
    assert.equal(got?.originalHash, 'a1b2c3hash')
    // 表里不应出现任何明文原值字段
    assert.equal(Object.keys(got ?? {}).includes('original'), false)
  })

  it('auditLogs：写入后能读回', async () => {
    const log = createAuditLog(
      'preference',
      'pref-1',
      'create',
      null,
      { content: 'x' },
    )
    await db.auditLogs.add(log)

    const got = await db.auditLogs.get(log.id)
    assert.equal(got?.action, 'create')
    assert.equal(got?.source, 'user')
    assert.equal(got?.before, null)
  })
})

describe('T-01 · 索引生效', () => {
  it('preferences：按 roleId 索引查询', async () => {
    const role = createRole({ name: 'x', positioning: 'x' })
    await db.roles.add(role)

    await db.preferences.bulkAdd([
      createPreference({ content: '角色偏好A', scope: 'role', roleId: role.id }),
      createPreference({ content: '角色偏好B', scope: 'role', roleId: role.id }),
      createPreference({ content: '全局偏好', scope: 'global' }),
    ])

    const rolePrefs = await db.preferences.where('roleId').equals(role.id).toArray()
    assert.equal(rolePrefs.length, 2)
  })

  it('preferences：[roleId+status] 复合索引查询「某角色的有效偏好」', async () => {
    const role = createRole({ name: 'x', positioning: 'x' })
    await db.roles.add(role)

    await db.preferences.bulkAdd([
      createPreference({ content: '生效1', scope: 'role', roleId: role.id }),
      createPreference({ content: '生效2', scope: 'role', roleId: role.id }),
      createPreference({
        content: '已归档',
        scope: 'role',
        roleId: role.id,
        status: 'archived',
      }),
    ])

    // 这是文档 9.2 标注的最高频查询
    const active = await db.preferences
      .where('[roleId+status]')
      .equals([role.id, 'active'])
      .toArray()

    assert.equal(active.length, 2)
    assert.equal(active.every((p) => p.status === 'active'), true)
  })

  it('preferences：按 scope 索引查询全局偏好', async () => {
    await db.preferences.bulkAdd([
      createPreference({ content: '全局1', scope: 'global' }),
      createPreference({ content: '全局2', scope: 'global' }),
      createPreference({ content: '角色', scope: 'role', roleId: 'r1' }),
    ])

    const globals = await db.preferences.where('scope').equals('global').toArray()
    assert.equal(globals.length, 2)
  })

  it('generations：preferenceIds 多值索引可反查', async () => {
    const role = createRole({ name: 'x', positioning: 'x' })
    await db.roles.add(role)

    await db.generations.bulkAdd([
      createGeneration({
        type: 'enhance',
        roleId: role.id,
        modelId: 'm',
        modelName: 'm',
        promptVersion: 'v1',
        ruleVersion: 'v1',
        durationMs: 1,
        confidence: 0.9,
        preferenceIds: ['p1', 'p2'],
      }),
      createGeneration({
        type: 'enhance',
        roleId: role.id,
        modelId: 'm',
        modelName: 'm',
        promptVersion: 'v1',
        ruleVersion: 'v1',
        durationMs: 1,
        confidence: 0.9,
        preferenceIds: ['p2', 'p3'],
      }),
    ])

    // 查询「注入过 p2 的所有生成记录」
    const hits = await db.generations.where('preferenceIds').equals('p2').toArray()
    assert.equal(hits.length, 2)
  })

  it('candidates：按 status 索引取待审队列', async () => {
    await db.candidates.bulkAdd([
      createCandidate({ content: 'a', evidenceQuote: 'a', evidenceContext: 'a' }),
      createCandidate({ content: 'b', evidenceQuote: 'b', evidenceContext: 'b' }),
    ])

    const pending = await db.candidates.where('status').equals('pending').toArray()
    assert.equal(pending.length, 2)
  })

  it('piiMap：originalHash 唯一，重复写入被拒绝', async () => {
    await db.piiMap.add(createPiiMap('[姓名1]', 'same-hash', 'name'))
    await assert.rejects(async () => {
      await db.piiMap.add(createPiiMap('[姓名2]', 'same-hash', 'name'))
    })
  })
})
