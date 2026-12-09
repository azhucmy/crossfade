/**
 * 叠影 Crossfade · 数据库迁移框架
 *
 * 依据：《叠影-开发交接文档-v3.0》T-01「提供 schema 版本号与迁移函数骨架」
 *
 * ── 什么时候需要写迁移 ──────────────────────────────────────────────
 * Dexie 的规则是：已经发出去的版本，其 stores() 定义不可再改。
 * 要改表结构，必须新增一个 version，并在 upgrade() 里写「如何把老数据搬到新结构」。
 *
 * ── 怎么加一个新版本（照抄这三步）──────────────────────────────────
 * 第 1 步  在 schema.ts 把 DB_VERSION 改成 2
 * 第 2 步  在本文件 MIGRATIONS 里加一条 { version: 2, description, migrate }
 * 第 3 步  在 schema.ts 的 version() 链末尾追加：
 *            this.version(2).stores({ 改动的那张表: '新的索引定义' })
 *              .upgrade(tx => runMigration(tx, 2))
 *
 * ── 迁移函数里能做什么 ──────────────────────────────────────────────
 * tx 是一个事务对象，用 tx.table('表名') 拿到表，然后：
 *   .toArray()          取出全部记录
 *   .modify(fn)         逐条原地修改
 *   .update(id, patch)  更新指定记录的字段
 *   .bulkPut(records)   批量写入
 * 注意：迁移里不要做网络请求、不要弹窗，只做纯数据搬运。
 */

import type { Transaction } from 'dexie'
import { db } from './schema'
import { fixed } from '../shared/i18n'

/** 单条迁移定义 */
export interface Migration {
  /** 目标版本号 */
  version: number
  /** 这个版本改了什么（给人看的说明） */
  description: string
  /** 数据搬运逻辑 */
  migrate: (tx: Transaction) => Promise<void> | void
}

/**
 * 迁移清单。
 *
 * v1 是初始版本，没有历史数据要搬，所以列表从 v2 开始。
 * 目前是空的 —— 这是骨架，等真正需要改表结构时再往里加。
 */
export const MIGRATIONS: Migration[] = []

/**
 * 执行指定版本的迁移。
 * schema.ts 里的 .upgrade() 会调用它。
 */
export async function runMigration(
  tx: Transaction,
  version: number,
): Promise<void> {
  const found = MIGRATIONS.find((m) => m.version === version)

  if (!found) {
    // 没有登记迁移函数，说明这个版本只是改了索引、不需要搬数据。
    // 这是正常情况，不是错误。
    return
  }

  await found.migrate(tx)
}

/**
 * 打开数据库（带错误归一化）。
 *
 * 文档 ERR-014：本地存储写入失败 → 阻断并提示导出备份。
 * 浏览器处于隐私模式、或磁盘空间不足时，IndexedDB 可能完全不可用。
 *
 * @returns { ok: true } 成功；{ ok: false, reason } 失败原因
 */
export async function openDatabase(): Promise<
  { ok: true } | { ok: false; reason: string }
> {
  try {
    // 加超时保护：某些环境（如无头浏览器、隐私模式）下 open() 会挂起既不成功也不失败，
    // 没有超时的话启动流程会永久卡住。
    await Promise.race([
      db.open(),
      new Promise<never>((_, reject) => {
        setTimeout(
          () => reject(new Error(fixed('打开本地数据库超时（8 秒）'))),
          8000,
        )
      }),
    ])
    return { ok: true }
  } catch (error) {
    const reason =
      error instanceof Error ? error.message : fixed('未知错误')
    return { ok: false, reason }
  }
}

/** 当前数据库版本号（供界面与诊断使用） */
export const CURRENT_DB_VERSION = db.verno
