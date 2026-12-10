/**
 * Crossfade 本地验收巡检脚本（只读，不修改产品代码）
 *
 * 用 CDP 驱动无头 Edge，遍历五页面 × 三语言，
 * 提取 DOM 文本、截图，并测量语言切换的重渲染耗时与布局抖动。
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { CDP, APP, OUT, REPORTS, sleep, waitReady } from './qa-config.mjs'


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
await send('Log.enable')
await send('Emulation.setDeviceMetricsOverride', {
  width: 1440, height: 900, deviceScaleFactor: 1, mobile: false,
})

/** 执行表达式并取回值 */
async function evaluate(expr) {
  const r = await send('Runtime.evaluate', {
    expression: expr, returnByValue: true, awaitPromise: true,
  })
  if (r.exceptionDetails) {
    return { __error: r.exceptionDetails.exception?.description || 'eval error' }
  }
  return r.result?.value
}

async function goto(url) {
  await send('Page.navigate', { url })
  await once('Page.loadEventFired')
  await sleep(1600); await waitReady(evaluate) }

/** 导航到指定页（按侧边栏按钮索引） */
async function navTo(index) {
  const ok = await evaluate(`(() => {
    const btns = [...document.querySelectorAll('aside button[data-nav]')]
    const b = btns[${index}]
    if (!b) return false
    b.click()
    return true
  })()`)
  await sleep(700)
  return ok
}

/** 切换界面语言：直接写 localStorage 后重载 */
async function setLocale(locale) {
  await evaluate(`localStorage.setItem('crossfade.locale', ${JSON.stringify(locale)})`)
}

const PAGES = ['角色提示词', '导入', '角色档案', '偏好与待审', '设置']
const LOCALES = ['zh-CN', 'zh-TW', 'en']

/** 简体特有字集合（用于繁体残留检测） */
const SIMPLIFIED_ONLY = new Set(
  ('这为义个开发选语汇总进创删认确数据显隐压缩详简适检验试错误败责传输边达运过还远连递迁阵陈险预领额风飞饭马鱼鸟齐龙学电难题类颜页车轮转红级线组织结绝统绿编缘网罗书买乱亚产亿从们价会体儿关养单卖卫厂厅双变号后听员团园图圆场坏块声处备头奖妇宝实审写宽寻寿将层属岁币师带广应废异张强归当录怀态战户执扩扫扬护报拟挂挡挤挥损换摄摆摇敌断无旧时术机杀杂权条来极构标栏树样桥梦检楼欢残气汉汤沟没泪洁济涂涛温满滚灭灯灵灾炼烦烧热营爱独猪现疗疯监盘盖碍礼种积称稳穷竞笔筑筛签紧纯纲纳纵纷纸纹终绍绕绘给络继续维综缀罚职联聪肃肠肤肾肿胆胜胶脉脑脚脱腾艰艳艺节苏荡药获蓝虑虫补袭装见观规视觉触计订讨让训议记讲许论访证评识诉诊词译诗诚话诞询该说请诸读课谁调谈谋谢谱贝负财贤货质贫购贯贴贵贷贸费贺资赋赏赔赖赚赛赞赠赵跃践踪躯车轨轮软轰轴轻载较辅辆辈辉输迟适逊遗邓邮郑邻酱酿采释针钉钟钢钥铃铅铜银铺链销锁锅键镇镜长门闪闭问闯闲间闷闹闻阁阅阶阴阳际陆隐雾静顶项顺须频颗饮饰饱饼馆驾骑骗鲁鲜鸡鸭鸿鹅鹏鹤麦黄齿龄').split(''),
)
const CJK = /[\u4e00-\u9fa5]/

const report = { pages: [], consoleErrors: [], pageErrors: [], perf: {} }

// ── 收集控制台错误与页面异常 ──────────────────────────────
const consoleMsgs = []
const pageErrors = []
await send('Runtime.enable')
// 通过注入 hook 捕获
await evaluate(`(() => {
  window.__qaErrors = []
  const oe = console.error.bind(console)
  console.error = (...a) => { window.__qaErrors.push(a.map(String).join(' ')); oe(...a) }
  window.addEventListener('error', (e) => window.__qaErrors.push('window.error: ' + e.message))
  window.addEventListener('unhandledrejection', (e) => window.__qaErrors.push('unhandled: ' + String(e.reason)))
  return true
})()`)

// 清掉上一轮遗留的业务数据（其他 QA 脚本会建角色，角色名是中文，会被误判成「界面文案未翻译」）
await goto(APP)
await evaluate(`new Promise(r=>{const q=indexedDB.deleteDatabase('crossfade'); q.onsuccess=r; q.onerror=r; q.onblocked=r})`)
await sleep(800)

for (const locale of LOCALES) {
  await setLocale(locale)
  await goto(APP)

  for (const [idx, page] of PAGES.entries()) {
    const clicked = await navTo(idx)
    await sleep(400)
    const text = await evaluate('document.body.innerText')
    const lines = (text || '').split('\n').filter((l) => l.trim())
    const cn = locale === 'zh-TW'
      ? lines.filter((l) => [...l].some((ch) => SIMPLIFIED_ONLY.has(ch)))
      : (locale === 'en' ? lines.filter((l) => CJK.test(l)) : [])

    const errs = await evaluate('JSON.stringify(window.__qaErrors || [])')
    const errList = errs ? JSON.parse(errs) : []

    // 截图
    const shot = await send('Page.captureScreenshot', { format: 'png' })
    const file = `${OUT}/${locale}-${idx}-${page}.png`
    writeFileSync(file, Buffer.from(shot.data, 'base64'))

    report.pages.push({
      locale, page, clicked,
      totalLines: lines.length,
      residueCount: cn.length,
      residue: cn.slice(0, 12),
      errors: errList,
      screenshot: file,
    })
    // 复位错误收集
    await evaluate('window.__qaErrors = []')
  }
}

// ── 语言切换流畅度测量 ────────────────────────────────────
await setLocale('zh-CN')
await goto(APP)
await navTo(0) // 增强页

// 注入 PerformanceObserver 统计 layout-shift
await evaluate(`(() => {
  window.__cls = 0
  window.__shifts = []
  try {
    const po = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        if (!e.hadRecentInput) {
          window.__cls += e.value
          window.__shifts.push({ v: e.value, t: Math.round(e.startTime) })
        }
      }
    })
    po.observe({ type: 'layout-shift', buffered: true })
    window.__po = po
  } catch (e) { window.__clsErr = String(e) }
  return true
})()`)

const switchPerf = await evaluate(`(async () => {
  // 进入设置页切语言，从设置页切回增强页，测量整轮重渲染
  const navBtns = () => [...document.querySelectorAll('aside button[data-nav]')]
  const results = []

  for (const target of ['zh-TW', 'en', 'zh-CN']) {
    // 打开设置页
    navBtns()[4].click()
    await new Promise(r => setTimeout(r, 400))

    const t0 = performance.now()
    // 点击对应语言按钮
    const btns = [...document.querySelectorAll('button')]
    const labelMap = { 'zh-TW': '繁體中文', en: 'English', 'zh-CN': '简体中文' }
    const btn = btns.find(b => (b.textContent || '').trim() === labelMap[target])
    if (!btn) { results.push({ target, error: '未找到语言按钮' }); continue }
    btn.click()

    // 等待 React 完成一次 commit + paint
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
    const t1 = performance.now()

    // 回到增强页并等渲染
    navBtns()[0].click()
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
    const t2 = performance.now()

    results.push({
      target,
      switchMs: +(t1 - t0).toFixed(1),
      renderMs: +(t2 - t1).toFixed(1),
      bodyText: document.body.innerText.slice(0, 60),
    })
    await new Promise(r => setTimeout(r, 300))
  }
  return results
})()`)

const cls = await evaluate('window.__cls')
const shifts = await evaluate('JSON.stringify(window.__shifts || [])')
report.perf = {
  languageSwitch: switchPerf,
  cls: cls,
  clsEvents: shifts ? JSON.parse(shifts) : [],
}

// ── 首屏加载性能 ──────────────────────────────────────────
await setLocale('zh-CN')
await goto(APP)
const navTiming = await evaluate(`(() => {
  const n = performance.getEntriesByType('navigation')[0]
  const paints = performance.getEntriesByType('paint')
  const fcp = paints.find(p => p.name === 'first-contentful-paint')
  return JSON.stringify({
    domContentLoaded: Math.round(n.domContentLoadedEventEnd),
    loadEnd: Math.round(n.loadEventEnd),
    fcp: fcp ? Math.round(fcp.startTime) : null,
    transferSize: n.transferSize,
    resourceCount: performance.getEntriesByType('resource').length,
  })
})()`)
report.perf.firstPaint = navTiming ? JSON.parse(navTiming) : null

writeFileSync(
  join(REPORTS, 'qa-report-raw.json'),
  JSON.stringify(report, null, 2),
)
console.log(JSON.stringify(report, null, 2))
close()
