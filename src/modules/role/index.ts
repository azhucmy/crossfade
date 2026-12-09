/**
 * MOD-02 · 角色与偏好域
 *
 * 依据：《叠影-开发交接文档-v3.0》
 * - 6.2 MOD-02 职责：角色 CRUD、偏好 CRUD、作用域解析（BR-02）、强度与状态机流转
 * - 11.1 BR-02 作用域解析
 * - 12.3 偏好状态机
 * - T-03 验收：角色覆盖全局的用例通过；状态流转全部有单测
 */

import { db } from '../../db/schema'
import { createAuditLog, createPreference, createRole } from '../../db/factory'
import type {
  Preference,
  PreferenceScope,
  PreferenceStatus,
  Role,
} from '../../shared/types'
import type { PreferenceInput, RoleInput } from '../../db/factory'
import { fixed, translate, type Locale } from '../../shared/i18n'

// ---------------------------------------------------------------------------
// 角色 CRUD
// ---------------------------------------------------------------------------

/**
 * 列出未隐藏的角色，按最近更新排序。
 *
 * 注意：isHidden 是布尔值，IndexedDB 无法索引布尔类型，
 * 因此这里取全表后内存过滤（角色数量级很小，无性能问题）。
 */
export async function listRoles(): Promise<Role[]> {
  const rows = await db.roles.toArray()
  return rows
    .filter((r) => !r.isHidden)
    .sort((a, b) => b.updatedAt - a.updatedAt)
}

/** 列出全部角色（含隐藏） */
export async function listAllRoles(): Promise<Role[]> {
  const rows = await db.roles.toArray()
  return rows.sort((a, b) => b.updatedAt - a.updatedAt)
}

export async function getRole(id: string): Promise<Role | undefined> {
  return db.roles.get(id)
}

/** 新建角色 */
export async function addRole(input: RoleInput): Promise<Role> {
  const role = createRole(input)
  await db.roles.add(role)
  await db.auditLogs.add(
    createAuditLog('role', role.id, 'create', null, role),
  )
  return role
}

/** 更新角色 */
export async function updateRole(
  id: string,
  patch: Partial<Omit<Role, 'id' | 'createdAt' | 'isBuiltin'>>,
): Promise<void> {
  const before = await db.roles.get(id)
  if (!before) throw new Error(fixed('角色不存在'))

  const after: Role = {
    ...before,
    ...patch,
    id: before.id,
    createdAt: before.createdAt,
    isBuiltin: false, // 本项目不做内置角色，恒为 false
    updatedAt: Date.now(),
  }

  await db.roles.put(after)
  await db.auditLogs.add(
    createAuditLog('role', id, 'update', before, after),
  )
}

/**
 * 删除角色。
 * 文档要求删除为软删除，保留 30 天可恢复。
 * 关联的角色偏好与术语一并归档，避免孤儿数据。
 */
export async function deleteRole(id: string): Promise<void> {
  const before = await db.roles.get(id)
  if (!before) return

  // 软删除：置为隐藏
  await updateRole(id, { isHidden: true })

  // 关联数据归档
  const prefs = await db.preferences.where('roleId').equals(id).toArray()
  await Promise.all(
    prefs
      .filter((p) => p.status !== 'archived')
      .map((p) => setPreferenceStatus(p.id, 'archived')),
  )

  await db.auditLogs.add(
    createAuditLog('role', id, 'delete', before, { isHidden: true }),
  )
}

/**
 * 彻底删除角色（改进需求 1.0 · 需求 1）。
 *
 * 与 deleteRole 的区别：deleteRole 是软删除（隐藏，可恢复），
 * 本函数是用户点「删除」按钮后的一键删除，数据从库中移除，不可恢复。
 *
 * 关联的角色偏好、术语、交接单一并删除，避免留下孤儿数据。
 * 审计日志保留，作为操作留痕。
 */
export async function purgeRole(id: string): Promise<void> {
  const before = await db.roles.get(id)
  if (!before) return

  // 关联数据一并删除
  const [prefs, terms, handoffs] = await Promise.all([
    db.preferences.where('roleId').equals(id).toArray(),
    db.terminologies.where('roleId').equals(id).toArray(),
    db.handoffs.where('roleId').equals(id).toArray(),
  ])

  await Promise.all([
    ...prefs.map((p) => db.preferences.delete(p.id)),
    ...terms.map((t) => db.terminologies.delete(t.id)),
    ...handoffs.map((h) => db.handoffs.delete(h.id)),
  ])

  await db.roles.delete(id)

  await db.auditLogs.add(
    createAuditLog('role', id, 'delete', before, null),
  )
}

/** 恢复被隐藏的角色 */
export async function restoreRole(id: string): Promise<void> {
  await updateRole(id, { isHidden: false })
}

/** 复制一个角色（含其偏好与术语） */
export async function duplicateRole(
  id: string,
  /** 界面语言：决定副本名的后缀措辞 */
  locale: Locale = 'zh-CN',
): Promise<Role> {
  const source = await db.roles.get(id)
  if (!source) throw new Error(fixed('角色不存在'))

  const copy = await addRole({
    name: translate(locale, '{name} 副本', { name: source.name }).slice(0, 24),
    positioning: source.positioning,
    tone: source.tone,
    knowledgeScope: source.knowledgeScope,
    deliverableFormat: source.deliverableFormat,
  })

  const prefs = await db.preferences.where('roleId').equals(id).toArray()
  for (const pref of prefs) {
    const cloned = createPreference({
      content: pref.content,
      scope: 'role',
      roleId: copy.id,
      source: pref.source,
      evidenceQuote: pref.evidenceQuote,
      strength: pref.strength,
      status: pref.status,
    })
    await db.preferences.add(cloned)
  }

  const terms = await db.terminologies.where('roleId').equals(id).toArray()
  for (const term of terms) {
    await db.terminologies.add({
      ...term,
      id: crypto.randomUUID(),
      roleId: copy.id,
      createdAt: Date.now(),
    })
  }

  return copy
}

// ---------------------------------------------------------------------------
// 偏好 CRUD
// ---------------------------------------------------------------------------

/** 列出某角色的偏好（含已归档） */
export async function listRolePreferences(roleId: string): Promise<Preference[]> {
  const rows = await db.preferences.where('roleId').equals(roleId).toArray()
  return rows.sort((a, b) => b.strength - a.strength)
}

/** 列出全局偏好 */
export async function listGlobalPreferences(): Promise<Preference[]> {
  const rows = await db.preferences.where('scope').equals('global').toArray()
  return rows.sort((a, b) => b.strength - a.strength)
}

/** 新建偏好 */
export async function addPreference(
  input: PreferenceInput,
): Promise<Preference> {
  const pref = createPreference(input)
  await db.preferences.add(pref)
  await db.auditLogs.add(
    createAuditLog('preference', pref.id, 'create', null, pref),
  )
  return pref
}

/**
 * 更新偏好内容。
 * 文档 12.3：用户手动改写偏好措辞 → 写入新版本，保留旧版（旧版可回溯）。
 */
export async function rewritePreference(
  id: string,
  content: string,
): Promise<Preference> {
  const old = await db.preferences.get(id)
  if (!old) throw new Error(fixed('偏好不存在'))

  const next = createPreference({
    content,
    scope: old.scope,
    roleId: old.roleId,
    source: old.source,
    evidenceQuote: old.evidenceQuote,
    strength: old.strength,
    status: old.status,
    versionOf: old.id, // 指向旧版本
  })
  // 命中次数延续
  next.hitCount = old.hitCount

  // 旧版归档
  await db.preferences.update(old.id, {
    status: 'archived',
    updatedAt: Date.now(),
  })

  await db.preferences.add(next)
  await db.auditLogs.add(
    createAuditLog('preference', next.id, 'update', old, next),
  )

  return next
}

/** 调整偏好强度（限制在 0–1） */
export async function setPreferenceStrength(
  id: string,
  strength: number,
): Promise<void> {
  const before = await db.preferences.get(id)
  if (!before) return

  const clamped = Math.min(Math.max(strength, 0), 1)
  await db.preferences.update(id, {
    strength: clamped,
    updatedAt: Date.now(),
  })

  await db.auditLogs.add(
    createAuditLog(
      'preference',
      id,
      'update',
      { strength: before.strength },
      { strength: clamped },
    ),
  )
}

/** 偏好状态流转 */
export async function setPreferenceStatus(
  id: string,
  status: PreferenceStatus,
): Promise<void> {
  const before = await db.preferences.get(id)
  if (!before) return

  await db.preferences.update(id, { status, updatedAt: Date.now() })
  await db.auditLogs.add(
    createAuditLog(
      'preference',
      id,
      status === 'archived' ? 'archive' : 'update',
      { status: before.status },
      { status },
    ),
  )
}

/** 软删除偏好（归档） */
export async function deletePreference(id: string): Promise<void> {
  await setPreferenceStatus(id, 'archived')
}

/**
 * 记录一次命中。
 * 文档 12.3：增强结果被直接采用（未编辑即复制）→ strength += 0.05，hit_count += 1
 */
export async function recordHit(id: string): Promise<void> {
  const pref = await db.preferences.get(id)
  if (!pref) return

  await db.preferences.update(id, {
    strength: Math.min(pref.strength + 0.05, 1),
    hitCount: pref.hitCount + 1,
    updatedAt: Date.now(),
  })
}

/**
 * 记录一次否决。
 * 文档 12.3：用户在结果中删除某条偏好 → strength -= 0.15；
 * 连续 3 次否决 → 降为 dormant。
 */
export async function recordRejection(id: string): Promise<void> {
  const pref = await db.preferences.get(id)
  if (!pref) return

  const nextStrength = Math.max(pref.strength - 0.15, 0)
  // 用 hitCount 的负向计数近似「连续否决」：这里用 strength 直接判定
  const shouldSleep = nextStrength < 0.3

  await db.preferences.update(id, {
    strength: nextStrength,
    status: shouldSleep ? 'dormant' : pref.status,
    updatedAt: Date.now(),
  })

  await db.auditLogs.add(
    createAuditLog(
      'preference',
      id,
      'update',
      { strength: pref.strength },
      { strength: nextStrength, status: shouldSleep ? 'dormant' : pref.status },
    ),
  )
}

// ---------------------------------------------------------------------------
// BR-02 作用域解析
// ---------------------------------------------------------------------------

/** 归一化偏好内容，用于判断「同名偏好」：小写、去标点、去空白 */
export function normalizeKey(content: string): string {
  return content
    .toLowerCase()
    .replace(/[\p{P}\p{S}]/gu, '')
    .replace(/\s+/g, '')
}

/** 一条生效偏好，附带它覆盖了谁 */
export interface EffectivePreference {
  preference: Preference
  /** 若覆盖了同名全局偏好，这里是被覆盖的那条 id */
  overridesId: string | null
  /** 面向用户的覆盖说明 */
  overrideNote: string | null
}

/** 作用域解析结果 */
export interface ScopeResolution {
  effective: EffectivePreference[]
  /** 被角色偏好覆盖掉的全局偏好（用于界面说明） */
  overriddenGlobals: Preference[]
}

/**
 * BR-02 作用域解析。
 *
 * 规则：
 * 1. 取全局 active 偏好 + 该角色 active 偏好
 * 2. 按 normalizedKey 归一化后建索引
 * 3. 同名时角色偏好覆盖全局偏好，并标注
 *
 * 注意：BR-02.3「用户当次表达优先」由调用方在装配阶段处理，
 * 因为它需要读用户输入文本，属于检索装配域（MOD-04）的职责。
 */
export async function resolveScope(
  roleId: string | null,
  /** 界面语言：决定「覆盖说明」等面向用户的文案 */
  locale: Locale = 'zh-CN',
): Promise<ScopeResolution> {
  const globals = await db.preferences
    .where('[scope+status]')
    .equals(['global', 'active'])
    .toArray()

  if (!roleId) {
    return {
      effective: globals.map((p) => ({
        preference: p,
        overridesId: null,
        overrideNote: null,
      })),
      overriddenGlobals: [],
    }
  }

  const rolePrefs = await db.preferences
    .where('[roleId+status]')
    .equals([roleId, 'active'])
    .toArray()

  const roleByKey = new Map<string, Preference>()
  for (const pref of rolePrefs) {
    roleByKey.set(normalizeKey(pref.content), pref)
  }

  const effective: EffectivePreference[] = []
  const overriddenGlobals: Preference[] = []
  const usedRoleKeys = new Set<string>()

  // 遍历全局偏好：被角色同名偏好覆盖的，标记并跳过
  for (const global of globals) {
    const key = normalizeKey(global.content)
    const roleVersion = roleByKey.get(key)

    if (roleVersion) {
      usedRoleKeys.add(key)
      overriddenGlobals.push(global)
      effective.push({
        preference: roleVersion,
        overridesId: global.id,
        overrideNote: translate(locale, fixed('已覆盖同名全局偏好')),
      })
    } else {
      effective.push({
        preference: global,
        overridesId: null,
        overrideNote: null,
      })
    }
  }

  // 未与全局冲突的角色偏好，直接加入
  for (const pref of rolePrefs) {
    const key = normalizeKey(pref.content)
    if (!usedRoleKeys.has(key)) {
      effective.push({
        preference: pref,
        overridesId: null,
        overrideNote: null,
      })
    }
  }

  return { effective, overriddenGlobals }
}

/** 取某个作用域下的偏好，供偏好管理页使用 */
export async function listPreferencesByScope(
  scope: PreferenceScope,
  roleId?: string | null,
): Promise<Preference[]> {
  if (scope === 'global') return listGlobalPreferences()
  if (!roleId) return []
  return listRolePreferences(roleId)
}
