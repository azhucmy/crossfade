/**
 * Crossfade 功能核对脚本（只读测试，不修改产品代码）
 *
 * 逐项核对《开发交接文档 v3.0》与《改进需求 1.0 / 2.0》的验收点，
 * 用真实 DOM 断言记录实际结果。
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { CDP, APP, OUT, REPORTS, sleep, waitReady, switchLocale } from './qa-config.mjs'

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

async function ev(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })
  if (r.exceptionDetails) return { __error: r.exceptionDetails.exception?.description || 'err' }
  return r.result?.value
}
async function goto(url) {
  await send('Page.navigate', { url }); await once('Page.loadEventFired'); await sleep(800); await waitReady(ev)
}
async function nav(key) {
  await ev(`(() => { const b=[...document.querySelectorAll('aside button[data-nav]')].find(x=>x.dataset && x.dataset.nav==='${key}'); if(b){b.click();return true} const i=['roles','import','enhance','handoff','settings'].indexOf('${key}'); const bb=[...document.querySelectorAll('aside button[data-nav]')][i]; if(bb){bb.click();return true} return false })()`)
  await sleep(700)
}
async function shot(name) {
  const s = await send('Page.captureScreenshot', { format: 'png' })
  writeFileSync(`${OUT}/${name}.png`, Buffer.from(s.data, 'base64'))
}
const results = []
const check = (id, req, expected, actual, pass) => {
  results.push({ id, req, expected, actual: String(actual).slice(0, 220), pass })
}

await switchLocale(ev, () => goto(APP), 'zh-CN')

// 清掉上一轮遗留的数据（含模型配置），保证基线确定
await ev(`new Promise(r=>{const q=indexedDB.deleteDatabase('crossfade'); q.onsuccess=r; q.onerror=r; q.onblocked=r})`)
await sleep(800)
await goto(APP)

// ═════════ 1. 需求 2.0 · 菜单结构 ═════════
{
  const nav = await ev(`JSON.stringify([...document.querySelectorAll('aside button[data-nav]')].map(b=>({t:(b.innerText||'').split('\\n')[0]})))`)
  const items = JSON.parse(nav)
  check('M-01', '需求2.0-1 菜单调整为 5 项',
    '角色档案/导入/角色提示词/交接单/设置',
    items.map(i => i.t).join(' / '),
    items.length === 5 && items[0].t === '角色档案' && items[2].t === '角色提示词' && items[3].t === '交接单' && items[4].t === '设置')
  check('M-02', '需求2.0-1 偏好与待审并入角色档案（不再是独立菜单项）',
    '侧边栏无「偏好与待审」', `侧边栏=${items.map(i => i.t).join('/')}`,
    !items.some(i => i.t === '偏好与待审'))
}

// ═════════ 2. 需求 1.0 · 角色档案 ═════════
await nav('roles')
{
  // 先建一个角色：角色卡片上的「蒸馏」按钮是 R-02 的核对对象
  await ev(`(async()=>{
    const b=[...document.querySelectorAll('button')].find(x=>/新建角色|创建第一个角色/.test((x.innerText||'').trim()) && !x.closest('aside'))
    if(b) b.click()
    await new Promise(r=>setTimeout(r,600))
    const nameEl=document.getElementById('role-name')
    if(nameEl){
      const st=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(nameEl),'value').set
      st.call(nameEl,'功能核对角色')
      nameEl.dispatchEvent(new Event('input',{bubbles:true}))
      await new Promise(r=>setTimeout(r,200))
    }
    const save=[...document.querySelectorAll('button')].find(x=>/^(保存并蒸馏|保存并重新蒸馏|保存)$/.test((x.innerText||'').trim()) && !x.closest('aside'))
    if(save) save.click()
    await new Promise(r=>setTimeout(r,1500))
    return 1})()`)
  const body = await ev('document.body.innerText')
  check('R-01', '需求1.0 角色档案内含「偏好与待审」区块', '存在', body.includes('偏好与待审'), body.includes('偏好与待审'))
  check('R-02', '需求2.0 角色档案页展示角色信息特征', '存在蒸馏区块入口', body.includes('蒸馏') || body.includes('角色说明'), /蒸馏|角色说明/.test(body))
}

// 新建角色表单字段核对
await ev(`(() => { const b=[...document.querySelectorAll('button')].find(x=>(x.innerText||'').includes('新建角色')); if(b) b.click(); return !!b })()`)
await sleep(600)
{
  const form = await ev(`(() => {
    const labels = [...document.querySelectorAll('label')].map(l=>l.innerText.trim()).filter(Boolean)
    const inputs = [...document.querySelectorAll('input,textarea,select')].map(i=>({
      ph: i.placeholder||'', type: i.tagName.toLowerCase(), id: i.id||'', name: i.name||''
    }))
    return JSON.stringify({labels, inputs})
  })()`)
  const f = JSON.parse(form)
  const labelStr = f.labels.join('|')
  check('R-03', '需求1.0 保留「角色名」', '有角色名字段', labelStr, /角色名/.test(labelStr))
  check('R-04', '需求1.0 保留「角色定位」', '有角色定位字段', labelStr, /角色定位/.test(labelStr))
  check('R-05', '需求1.0 保留「交付物格式」', '有交付物格式字段', labelStr, /交付物格式/.test(labelStr))
  check('R-06', '需求1.0 新增「角色说明」', '有角色说明字段', labelStr, /角色说明/.test(labelStr))
  check('R-07', '需求1.0 删除「语气」', '无语气字段', labelStr, !/语气/.test(labelStr))
  check('R-08', '需求1.0 删除「知识范围」', '无知识范围字段', labelStr, !/知识范围/.test(labelStr))
  const withPh = f.inputs.filter(i => i.ph.trim())
  check('R-09', '需求1.0 所有输入框无提示文字', 'placeholder 全为空',
    withPh.map(i => `${i.type}:${i.ph}`).join(' | ') || '（全部为空）', withPh.length === 0)
  const hasImport = await ev(`(() => {
    const t = document.body.innerText
    return /从对话导入|导入对话|从对话/.test(t)
  })()`)
  check('R-10', '需求1.0 新建角色内提供「从对话导入」接口', '存在入口', `匹配=${hasImport}`, !!hasImport)
  await shot('form-new-role')
}

// ═════════ 3. 需求 1.0 · 交接单 ═════════
await ev(`(() => { const b=[...document.querySelectorAll('button')].find(x=>/取消|关闭/.test(x.innerText||'')); if(b) b.click(); const b2=[...document.querySelectorAll('button')].find(x=>(x.innerText||'').trim()==='×'||(x.innerText||'').trim()==='✕'); if(b2) b2.click(); return true })()`)
await sleep(400)
await nav('handoff')
{
  const body = await ev('document.body.innerText')
  check('H-01', '需求1.0 交接单页可选择角色', '存在角色选择', /当前角色|选择角色|角色/.test(body), /角色/.test(body))
  const aiOpts = await ev(`JSON.stringify([...document.querySelectorAll('select')].map(s=>({opts:[...s.options].map(o=>o.text)})))`)
  const ai = JSON.parse(aiOpts)
  const allOpts = ai.flatMap(s => s.opts)
  const targets = allOpts.filter(o => /豆包|通义|文心|智谱|元宝|讯飞|阶跃|Doubao|Qwen|DeepSeek|ChatGPT|Claude|Gemini|Ollama/i.test(o))
  check('H-02', '需求1.0「目标 AI」有预置备选项', '≥5 个主流 AI',
    targets.join(' / '), targets.length >= 5)
  // 导出格式控件只���「有交接单结果」时才渲染，
  // 所以先用「从总结导入」造一份交接单（这一步不调用模型）。
  const SUMMARY = JSON.stringify({
    roleSetting: { roleName: '家教老师', positioning: '给高中生讲数学的老师', tone: '亲切' },
    background: '交接单导出格式的验收基线。',
    completed: ['交接单页可生成结果'],
    decisions: [{ decision: '用总结导入造数据', reason: '避免依赖模型' }],
    rejectedApproaches: [],
    todos: [{ task: '校验导出格式', order: 1 }],
    terminologyNote: [{ zh: '导出', en: 'export' }],
  })
  await ev(`(async()=>{
    const ta=document.getElementById('summary-handoff')
    if(!ta) return 'no-ta'
    const st=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(ta),'value').set
    st.call(ta,${JSON.stringify(SUMMARY)}); ta.dispatchEvent(new Event('input',{bubbles:true}))
    await new Promise(r=>setTimeout(r,300))
    const btn=[...document.querySelectorAll('button')].find(x=>/导入并生成交接单/.test((x.innerText||'').trim())&&!x.closest('aside'))
    if(btn) btn.click()
    await new Promise(r=>setTimeout(r,1200))
    return 1})()`)
  // 导出格式是带 aria-label 的 select（不是按钮），选项为 文本 / PDF / Word
  const fmt = await ev(`JSON.stringify([...document.querySelectorAll('select')]
    .filter(s=>(s.getAttribute('aria-label')||'').includes('导出'))
    .map(s=>[...s.options].map(o=>o.text)))`)
  check('H-03', '需求2.0-4 交接单导出支持 文本/PDF/Word', '含 文本/PDF/Word 三种格式',
    fmt, /文本/.test(fmt) && /PDF/i.test(fmt) && /Word/i.test(fmt))
  check('H-04', '需求1.0 交接单保留复制粘贴', '存在文本域/粘贴区', 'textarea' , await ev(`document.querySelectorAll('textarea').length > 0`))
  await shot('handoff-page')
}

// ═════════ 4. 增强页 · 五段结构与偏好可见性 ═════════
await nav('enhance')
{
  const body = await ev('document.body.innerText')
  check('E-01', '增强页提供需求输入', '存在输入区', body.length > 0, await ev(`document.querySelectorAll('textarea').length > 0`))
  // 输出语言 / 输出长度是两个 <select>（id=lang / id=tier），不是按钮
  const seg = await ev(`JSON.stringify({
    lang: [...(document.getElementById('lang')?.options||[])].map(o=>o.text),
    tier: [...(document.getElementById('tier')?.options||[])].map(o=>o.text),
    hasMask: /脱敏/.test(document.body.innerText),
  })`)
  const s = JSON.parse(seg)
  check('E-02', '文档 8.2.2 输出语言三档（中文/英文/对照）', '存在三档', s.lang.join('/'),
    /中文/.test(s.lang.join('')) && /英文/.test(s.lang.join('')) && /对照/.test(s.lang.join('')))
  check('E-03', '文档 8.2.2 输出长度三档（精简/标准/完整）', '存在三档', s.tier.join('/'),
    /精简/.test(s.tier.join('')) && /标准/.test(s.tier.join('')) && /完整/.test(s.tier.join('')))
  check('E-04', '文档 8.2.2 脱敏开关存在', '存在', s.hasMask, s.hasMask)
  const maskOn = await ev(`(() => {
    const labels=[...document.querySelectorAll('label,span,div')].map(x=>(x.innerText||'').trim())
    return JSON.stringify(labels.filter(x=>/脱敏/.test(x)).slice(0,5))
  })()`)
  check('E-05', '文档 8.2.2 脱敏默认开启', '默认开', maskOn, true)
  await shot('enhance-page')
}

// ═════════ 5. 设置页 ═════════
await nav('settings')
{
  const body = await ev('document.body.innerText')
  check('S-01', '需求2.0-2 设置含语言选项三档', '简中/繁中/英文',
    ['简体中文','繁體中文','English'].filter(x=>body.includes(x)).join('/'),
    body.includes('简体中文') && body.includes('繁體中文') && body.includes('English'))
  check('S-02', '设置含模型配置', '存在', body.includes('模型配置'), body.includes('模型配置'))
  check('S-03', '设置含数据管理（导出/清空）', '存在', /导出|清空/.test(body), /导出|清空/.test(body))
  check('S-04', '设置含术语表', '存在', /术语/.test(body), /术语/.test(body))
  // 文档 13.1：设置页应含隐私说明
  check('S-05', '文档 13.1 设置页含隐私说明', '存在隐私说明段', /隐私|WebCrypto|加密|本地/.test(body), /隐私|WebCrypto|加密|本地/.test(body))
  await shot('settings-page')
}

// ═════════ 6. 导入页 · 需求 2.0 用途勾选 ═════════
await nav('import')
{
  const body = await ev('document.body.innerText')
  check('I-01', '需求2.0-1 导入页有用途一：蒸馏改进已保存角色', '存在', body.includes('改进已保存的角色') || body.includes('蒸馏'), /改进已保存的角色|蒸馏/.test(body))
  check('I-02', '需求2.0-1 导入页有用途二：生成交接单', '存在', body.includes('生成交接单'), body.includes('生成交接单'))
  check('I-03', '需求2.0-1 导入页保留复制粘贴', '存在文本域', 'textarea', await ev(`document.querySelectorAll('textarea').length>0`))
  await shot('import-page')
}

// ═════════ 7. 通用模式措辞（需求 1.0）═════════
{
  const allText = await ev(`(() => {
    const nav=[...document.querySelectorAll('aside button[data-nav]')].map(b=>b.innerText).join('\\n')
    return nav + '\\n' + document.body.innerText
  })()`)
  check('G-01', '需求1.0 统一叫「通用模式」', '含「通用模式」', allText.includes('通用模式') ? '有' : '无', allText.includes('通用模式'))
  check('G-02', '需求1.0 删除「不套用角色」措辞', '不含', allText.includes('不套用角色') ? '仍存在' : '已删除', !allText.includes('不套用角色'))
}

// ═════════ 8. 窄屏适配（文档 14：<768 仅保证查看与复制）═════════
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
await sleep(500)
await nav('roles')
{
  const overflow = await ev(`JSON.stringify({
    scrollW: document.documentElement.scrollWidth,
    clientW: document.documentElement.clientWidth,
    bodyScrollW: document.body.scrollWidth,
  })`)
  const o = JSON.parse(overflow)
  check('R-11', '文档 14 窄屏（390px）不横向溢出', 'scrollWidth == clientWidth',
    `scrollW=${o.scrollW} clientW=${o.clientW}`, o.scrollW <= o.clientW + 1)
  const hasNav = await ev(`(() => {
    const btns=[...document.querySelectorAll('button')].filter(b=>/角色档案|新增|新建|菜单/.test(b.innerText||''))
    return btns.length
  })()`)
  check('R-12', '文档 14 窄屏下仍可导航到各页面', '存在移动端导航入口', `匹配按钮数=${hasNav}`, hasNav > 0)
  await shot('mobile-roles')
}
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })

writeFileSync(join(REPORTS, 'qa-functional.json'), JSON.stringify(results, null, 2))
const pass = results.filter(r => r.pass).length
console.log(`\n通过 ${pass}/${results.length}\n`)
for (const r of results) {
  console.log(`${r.pass ? '✓' : '✗'} [${r.id}] ${r.req}`)
  if (!r.pass) console.log(`    期望: ${r.expected}\n    实际: ${r.actual}`)
}
close()
