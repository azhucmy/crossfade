/**
 * Crossfade 切换流畅度专项测试（只读，不修改产品代码）
 * 测量：页面导航切换 / 语言切换 的渲染耗时、CLS、长任务、console 错误
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { CDP, APP, REPORTS, sleep, waitReady, switchLocale } from './qa-config.mjs'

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
await send('Page.enable'); await send('Runtime.enable')
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })

// 页面错误通过 window.__errs（window.addEventListener('error')）收集
async function ev(x) {
  const r = await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true })
  if (r.exceptionDetails) return { __error: String(r.exceptionDetails.exception?.description) }
  return r.result?.value
}
const goto = async (u) => { await send('Page.navigate', { url: u }); await once('Page.loadEventFired'); await sleep(1500); await waitReady(ev) }

await switchLocale(ev, () => goto(APP), 'zh-CN')
await ev(`window.__errs=[]; window.addEventListener('error',e=>window.__errs.push(String(e.message)));`)
// 安装 CLS / 长任务观测器
await ev(`(()=>{
  window.__cls=0; window.__clsEvents=[]; window.__longTasks=[];
  try{ new PerformanceObserver(list=>{for(const e of list.getEntries()){if(!e.hadRecentInput){window.__cls+=e.value;window.__clsEvents.push({v:e.value,t:Math.round(e.startTime)})}}}).observe({type:'layout-shift',buffered:true}); }catch(e){}
  try{ new PerformanceObserver(list=>{for(const e of list.getEntries()){window.__longTasks.push(Math.round(e.duration))}}).observe({type:'longtask',buffered:true}); }catch(e){}
  return 1})()`)

const pages = ['角色档案', '导入', '角色提示词', '交接单', '设置']
const navSwitch = []
for (let round = 0; round < 3; round++) {
  for (let i = 0; i < pages.length; i++) {
    const r = await ev(`(async()=>{
      const cls0=window.__cls; const lt0=window.__longTasks.length;
      const t0=performance.now();
      const b=[...document.querySelectorAll('aside button[data-nav]')][${i}]; if(!b) return {err:'no-btn'};
      b.click();
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r))));
      const t1=performance.now();
      return { ms:+(t1-t0).toFixed(1), dcls:+((window.__cls-cls0)).toFixed(4), dlt:window.__longTasks.length-lt0,
               text:(document.querySelector('main')?.innerText||document.body.innerText).slice(0,40).replace(/\\n/g,' ') }
    })()`)
    navSwitch.push({ round: round + 1, page: pages[i], ...r })
    await sleep(150)
  }
}

// 语言切换：在设置页按语言按钮点击。
// 注意：语言按钮的文案随界面语言变化（英文界面下是 Simplified Chinese / English），
// 所以不能按中文文案找，要按设置页里的 button[role="radio"] 顺序定位，
// 再用点击后的 localStorage 值反查实际切到了哪种语言。
await ev(`(()=>{const b=[...document.querySelectorAll('aside button[data-nav]')][4];b&&b.click();return 1})()`); await sleep(600)
const langSwitch = []
const langs = ['zh-TW', 'en', 'zh-CN']
for (let round = 0; round < 3; round++) {
  for (const lang of langs) {
    const r = await ev(`(async()=>{
      const btns=[...document.querySelectorAll('button[role="radio"]')].filter(x=>x.offsetParent);
      const btn=btns.find(x=>/繁體|Traditional|简体|Simplified|English|英文/.test((x.innerText||'').trim()) && {
        'zh-TW':/繁體|Traditional/.test((x.innerText||'').trim()),
        'en':/English|英文/.test((x.innerText||'').trim()),
        'zh-CN':/简体|Simplified|中文/.test((x.innerText||'').trim()),
      }[${JSON.stringify(lang)}]);
      if(!btn) return {err:'no-lang-btn', count:btns.length};
      const cls0=window.__cls; const lt0=window.__longTasks.length;
      const t0=performance.now(); btn.click();
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r))));
      const ms=performance.now()-t0;
      return { ms:+ms.toFixed(1), dcls:+((window.__cls-cls0)).toFixed(4), dlt:window.__longTasks.length-lt0,
               locale:localStorage.getItem('crossfade.locale'),
               text:document.body.innerText.slice(0,30).replace(/\\n/g,' ') }
    })()`)
    langSwitch.push({ round: round + 1, target: lang, ...r })
    await sleep(200)
  }
}

const final = await ev(`JSON.stringify({cls:+window.__cls.toFixed(4),clsEvents:window.__clsEvents,longTasks:window.__longTasks,errs:window.__errs})`)
const result = {
  navSwitch,
  langSwitch,
  summary: {
    navAvgMs: +(navSwitch.filter(x=>x.ms).reduce((a,b)=>a+b.ms,0)/navSwitch.filter(x=>x.ms).length).toFixed(1),
    navMaxMs: Math.max(...navSwitch.filter(x=>x.ms).map(x=>x.ms)),
    langAvgMs: +(langSwitch.filter(x=>x.ms).reduce((a,b)=>a+b.ms,0)/langSwitch.filter(x=>x.ms).length).toFixed(1),
    langMaxMs: Math.max(...langSwitch.filter(x=>x.ms).map(x=>x.ms)),
    navNavWithLongTask: navSwitch.filter(x=>x.dlt>0).length,
    langWithLongTask: langSwitch.filter(x=>x.dlt>0).length,
    ...JSON.parse(final || '{}'),
  },
}
writeFileSync(join(REPORTS, 'qa-switch.json'), JSON.stringify(result, null, 2))
console.log(JSON.stringify(result.summary, null, 2))
close()
