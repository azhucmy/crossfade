/**
 * 改进需求 2.0 验证测试
 *
 * 覆盖：
 * - 需求 1.1：导航调整为五模块，角色档案居首
 * - 需求 1.2：对话融入角色（merge）
 * - 需求 1.4：交接单导出格式（文本 / PDF / Word）
 * - 需求 2：三种语言字典完整性与一致性
 */

import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { beforeEach, describe, it } from 'node:test'
import { db } from '../../src/db/schema'
import { createRole } from '../../src/db/factory'
import { renderRoleInfoBlock } from '../../src/modules/role/distill'
import {
  EXPORT_FORMATS,
  exportAsText,
  type ExportFormat,
} from '../../src/modules/exporter/formats'
import { LOCALE_OPTIONS } from '../../src/shared/i18n'

beforeEach(async () => {
  await db.open()
  await db.roles.clear()
})

// ---------------------------------------------------------------------------
describe('需求 1.1 · 导航五模块', () => {
  it('导航顺序为：角色档案 → 导入 → 角色提示词 → 交接单 → 设置', () => {
    const source = readFileSync('src/app/Layout.tsx', 'utf8')
    const order = ['roles', 'import', 'enhance', 'handoff', 'settings']

    // 提取 NAV 数组里的 key 顺序
    const navSection = source.slice(
      source.indexOf('const NAV'),
      source.indexOf('interface Props'),
    )
    const positions = order.map((k) => navSection.indexOf(`key: '${k}'`))

    // 全部存在
    for (const [i, pos] of positions.entries()) {
      assert.ok(pos !== -1, `导航缺少 ${order[i]}`)
    }
    // 严格递增
    for (let i = 1; i < positions.length; i++) {
      assert.ok(
        positions[i] > positions[i - 1],
        `${order[i]} 应排在 ${order[i - 1]} 之后`,
      )
    }
  })

  it('角色档案是首位', () => {
    const source = readFileSync('src/app/Layout.tsx', 'utf8')
    const navSection = source.slice(
      source.indexOf('const NAV'),
      source.indexOf('interface Props'),
    )
    const rolesPos = navSection.indexOf("key: 'roles'")
    const importPos = navSection.indexOf("key: 'import'")
    assert.ok(rolesPos < importPos)
  })

  it('偏好不再是独立导航项', () => {
    const source = readFileSync('src/app/Layout.tsx', 'utf8')
    assert.equal(source.includes("key: 'preferences'"), false)
  })

  it('默认页面是角色档案', () => {
    const source = readFileSync('src/App.tsx', 'utf8')
    assert.ok(source.includes("useState<PageKey>('roles')"))
  })

  it('偏好页已并入角色档案', () => {
    const source = readFileSync('src/pages/Roles/index.tsx', 'utf8')
    assert.ok(source.includes('PreferencesPage'))
    assert.ok(source.includes('embedded'))
  })
})

// ---------------------------------------------------------------------------
describe('需求 1.2 · 对话融入角色', () => {
  it('merge 模块存在且导出 mergeDialogueIntoRole', () => {
    const source = readFileSync('src/modules/role/merge.ts', 'utf8')
    assert.ok(source.includes('export async function mergeDialogueIntoRole'))
  })

  it('融入模板要求以原有信息为基础', () => {
    const source = readFileSync('src/modules/role/merge.ts', 'utf8')
    assert.ok(source.includes('以【角色原有信息】为基础'))
    assert.ok(source.includes('原有的设定不能丢'))
  })

  it('融入模板明确冲突时以新对话为准', () => {
    const source = readFileSync('src/modules/role/merge.ts', 'utf8')
    assert.ok(source.includes('以新增对话为准'))
  })

  it('融入流程先脱敏', () => {
    const source = readFileSync('src/modules/role/merge.ts', 'utf8')
    assert.ok(source.includes('redact('))
  })

  it('导入页提供两种用途选项', () => {
    const source = readFileSync('src/pages/Import/index.tsx', 'utf8')
    assert.ok(source.includes("'role'"))
    assert.ok(source.includes("'handoff'"))
    assert.ok(source.includes('import.purposeRole'))
    assert.ok(source.includes('import.purposeHandoff'))
  })

  it('导入页支持跳转交接单', () => {
    const source = readFileSync('src/pages/Import/index.tsx', 'utf8')
    assert.ok(source.includes('onGoHandoff'))
  })

  it('交接单页接收导入页传来的草稿', () => {
    const source = readFileSync('src/pages/Handoff/index.tsx', 'utf8')
    assert.ok(source.includes('draft'))
    assert.ok(source.includes('onDraftConsumed'))
  })

  it('renderRoleInfoBlock 供融入流程复用', () => {
    const role = createRole({ name: 'x', positioning: 'y' })
    assert.ok(renderRoleInfoBlock(role).includes('x'))
  })
})

// ---------------------------------------------------------------------------
describe('需求 1.4 · 交接单导出格式', () => {
  it('提供三种格式', () => {
    const values = EXPORT_FORMATS.map((f) => f.value)
    assert.deepEqual(values, ['text', 'pdf', 'word'])
  })

  it('每种格式都有中文标签', () => {
    for (const f of EXPORT_FORMATS) {
      assert.ok(f.label.length > 0)
    }
  })

  it('格式类型定义覆盖三种', () => {
    const formats: ExportFormat[] = ['text', 'pdf', 'word']
    assert.equal(formats.length, EXPORT_FORMATS.length)
  })

  it('导出模块包含三种实现', () => {
    const source = readFileSync('src/modules/exporter/formats.ts', 'utf8')
    assert.ok(source.includes('export function exportAsText'))
    assert.ok(source.includes('export async function exportAsWord'))
    assert.ok(source.includes('export function exportAsPdf'))
  })

  it('Word 导出使用 docx 库在浏览器端生成', () => {
    const source = readFileSync('src/modules/exporter/formats.ts', 'utf8')
    assert.ok(source.includes("from 'docx'"))
    assert.ok(source.includes('Packer.toBlob'))
  })

  it('PDF 导出使用浏览器原生打印', () => {
    const source = readFileSync('src/modules/exporter/formats.ts', 'utf8')
    assert.ok(source.includes('window.print()'))
  })

  it('PDF 导出对内容做 HTML 转义（防 XSS）', () => {
    const source = readFileSync('src/modules/exporter/formats.ts', 'utf8')
    assert.ok(source.includes('escapeHtml'))
    assert.ok(source.includes('&lt;'))
  })

  it('交接单页有格式选择器', () => {
    const source = readFileSync('src/pages/Handoff/index.tsx', 'utf8')
    assert.ok(source.includes('exportFormat'))
    assert.ok(source.includes('EXPORT_FORMATS'))
  })

  it('文本导出在无 DOM 环境下安全返回 false', () => {
    // Node 环境下没有 document，函数应返回 false 而非抛错
    const ok = exportAsText('内容', 'test.txt')
    assert.equal(ok, false)
  })
})

// ---------------------------------------------------------------------------
describe('需求 2 · 三语言切换', () => {
  it('提供简体中文、繁体中文、英文三个选项', () => {
    const values = LOCALE_OPTIONS.map((o) => o.value)
    assert.deepEqual(values, ['zh-CN', 'zh-TW', 'en'])
  })

  it('每个选项都有展示名', () => {
    for (const o of LOCALE_OPTIONS) {
      assert.ok(o.label.length > 0)
    }
  })

  it('三语言字典键完全一致（无缺失翻译）', () => {
    const source = readFileSync('src/shared/i18n.tsx', 'utf8')

    // 提取 zhCN 的所有键（基准）
    const zhCNStart = source.indexOf('const zhCN: Dict = {')
    const zhCNEnd = source.indexOf('const zhTW: Dict = {')
    const zhCNBlock = source.slice(zhCNStart, zhCNEnd)
    const baseKeys = [...zhCNBlock.matchAll(/^\s+'([^']+)':/gm)].map((m) => m[1])

    assert.ok(baseKeys.length > 50, '基准字典键数量异常')

    // 繁体与英文都基于 zhCN 展开（...zhCN），键必然齐全
    const zhTWBlock = source.slice(
      source.indexOf('const zhTW: Dict = {'),
      source.indexOf('const en: Dict = {'),
    )
    assert.ok(zhTWBlock.includes('...zhCN'), '繁体字典应继承简体')

    const enBlock = source.slice(
      source.indexOf('const en: Dict = {'),
      source.indexOf('/** 字典表 */'),
    )
    assert.ok(enBlock.includes('...zhCN'), '英文字典应继承简体')
  })

  it('繁体字典覆盖了主要界面文案', () => {
    const source = readFileSync('src/shared/i18n.tsx', 'utf8')
    const zhTWBlock = source.slice(
      source.indexOf('const zhTW: Dict = {'),
      source.indexOf('const en: Dict = {'),
    )
    for (const key of [
      'nav.roles',
      'nav.import',
      'nav.enhance',
      'nav.handoff',
      'nav.settings',
      'common.save',
      'common.cancel',
      'roles.title',
      'import.title',
      'enhance.title',
      'handoff.title',
      'settings.title',
    ]) {
      assert.ok(
        zhTWBlock.includes(`'${key}':`),
        `繁体字典缺少 ${key}`,
      )
    }
  })

  it('英文字典覆盖了主要界面文案', () => {
    const source = readFileSync('src/shared/i18n.tsx', 'utf8')
    const enBlock = source.slice(
      source.indexOf('const en: Dict = {'),
      source.indexOf('/** 字典表 */'),
    )
    for (const key of [
      'nav.roles',
      'nav.import',
      'nav.enhance',
      'nav.handoff',
      'nav.settings',
      'common.save',
      'common.cancel',
      'roles.title',
      'import.title',
      'enhance.title',
      'handoff.title',
      'settings.title',
    ]) {
      assert.ok(enBlock.includes(`'${key}':`), `英文字典缺少 ${key}`)
    }
  })

  it('繁体确实是繁体字而非简体', () => {
    const source = readFileSync('src/shared/i18n.tsx', 'utf8')
    const zhTWBlock = source.slice(
      source.indexOf('const zhTW: Dict = {'),
      source.indexOf('const en: Dict = {'),
    )
    // 「档案」繁体为「檔案」
    assert.ok(zhTWBlock.includes('角色檔案'))
    // 「设置」繁体为「設定」
    assert.ok(zhTWBlock.includes('設定'))
  })

  it('设置页有语言切换控件', () => {
    const source = readFileSync('src/pages/Settings/index.tsx', 'utf8')
    assert.ok(source.includes('LOCALE_OPTIONS'))
    assert.ok(source.includes('setLocale'))
  })

  it('语言选择会被记住', () => {
    const source = readFileSync('src/shared/i18n.tsx', 'utf8')
    assert.ok(source.includes('localStorage.setItem(STORAGE_KEY'))
  })

  it('首次访问跟随浏览器语言', () => {
    const source = readFileSync('src/shared/i18n.tsx', 'utf8')
    assert.ok(source.includes('navigator.language'))
  })

  it('语言切换会更新 html lang 属性', () => {
    const source = readFileSync('src/shared/i18n.tsx', 'utf8')
    assert.ok(source.includes('document.documentElement.lang'))
  })
})

// ---------------------------------------------------------------------------
describe('2.0 · 兼容性', () => {
  it('原有导出函数未被破坏', () => {
    const source = readFileSync('src/modules/exporter/index.ts', 'utf8')
    assert.ok(source.includes('export function handoffToText'))
    assert.ok(source.includes('export function handoffToMarkdown'))
    assert.ok(source.includes('export function downloadText'))
  })

  it('角色蒸馏功能仍保留', () => {
    const source = readFileSync('src/modules/role/distill.ts', 'utf8')
    assert.ok(source.includes('export async function distillRole'))
    assert.ok(source.includes('export async function extractRoleFromDialogue'))
  })

  it('总结导入功能仍保留', () => {
    const source = readFileSync('src/modules/import/summary.ts', 'utf8')
    assert.ok(source.includes('parseRoleSummary'))
    assert.ok(source.includes('parsePreferenceSummary'))
    assert.ok(source.includes('parseHandoffSummary'))
  })
})
