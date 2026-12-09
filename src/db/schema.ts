/**
 * 叠影 Crossfade · Dexie 数据库 schema
 *
 * 依据：《叠影-开发交接文档-v3.0》
 * - 9.1 实体关系、9.2 字段定义（字段级）
 * - T-01 任务卡：建立 8 张表并写明索引
 *
 * 架构硬约束（文档 6.1）：本期不引入任何后端服务，所有数据落在浏览器本地。
 */

import Dexie, { type Table } from 'dexie'
import type {
  AuditLog,
  Candidate,
  Generation,
  Handoff,
  PiiMap,
  Preference,
  Role,
  Terminology,
} from '../shared/types'

/** 当前数据库名 */
export const DB_NAME = 'crossfade'

/**
 * 当前 schema 版本号。
 *
 * 每次修改表结构（新增表 / 新增索引）时：
 * 1. 把这个数字 +1
 * 2. 在 migrations.ts 里新增一个对应的迁移函数
 * 3. 在本文件的 version() 链末尾追加新的 version().upgrade()
 */
export const DB_VERSION = 1

export class CrossfadeDB extends Dexie {
  /** 角色档案 */
  roles!: Table<Role, string>
  /** 偏好条目 */
  preferences!: Table<Preference, string>
  /** 术语表 */
  terminologies!: Table<Terminology, string>
  /** 交接单 */
  handoffs!: Table<Handoff, string>
  /** 生成记录 */
  generations!: Table<Generation, string>
  /** 候选偏好（待审队列） */
  candidates!: Table<Candidate, string>
  /** 脱敏映射表 */
  piiMap!: Table<PiiMap, string>
  /** 审计日志 */
  auditLogs!: Table<AuditLog, string>

  constructor() {
    super(DB_NAME)

    // ---------------------------------------------------------------------
    // v1：初始 8 张表
    // 索引写法说明：
    //   'id'              主键
    //   'roleId'          单字段索引
    //   '[roleId+status]' 复合索引（Dexie 用 + 连接）
    //   'preferenceIds'   数组字段，IndexedDB 支持多值索引
    // 不需要查询的字段不建索引（建了会拖慢写入、占用空间）。
    // ---------------------------------------------------------------------
    this.version(1).stores({
      // 角色：按名称查、按时间排序
      //   注意：isHidden 是布尔值，IndexedDB 无法索引布尔类型，故不建索引
      roles: 'id, name, createdAt, updatedAt',

      // 偏好（文档 9.2 明确要求的索引）：
      //   roleId / scope / status / [roleId+status] 复合索引
      //   查询「某角色的有效偏好」是最高频操作
      preferences:
        'id, roleId, scope, status, source, [roleId+status], [scope+status], createdAt, updatedAt',

      // 术语：按角色查
      terminologies: 'id, roleId, zh, createdAt',

      // 交接单：按角色查、按时间排序
      handoffs: 'id, roleId, generationId, createdAt',

      // 生成记录：按类型 + 角色查、按提示词版本查
      //   *preferenceIds：数组字段必须加 * 前缀才是「多值索引」，
      //   这样一个数组里的每个 id 都能被单独查到（用于反查某偏好被哪些生成注入过）
      //   注意：文档 9.2 的 generations 字段定义中没有 createdAt，故不建该索引
      generations: 'id, type, roleId, promptVersion, *preferenceIds',

      // 候选偏好：待审队列按状态 + 时间查
      candidates: 'id, status, suggestedRoleId, createdAt',

      // 脱敏映射：按占位符查、按哈希去重
      //   注意：originalHash 只存哈希，绝不存明文原值
      piiMap: 'id, placeholder, &originalHash, category, createdAt',

      // 审计日志：按目标查、按时间倒序
      auditLogs: 'id, targetType, targetId, action, createdAt',
    })

    // 后续版本在此追加，例如：
    // this.version(2).stores({ ... }).upgrade(tx => migrateToV2(tx))
  }
}

/** 全局唯一的数据库实例 */
export const db = new CrossfadeDB()
