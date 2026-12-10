/**
 * 改进需求 4.0 守护测试
 *
 * 需求 1：左侧菜单栏固定不动，右侧内容独立滚动
 * 需求 2：提供左侧菜单栏的收起 / 展开按钮
 *
 * 这些行为横跨「布局类名 / CSS 层级 / 状态持久化 / i18n」四处，
 * 单靠肉眼容易回归，所以这里固化成断言。
 */

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { DICTIONARY, translate } from '../../src/shared/i18n'
import {
  readSidebarCollapsed,
  writeSidebarCollapsed,
} from '../../src/shared/sidebar'

const STORAGE_KEY = 'crossfade.sidebar.collapsed'

const layout = readFileSync('src/app/Layout.tsx', 'utf8')
const css = readFileSync('src/index.css', 'utf8')
const sidebar = readFileSync('src/shared/sidebar.ts', 'utf8')

/** 简易 localStorage 替身（Node 环境下没有真实的 localStorage） */
function stubLocalStorage(initial: Record<string, string> = {}) {
  const store = new Map(Object.entries(initial))
  const stub = {
    getItem: (k: string) => (store.has(k) ? (store.get(k) as string) : null),
    setItem: (k: string, v: string) => {
      store.set(k, v)
    },
    removeItem: (k: string) => {
      store.delete(k)
    },
    clear: () => store.clear(),
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    get length() {
      return store.size
    },
  }
  ;(globalThis as unknown as { localStorage: typeof stub }).localStorage = stub
  return stub
}

// ---------------------------------------------------------------------------
describe('4.0 · 需求 1 · 左侧菜单栏固定不动', () => {
  it('应用外壳在桌面端占满视口并锁定溢出', () => {
    const shell = layout.match(/className="app-shell[^"]*"/)?.[0] ?? ''
    assert.ok(shell, '应能找到 app-shell 外壳')
    assert.ok(shell.includes('lg:h-screen'), '外壳应占满视口高度')
    assert.ok(shell.includes('lg:min-h-0'), '外壳需覆盖 min-h-screen，否则会被内容撑高')
    assert.ok(shell.includes('lg:overflow-hidden'), '外壳应锁定溢出，页面本身不再滚动')
  })

  it('侧栏自身不参与页面滚动', () => {
    const aside = layout.slice(layout.indexOf('<aside'), layout.indexOf('</aside>'))
    assert.ok(aside.includes('lg:h-full'), '侧栏应与外壳等高')
    assert.ok(aside.includes('lg:min-h-0'), '侧栏需 min-h-0，否则内容会把它撑高')
    assert.ok(aside.includes('lg:overflow-hidden'), '侧栏不应整体滚动')
    assert.ok(aside.includes('renderNav(sidebarCollapsed)'), '侧栏应使用收起态导航')
  })

  it('导航条目区在侧栏内部滚动', () => {
    assert.ok(
      layout.includes('min-h-0 flex-1 space-y-1 overflow-y-auto'),
      '导航列表应在侧栏内部滚动',
    )
  })

  it('右侧内容区成为唯一滚动容器', () => {
    assert.ok(
      layout.includes('lg:overflow-y-auto'),
      '内容列应独立滚动',
    )
    assert.ok(
      layout.includes('flex min-w-0 flex-1 flex-col overflow-x-hidden lg:h-full lg:min-h-0 lg:overflow-y-auto'),
      '内容列应同时具备 min-h-0（flex 子项自动最小尺寸会破坏滚动）',
    )
  })

  it('背景图开启时不会破坏移动端抽屉的浮层定位', () => {
    assert.ok(
      css.includes("html[data-has-background='true'] .app-shell > *:not(.app-drawer)"),
      '背景图层级规则必须排除抽屉，否则抽屉会被强制 position:relative',
    )
    assert.ok(layout.includes('app-drawer fixed inset-0 z-50'), '抽屉需要 app-drawer 标记')
  })
})

// ---------------------------------------------------------------------------
describe('4.0 · 需求 2 · 左侧菜单栏收起按钮', () => {
  it('侧栏头部有收起 / 展开按钮', () => {
    assert.ok(layout.includes('useSidebarCollapsed'), '应接入收起状态 hook')
    assert.ok(layout.includes('toggleSidebar'), '应有切换函数')
    assert.ok(layout.includes('aria-expanded'), '按钮应暴露展开状态')
    assert.ok(layout.includes('aria-controls="app-sidebar"'), '按钮应关联被控制的侧栏')
    assert.ok(layout.includes('id="app-sidebar"'), '侧栏应有稳定 id')
  })

  it('收起后收敛为图标窄条，导航入口仍可达', () => {
    assert.ok(layout.includes("sidebarCollapsed ? 'lg:w-[68px]' : 'lg:w-64'"), '宽度应可切换')
    assert.ok(
      layout.includes("{!collapsed && ("),
      '收起时应隐藏文字描述，只留图标',
    )
    assert.ok(
      layout.includes('aria-label={t(item.label)}'),
      '收起后图标按钮必须有可读名称',
    )
  })

  it('移动端抽屉恒为展开态，不受侧栏收起影响', () => {
    assert.ok(layout.includes('renderNav(false)'), '抽屉应使用展开态导航')
    assert.ok(layout.includes('renderNav(sidebarCollapsed)'), '桌面端应跟随收起状态')
  })

  it('收起状态被持久化', () => {
    assert.ok(
      sidebar.includes(`'${STORAGE_KEY}'`),
      '应使用固定的存储键',
    )

    const store = stubLocalStorage()
    writeSidebarCollapsed(true)
    assert.equal(store.getItem(STORAGE_KEY), '1')
    assert.equal(readSidebarCollapsed(), true)

    writeSidebarCollapsed(false)
    assert.equal(store.getItem(STORAGE_KEY), '0')
    assert.equal(readSidebarCollapsed(), false)
  })

  it('默认展开，且能读取既有偏好', () => {
    stubLocalStorage({})
    assert.equal(readSidebarCollapsed(), false)

    stubLocalStorage({ [STORAGE_KEY]: '1' })
    assert.equal(readSidebarCollapsed(), true)
  })
})

// ---------------------------------------------------------------------------
describe('4.0 · i18n 完整性', () => {
  it('新增文案在三种语言下都有译文', () => {
    for (const key of ['收起侧边栏', '展开侧边栏']) {
      assert.ok(DICTIONARY[key], `词典缺少：${key}`)
      assert.ok(DICTIONARY[key]['zh-TW'], `繁体译文缺失：${key}`)
      assert.ok(DICTIONARY[key].en, `英文译文缺失：${key}`)
    }
  })

  it('切换语言后按钮文案跟着变', () => {
    assert.equal(translate('zh-CN', '收起侧边栏'), '收起侧边栏')
    assert.equal(translate('zh-TW', '收起侧边栏'), '收起側邊欄')
    assert.equal(translate('en', '收起侧边栏'), 'Collapse sidebar')
    assert.equal(translate('en', '展开侧边栏'), 'Expand sidebar')
  })
})
