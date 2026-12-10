/**
 * 改进需求 4.0 浏览器验收脚本
 *
 * 覆盖两条需求：
 * - 需求 1：左侧菜单栏固定不动，右侧内容区独立滚动
 * - 需求 2：左侧菜单栏提供收起 / 展开按钮（状态可记忆）
 *
 * 与已有 QA 脚本一样：CDP 驱动无头 Edge，只读不改产品代码。
 */

import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { CDP, APP, OUT, REPORTS, sleep, waitReady } from './qa-config.mjs'

/** 1×1 透明 PNG（用于直接写入 localStorage 模拟「已设置背景图」） */
const PNG_1PX =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='


async function connect(url) {
  const res = await fetch(`${CDP}/json/new?${encodeURIComponent(url)}`, { method: 'PUT' })
  const t = await res.json()
  const ws = new WebSocket(t.webSocketDebuggerUrl)
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j })
  let id = 0
  const pending = new Map()
  const events = new Map()
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data)
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id); pending.delete(m.id)
      m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result)
    } else if (m.method && events.has(m.method)) {
      for (const fn of events.get(m.method)) fn(m.params)
    }
  }
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const mid = ++id; pending.set(mid, { resolve, reject })
    ws.send(JSON.stringify({ id: mid, method, params }))
  })
  const once = (method) => new Promise((resolve) => {
    const l = events.get(method) ?? []
    const fn = (p) => { events.set(method, (events.get(method) ?? []).filter((f) => f !== fn)); resolve(p) }
    l.push(fn); events.set(method, l)
  })
  return { send, once, close: () => ws.close() }
}

const { send, once, close } = await connect('about:blank')
await send('Page.enable')
await send('Runtime.enable')
await send('DOM.enable')

async function setViewport(width, height) {
  await send('Emulation.setDeviceMetricsOverride', {
    width, height, deviceScaleFactor: 1, mobile: width < 768,
  })
}

async function evaluate(expr) {
  const r = await send('Runtime.evaluate', {
    expression: expr, returnByValue: true, awaitPromise: true,
  })
  if (r.exceptionDetails) {
    return { __error: r.exceptionDetails.exception?.description || 'eval error' }
  }
  return r.result?.value
}

async function goto(url = APP) {
  await send('Page.navigate', { url })
  await once('Page.loadEventFired')
  await sleep(1500); await waitReady(evaluate) }

async function shot(name) {
  const { data } = await send('Page.captureScreenshot', { format: 'png' })
  writeFileSync(`${OUT}/${name}.png`, Buffer.from(data, 'base64'))
}

/** 按 data-nav 点击导航 */
async function nav(key) {
  return evaluate(`(async()=>{
    const b=document.querySelector('aside button[data-nav="${key}"]');
    if(!b) return 0; b.click(); await new Promise(r=>setTimeout(r,700)); return 1})()`)
}

/** 切换界面语言 */
async function setLocale(locale) {
  await evaluate(`localStorage.setItem('crossfade.locale', ${JSON.stringify(locale)})`)
  await goto()
}

/** 读取侧栏几何信息 */
const SIDEBAR_INFO = `(()=>{
  const a=document.querySelector('#app-sidebar');
  if(!a) return null;
  const r=a.getBoundingClientRect();
  return { top:Math.round(r.top), left:Math.round(r.left), width:Math.round(r.width),
           height:Math.round(r.height), bottom:Math.round(r.bottom) };
})()`

/** 读取「滚动容器」信息 */
const SCROLL_INFO = `(()=>{
  const main=document.querySelector('main');
  const col=main? main.parentElement : null;
  return {
    pageScrollY: Math.round(window.scrollY),
    docScrollTop: Math.round(document.documentElement.scrollTop),
    bodyOverflow: getComputedStyle(document.body).overflowY,
    shellOverflow: (()=>{const s=document.querySelector('.app-shell');
      return s? getComputedStyle(s).overflowY : null})(),
    colOverflow: col? getComputedStyle(col).overflowY : null,
    colScrollable: col? (col.scrollHeight > col.clientHeight + 4) : false,
    colScrollHeight: col? col.scrollHeight : 0,
    colClientHeight: col? col.clientHeight : 0,
    colScrollTop: col? Math.round(col.scrollTop) : 0,
    viewportH: window.innerHeight,
  };
})()`

const results = []
function rec(id, desc, expect, actual, pass, extra = {}) {
  results.push({ id, desc, expect, actual, pass, ...extra })
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${id}  ${desc}\n        expect: ${expect}\n        actual: ${actual}`)
}

// ════════════════════════════════════════════════════════════════════════
// 准备：桌面视口 + 清空状态
// ════════════════════════════════════════════════════════════════════════
await setViewport(1440, 900)
await goto()
await evaluate(`localStorage.removeItem('crossfade.sidebar.collapsed')`)
await evaluate(`localStorage.removeItem('crossfade.background')`)
await evaluate(`new Promise(r=>{const q=indexedDB.deleteDatabase('crossfade'); q.onsuccess=r; q.onerror=r; q.onblocked=r})`)
await sleep(600)
await goto()

// ════════════════════════════════════════════════════════════════════════
// 需求 1 · 左侧菜单栏固定不动
// ════════════════════════════════════════════════════════════════════════

// ---- 1.1 初始状态：内容区是滚动容器，页面本身不滚动 ----
await nav('settings')
const scrollInfo0 = await evaluate(SCROLL_INFO)
rec(
  'V4-01',
  '桌面端右侧内容区是唯一滚动容器（页面本身不滚动）',
  '内容列 overflow-y=auto 且可滚动；body 与页面不滚动',
  JSON.stringify(scrollInfo0),
  scrollInfo0.colOverflow === 'auto' &&
    scrollInfo0.pageScrollY === 0 &&
    scrollInfo0.docScrollTop === 0 &&
    scrollInfo0.shellOverflow === 'hidden',
)

// ---- 1.2 滚动到内容底部，侧栏位置完全不变 ----
const before = await evaluate(SIDEBAR_INFO)
const scrolled = await evaluate(`(async()=>{
  const col=document.querySelector('main').parentElement;
  // 内容不够长时补一段临时占位，保证可滚动
  if(col.scrollHeight <= col.clientHeight+4){
    const sp=document.createElement('div'); sp.id='qa-spacer'; sp.style.height='2000px';
    document.querySelector('main').appendChild(sp);
  }
  col.scrollTop = col.scrollHeight;
  await new Promise(r=>setTimeout(r,600));
  const after=document.querySelector('#app-sidebar').getBoundingClientRect();
  return { colScrollTop: Math.round(col.scrollTop),
           colScrollHeight: col.scrollHeight, colClientHeight: col.clientHeight,
           pageScrollY: Math.round(window.scrollY),
           sideTop: Math.round(after.top), sideLeft: Math.round(after.left),
           sideWidth: Math.round(after.width), sideHeight: Math.round(after.height),
           sideVisible: after.top >= 0 && after.bottom <= window.innerHeight + 1 };
})()`)
rec(
  'V4-02',
  '右侧内容滚动到底后，左侧菜单栏位置与尺寸完全不变、仍在视口内',
  '侧栏 top/left/width/height 前后一致，且完整可见；页面本身未滚动',
  `滚动前=${JSON.stringify(before)}；滚动后 top=${scrolled.sideTop} left=${scrolled.sideLeft} w=${scrolled.sideWidth} h=${scrolled.sideHeight}；内容列 scrollTop=${scrolled.colScrollTop}/${scrolled.colScrollHeight - scrolled.colClientHeight}；pageScrollY=${scrolled.pageScrollY}`,
  before.top === scrolled.sideTop &&
    before.left === scrolled.sideLeft &&
    before.width === scrolled.sideWidth &&
    before.height === scrolled.sideHeight &&
    scrolled.sideVisible &&
    scrolled.pageScrollY === 0 &&
    scrolled.colScrollTop > 0,
)
await shot('v4-sidebar-fixed')

// ---- 1.3 切换到别的页面再回来，侧栏仍在原位 ----
await nav('roles')
const afterNav = await evaluate(SIDEBAR_INFO)
rec(
  'V4-03',
  '切换页面后左侧菜单栏依然固定在视口左侧、位置不变',
  '侧栏 top/left/width 与初始一致',
  `初始=${JSON.stringify(before)}；切页后=${JSON.stringify(afterNav)}`,
  afterNav.top === before.top && afterNav.left === before.left && afterNav.width === before.width,
)

// ════════════════════════════════════════════════════════════════════════
// 需求 2 · 左侧菜单栏收起按钮
// ════════════════════════════════════════════════════════════════════════

// ---- 2.1 存在收起按钮 ----
const btnInfo = await evaluate(`(()=>{
  const b=document.querySelector('#app-sidebar button[aria-controls="app-sidebar"]');
  if(!b) return null;
  return { label:b.getAttribute('aria-label'), title:b.getAttribute('title'),
           expanded:b.getAttribute('aria-expanded'),
           visible:b.offsetParent!==null,
           inAside: !!b.closest('#app-sidebar') };
})()`)
rec(
  'V4-04',
  '侧栏头部提供收起 / 展开按钮（含无障碍标签与状态）',
  '按钮存在、可见、位于侧栏内，aria-expanded=true',
  JSON.stringify(btnInfo),
  !!btnInfo && btnInfo.visible && btnInfo.inAside && btnInfo.expanded === 'true',
)

// ---- 2.2 点击后收窄为图标窄条 ----
const collapseRes = await evaluate(`(async()=>{
  const b=document.querySelector('#app-sidebar button[aria-controls="app-sidebar"]');
  b.click(); await new Promise(r=>setTimeout(r,700));
  const a=document.querySelector('#app-sidebar');
  const r=a.getBoundingClientRect();
  const navs=[...document.querySelectorAll('#app-sidebar button[data-nav]')];
  const texts=navs.map(x=>(x.innerText||'').trim());
  const labels=navs.map(x=>x.getAttribute('aria-label'));
  return { width:Math.round(r.width),
           expanded:b.getAttribute('aria-expanded'),
           label:b.getAttribute('aria-label'),
           navCount:navs.length,
           visibleTexts:texts.filter(t=>t.length>0).length,
           icons:navs.filter(x=>x.querySelector('svg')).length,
           labels:labels.slice(0,3),
           stored: localStorage.getItem('crossfade.sidebar.collapsed') };
})()`)
rec(
  'V4-05',
  '点击后侧栏收窄为图标窄条，导航入口与图标全部保留',
  '宽度≈68px、aria-expanded=false、5 个导航入口与图标仍在、状态已写入 localStorage',
  JSON.stringify(collapseRes),
  collapseRes.width <= 72 &&
    collapseRes.expanded === 'false' &&
    collapseRes.navCount === 5 &&
    collapseRes.icons === 5 &&
    collapseRes.visibleTexts === 0 &&
    collapseRes.stored === '1',
)
await shot('v4-sidebar-collapsed')

// ---- 2.3 收起态下导航仍可用 ----
await nav('import')
const navWorked = await evaluate(`(()=>{
  const body=document.body.innerText;
  return { hasImport: body.includes('导入') || body.includes('匯入') || body.includes('Import'),
           navVisible: !!document.querySelector('#app-sidebar button[data-nav="import"]'),
           sideWidth: Math.round(document.querySelector('#app-sidebar').getBoundingClientRect().width) };
})()`)
rec(
  'V4-06',
  '收起状态下导航仍然可用（点击图标可切换页面），且侧栏保持收起',
  '页面已切换到导入页、侧栏仍为窄条',
  JSON.stringify(navWorked),
  navWorked.hasImport && navWorked.navVisible && navWorked.sideWidth <= 72,
)

// ---- 2.4 刷新后仍保持收起 ----
await goto()
const persisted = await evaluate(`(()=>{
  const a=document.querySelector('#app-sidebar');
  const b=document.querySelector('#app-sidebar button[aria-controls="app-sidebar"]');
  return { width:Math.round(a.getBoundingClientRect().width),
           expanded:b? b.getAttribute('aria-expanded'):null,
           stored: localStorage.getItem('crossfade.sidebar.collapsed') };
})()`)
rec(
  'V4-07',
  '收起状态在刷新后被记住',
  '刷新后侧栏仍为窄条、aria-expanded=false',
  JSON.stringify(persisted),
  persisted.width <= 72 && persisted.expanded === 'false' && persisted.stored === '1',
)

// ---- 2.5 展开恢复 ----
const expandRes = await evaluate(`(async()=>{
  const b=document.querySelector('#app-sidebar button[aria-controls="app-sidebar"]');
  b.click(); await new Promise(r=>setTimeout(r,700));
  const a=document.querySelector('#app-sidebar');
  const navs=[...document.querySelectorAll('#app-sidebar button[data-nav]')];
  return { width:Math.round(a.getBoundingClientRect().width),
           expanded:b.getAttribute('aria-expanded'),
           visibleTexts:navs.map(x=>(x.innerText||'').trim()).filter(t=>t.length>0).length,
           stored: localStorage.getItem('crossfade.sidebar.collapsed') };
})()`)
rec(
  'V4-08',
  '再次点击可展开侧栏，文字与描述恢复显示',
  '宽度≈256px、aria-expanded=true、5 个导航项文字均恢复',
  JSON.stringify(expandRes),
  expandRes.width >= 250 && expandRes.expanded === 'true' &&
    expandRes.visibleTexts === 5 && expandRes.stored === '0',
)
await shot('v4-sidebar-expanded')

// ---- 2.6 英文界面 ----
await setLocale('en')
const enRes = await evaluate(`(()=>{
  const b=document.querySelector('#app-sidebar button[aria-controls="app-sidebar"]');
  const body=document.body.innerText;
  return { label:b.getAttribute('aria-label'), title:b.getAttribute('title'),
           hasCn: /[一-龥]/.test(body) };
})()`)
rec(
  'V4-09',
  '英文界面下收起按钮文案切换为英文',
  'aria-label / title 为 "Collapse sidebar"，页面无中文残留',
  JSON.stringify(enRes),
  enRes.label === 'Collapse sidebar' && enRes.title === 'Collapse sidebar' && !enRes.hasCn,
)
await shot('v4-sidebar-en')

// ---- 2.7 繁体界面 ----
await setLocale('zh-TW')
const twRes = await evaluate(`(()=>{
  const b=document.querySelector('#app-sidebar button[aria-controls="app-sidebar"]');
  const body=document.body.innerText;
  const cn=body.split('\\n').filter(l=>/[一-龥]/.test(l));
  return { label:b.getAttribute('aria-label'), cnCount:cn.length,
           sample:cn.slice(0,5) };
})()`)
rec(
  'V4-10',
  '繁体界面下收起按钮文案切换为繁体',
  'aria-label 为「收起側邊欄」，且无简体残留字样',
  JSON.stringify(twRes),
  twRes.label === '收起側邊欄' && !twRes.sample.some((l) => /侧边栏|设置|导入/.test(l)),
)
await setLocale('zh-CN')

// ════════════════════════════════════════════════════════════════════════
// 回归 · 背景图开启时侧栏仍固定，且移动端抽屉定位不被破坏
// ════════════════════════════════════════════════════════════════════════
await evaluate(`localStorage.setItem('crossfade.background', ${JSON.stringify(
  JSON.stringify({ dataUrl: PNG_1PX, overlay: 55, blur: 0, enabled: true }),
)})`)
await goto()
await nav('settings')
const bgRes = await evaluate(`(async()=>{
  const a=document.querySelector('#app-sidebar');
  const r=a.getBoundingClientRect();
  const col=document.querySelector('main').parentElement;
  col.scrollTop=col.scrollHeight;
  await new Promise(r=>setTimeout(r,500));
  const r2=a.getBoundingClientRect();
  return { hasFlag: document.documentElement.dataset.hasBackground,
           top:Math.round(r2.top), width:Math.round(r2.width),
           sameTop: Math.round(r.top)===Math.round(r2.top) };
})()`)
rec(
  'V4-11',
  '开启背景图后左侧菜单栏依然固定不随内容滚动',
  '背景标记生效，且滚动后侧栏 top 不变',
  JSON.stringify(bgRes),
  bgRes.hasFlag === 'true' && bgRes.sameTop === true,
)
await shot('v4-bg-sidebar')

// ---- 移动端窄屏：抽屉定位与展开态导航（保留背景图，验证层级修复）----
await setViewport(390, 844)
await goto()
const mobRes = await evaluate(`(async()=>{
  const aside=document.querySelector('#app-sidebar');
  const sideDisplay=aside? getComputedStyle(aside).display : null;
  const burger=[...document.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')==='打开菜单');
  if(burger) burger.click();
  await new Promise(r=>setTimeout(r,600));
  const drawer=document.querySelector('.app-drawer');
  const drawerAside=drawer? drawer.querySelector('aside') : null;
  const navs=drawerAside? [...drawerAside.querySelectorAll('button[data-nav]')] : [];
  const drawerPos=drawer? getComputedStyle(drawer).position : null;
  const texts=navs.map(n=>(n.innerText||'').trim()).filter(t=>t.length>0);
  return { sideDisplay, hasBurger:!!burger, drawerExists:!!drawer, drawerPos,
           navCount:navs.length, visibleTexts:texts.length };
})()`)
rec(
  'V4-12',
  '窄屏下侧栏隐藏、汉堡菜单可打开抽屉，抽屉保持展开态导航且定位为 fixed',
  '侧栏 display=none、抽屉 position=fixed、5 个导航项文字可见',
  JSON.stringify(mobRes),
  mobRes.sideDisplay === 'none' && mobRes.hasBurger && mobRes.drawerExists &&
    mobRes.drawerPos === 'fixed' && mobRes.navCount === 5 && mobRes.visibleTexts === 5,
)
await shot('v4-mobile-drawer')

await evaluate(`localStorage.removeItem('crossfade.background')`)
await setViewport(1440, 900)
await goto()
close()

// ---------------------------------------------------------------------------
const pass = results.filter((r) => r.pass).length
const out = { total: results.length, pass, fail: results.length - pass, results }
writeFileSync(join(REPORTS, 'qa-v4.json'), JSON.stringify(out, null, 2))
console.log(`\n=== 需求 4.0 验收：${pass}/${results.length} 通过 ===`)
process.exit(results.length - pass === 0 ? 0 : 1)
