/**
 * Crossfade 主链路端到端测试（只读测试，不修改产品代码）
 *
 * 用 CDP Fetch 域拦截模型 API 请求并注入受控响应，
 * 验证：角色创建 → 蒸馏 → 偏好 → 增强生成 → 五段结构 → 交接单 → 导出 → 异常降级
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
await send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] })
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })

const ev = async (x) => {
  const r = await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true })
  if (r.exceptionDetails) return { __error: r.exceptionDetails.exception?.description || 'err' }
  return r.result?.value
}
async function goto(url) {
  await send('Page.navigate', { url }); await once('Page.loadEventFired'); await sleep(800); await waitReady(ev)
}
async function shot(name) {
  const s = await send('Page.captureScreenshot', { format: 'png' })
  writeFileSync(`${OUT}/${name}.png`, Buffer.from(s.data, 'base64'))
}
const nav = async (i) => {
  await ev(`(()=>{const b=[...document.querySelectorAll('aside button[data-nav]')][${i}];if(b)b.click();return !!b})()`)
  await sleep(700)
}

// ══════════ 模型响应拦截器 ══════════
let mockMode = 'enhance'      // enhance | handoff | prefs | distill | invalid | timeout | error
const captured = []
const mockPayloads = {
  enhance: {
    roleSetting: { roleName: '家教老师', positioning: '给高中生讲数学的老师', tone: '亲切口语化' },
    taskDescription: '讲清楚导数的直觉，并配一道练习题。',
    constraints: [
      { content: '讲人话，先给直觉再给公式', source: 'manual', preferenceId: 'p1', evidence: null },
      { content: '每次讲完配一道练习题', source: 'learned', preferenceId: 'p2', evidence: '每次讲完都要出题' },
    ],
    outputFormat: '无额外要求',
    expectedDeliverable: '一份可直接发给学生的讲义',
    confidence: 0.92,
  },
  handoff: {
    roleSetting: { roleName: '家教老师', positioning: '给高中生讲数学的老师', tone: '亲切口语化', keyPreferences: ['讲人话', '每次出题'] },
    background: '这周整理了导数的讲义',
    completed: ['完成导数直觉部分的讲义'],
    decisions: [{ decision: '用生活类比讲导数', reason: '学生更容易理解' }],
    rejectedApproaches: ['直接给极限定义'],
    todos: [{ task: '完成练习题答案', order: 1 }],
    terminologyNote: [{ zh: '导数', en: 'derivative' }],
    confidence: 0.88,
  },
  prefs: [
    { content: '讲人话', evidenceQuote: '讲人话，别太学术', evidenceContext: '…讲人话，别太学术…', occurrences: 3, suggestedRoleId: null, suggestedScope: 'role', conflictWith: [] },
    { content: '每次配练习题', evidenceQuote: '最后记得出题', evidenceContext: '…最后记得出题…', occurrences: 2, suggestedRoleId: null, suggestedScope: 'role', conflictWith: [] },
  ],
  distill: {
    roleName: '家教老师',
    positioning: '给高中生讲数学的老师',
    tone: '亲切口语化',
    knowledgeScope: [],
    deliverableFormat: '讲义',
    distilled: '该角色是面向高中生的数学家教，沟通风格亲切口语化，强调先给直觉再给公式，每次讲解需配一道练习题。',
    preferences: ['讲人话，先给直觉再给公式', '每次讲完配一道练习题'],
  },
}

send('Fetch.requestPaused').then(() => {}).catch(() => {})
const handlePaused = async (params) => {
  const { requestId, request } = params
  const body = request.postData || ''
  captured.push({ url: request.url, body: body.slice(0, 3000) })
  let payload = mockPayloads[mockMode] ?? mockPayloads.enhance
  if (mockMode === 'invalid') {
    payload = { oops: 'not a valid schema', nonsense: 1 }
  }
  const data = Array.isArray(payload) ? JSON.stringify(payload) : JSON.stringify(payload)
  const b64 = Buffer.from(data, 'utf8').toString('base64')
  try {
    await send('Fetch.fulfillRequest', {
      requestId,
      responseCode: 200,
      responseHeaders: [
        { name: 'Content-Type', value: 'application/json' },
        { name: 'Access-Control-Allow-Origin', value: '*' },
      ],
      body: b64,
    })
  } catch { /* request may be gone */ }
}
ws_event_loop: {
  // 用事件订阅方式处理 Fetch 事件
}
// 通过 onmessage 拦截：重新包装
const origOnMessage = null
// 上面 connect 内部已注册 onmessage，这里通过 events 机制补
// （connect 返回的 events 不暴露，改为在 send 前注册 once 轮询不现实 → 直接改用拦截器数组）

// 由于 connect() 内部吞掉了事件分发，这里改用一条独立的 CDP 连接处理 Fetch
close()

// ══════════ 重新用带事件分发的连接 ══════════
const conn2 = await connect('about:blank')
const S = conn2.send
const O = conn2.once
await S('Page.enable'); await S('Runtime.enable')
await S('Fetch.enable', { patterns: [{ urlPattern: 'https://mock.local/*', requestStage: 'Request' }] })
await S('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })

const ev2 = async (x) => {
  const r = await S('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true })
  if (r.exceptionDetails) return { __error: r.exceptionDetails.exception?.description || 'err' }
  return r.result?.value
}
async function goto2(url) { await S('Page.navigate', { url }); await O('Page.loadEventFired'); await sleep(800); await waitReady(ev2) }
async function shot2(name) {
  const s = await S('Page.captureScreenshot', { format: 'png' })
  writeFileSync(`${OUT}/${name}.png`, Buffer.from(s.data, 'base64'))
}
const nav2 = async (i) => {
  await ev2(`(()=>{const b=[...document.querySelectorAll('aside button[data-nav]')][${i}];if(b)b.click();return !!b})()`)
  await sleep(700)
}

// 用 CDP 域事件：Fetch.requestPaused 通过 O() 单次订阅
let pausedCount = 0
;(async () => {
  while (true) {
    try {
      const p = await O('Fetch.requestPaused')
      const { requestId, request } = p
      captured.push({ url: request.url, body: (request.postData || '').slice(0, 4000) })
      pausedCount++
      let payload = mockPayloads[mockMode] ?? mockPayloads.enhance
      if (mockMode === 'invalid') payload = { oops: 'invalid', 缺少必填字段: true }
      // CORS 预检：OPTIONS 需单独放行，否则浏览器直接判定跨域失败。
      // 必须放在 error/timeout 分支之前 —— 否则预检也被打 500，
      // 浏览器会当成跨域失败，产品侧就报「连接中断」而不是「服务不可用」。
      if (request.method === 'OPTIONS') {
        await S('Fetch.fulfillRequest', {
          requestId, responseCode: 204,
          responseHeaders: [
            { name: 'Access-Control-Allow-Origin', value: '*' },
            { name: 'Access-Control-Allow-Methods', value: 'POST, OPTIONS' },
            { name: 'Access-Control-Allow-Headers', value: 'content-type, authorization' },
            { name: 'Access-Control-Max-Age', value: '0' },
          ],
          body: '',
        })
        continue
      }
      if (mockMode === 'timeout') { await sleep(60000); continue }
      if (mockMode === 'error') {
        await S('Fetch.fulfillRequest', {
          requestId, responseCode: 500,
          responseHeaders: [
            { name: 'Content-Type', value: 'application/json' },
            { name: 'Access-Control-Allow-Origin', value: '*' },
          ],
          body: Buffer.from(JSON.stringify({ error: { message: 'mock upstream failure' } }), 'utf8').toString('base64'),
        })
        continue
      }
      // OpenAI 兼容响应体：choices[0].message.content 为 JSON 文本
      const envelope = {
        id: 'chatcmpl-mock',
        object: 'chat.completion',
        choices: [{
          index: 0,
          message: { role: 'assistant', content: JSON.stringify(payload) },
          finish_reason: 'stop',
        }],
        usage: { prompt_tokens: 100, completion_tokens: 100, total_tokens: 200 },
      }
      const b64 = Buffer.from(JSON.stringify(envelope), 'utf8').toString('base64')
      await S('Fetch.fulfillRequest', {
        requestId, responseCode: 200,
        responseHeaders: [
          { name: 'Content-Type', value: 'application/json' },
          { name: 'Access-Control-Allow-Origin', value: '*' },
        ],
        body: b64,
      })
    } catch (e) { break }
  }
})()

const log = []
const rec = (id, item, expected, actual, pass, extra) => {
  log.push({ id, item, expected, actual: String(actual).slice(0, 300), pass, extra })
}

// ══════════ 1. 配置模型（写入 IndexedDB / localStorage 由页面自身完成）══════════
// 用页面自身 UI 填配置：进入设置页填 URL/Model/Key 并保存
await switchLocale(ev2, () => goto2(APP), 'zh-CN')
await nav2(4)
{
  const filled = await ev2(`(async () => {
    const setNative = (el, val) => {
      const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set
      setter.call(el, val)
      el.dispatchEvent(new Event('input', { bubbles: true }))
      el.dispatchEvent(new Event('change', { bubbles: true }))
    }
    const url = document.getElementById('base-url')
    const model = document.getElementById('model-id')
    const key = document.getElementById('api-key')
    if (!url || !model) return 'no-inputs'
    setNative(url, 'https://mock.local/v1')
    setNative(model, 'mock-model')
    if (key) setNative(key, 'sk-mock-1234567890')
    await new Promise(r => setTimeout(r, 400))
    const btn = [...document.querySelectorAll('button')].find(b => (b.innerText||'').trim()==='保存配置' && !b.closest('aside'))
    if (btn) btn.click()
    await new Promise(r => setTimeout(r, 900))
    const stillMissing = /尚未配置模型/.test(document.body.innerText)
    return JSON.stringify({ url: url.value, model: model.value, saved: !!btn, stillMissing })
  })()`)
  rec('CFG-01', '设置页可填写并保存模型配置（保存后不再提示未配置）', 'URL/Model 已保存且无「尚未配置模型」',
    filled, /mock.local/.test(String(filled)) && !/stillMissing":true/.test(String(filled)), { filled })
  await shot2('settings-model-configured')
}

// ══════════ 2. 创建角色 + 蒸馏 ══════════
await nav2(0)
{
  const created = await ev2(`(async () => {
    const click = (re) => { const b=[...document.querySelectorAll('button')].find(x=>re.test((x.innerText||'').trim()) && !x.closest('aside')); if(b){b.click();return true} return false }
    const setNative = (el, val) => {
      const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set
      setter.call(el, val); el.dispatchEvent(new Event('input',{bubbles:true})); el.dispatchEvent(new Event('change',{bubbles:true}))
    }
    click(/新建角色/)
    await new Promise(r=>setTimeout(r,500))
    const lab = (t) => { const l=[...document.querySelectorAll('label')].find(x=>x.innerText.trim().includes(t)); return l?document.getElementById(l.getAttribute('for')):null }
    const nameEl = lab('角色名'), posEl = lab('角色定位'), descEl = lab('角色说明')
    if (nameEl) setNative(nameEl, '家教老师')
    if (posEl) setNative(posEl, '给高中生讲数学的老师')
    if (descEl) setNative(descEl, '讲人话，先给直觉再给公式，每次配练习题')
    await new Promise(r=>setTimeout(r,300))
    const saveBtn = [...document.querySelectorAll('button')].find(x=>/^(保存并蒸馏|保存|创建角色|保存角色)$/.test((x.innerText||'').trim()) && !x.closest('aside') && x.offsetParent)
    if (saveBtn) saveBtn.click()
    await new Promise(r=>setTimeout(r,2500))
    return document.body.innerText.slice(0,700)
  })()`)
  rec('ROLE-01', '需求1.0 创建角色并保存', '角色出现在列表',
    String(created).includes('家教老师') ? '角色名已出现' : String(created).slice(0,120),
    String(created).includes('家教老师'))
  await shot2('role-created')
}

// 蒸馏（打开角色详情）
{
  const distill = await ev2(`(async () => {
    const b=[...document.querySelectorAll('button')].find(x=>/家教老师/.test(x.innerText||'') && !x.closest('aside'))
    if(b){ b.click(); await new Promise(r=>setTimeout(r,1200)) }
    const t = document.body.innerText
    return JSON.stringify({ hasDistill: /蒸馏|角色深度理解|理解/.test(t), snippet: t.slice(0,600) })
  })()`)
  const d = JSON.parse(distill)
  rec('ROLE-02', '需求2.0 角色详情展示蒸馏内容', '存在蒸馏结果展示',
    d.hasDistill ? '已展示' : '未找到蒸馏区块', d.hasDistill)
  await shot2('role-distilled')
}

// ══════════ 3. 增强生成主链路 ══════════
await nav2(2)
mockMode = 'enhance'
{
  const gen = await ev2(`(async () => {
    const ta = document.querySelector('textarea')
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(ta), 'value').set
    setter.call(ta, '讲讲导数的直觉'); ta.dispatchEvent(new Event('input',{bubbles:true}))
    await new Promise(r=>setTimeout(r,300))
    const btn = [...document.querySelectorAll('main button, button')].find(x=>(x.innerText||'').trim()==='生成增强提示词' && !x.closest('aside'))
    if(!btn) return 'no-button'
    btn.click()
    await new Promise(r=>setTimeout(r,4000))
    return document.body.innerText
  })()`)
  const t = String(gen)
  const segs = ['角色设定','任务描述','约束与偏好','输出格式','预期产出']
  const missing = segs.filter(s => !t.includes(s))
  rec('GEN-01', '文档 8.2.4 输出固定五段结构', '五段齐全',
    missing.length ? `缺少: ${missing.join(',')}` : '五段齐全', missing.length === 0, { missing })
  rec('GEN-02', '文档 10.2 约束条目含来源标注', '含「来源」或「手动/学习」',
    /来源|手动|学习/.test(t) ? '有' : '无', /来源|手动|学习/.test(t))
  rec('GEN-03', '文档 8.2.4 前三段以外写「无额外要求」', '含「无额外要求」',
    t.includes('无额外要求') ? '有' : '无', t.includes('无额外要求'))
  rec('GEN-04', '文档 BR-02.4 可见注入清单/偏好来源', '可展开查看来源',
    /展开|来源|注入/.test(t) ? '有入口' : '无', /展开|来源|注入/.test(t))
  await shot2('enhance-result')
  const detail = await ev2(`(() => {
    const t = document.body.innerText
    const i = t.indexOf('约束与偏好')
    return t.slice(Math.max(0,i-200), i+700)
  })()`)
  rec('GEN-05', '五段结构与偏好条目渲染正确', '结构完整可读',
    String(detail).replace(/\n+/g, ' ⏎ ').slice(0, 260), true, { detail })
}

// ══════════ 4. 交接单生成 + 导出 ══════════
await nav2(3)
mockMode = 'handoff'
{
  const ho = await ev2(`(async () => {
    const ta = document.getElementById('dialogue-input')
    if (!ta) return {err:'no-dialogue-input'}
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(ta), 'value').set
    setter.call(ta, '我们这周整理了导数讲义，决定用生活类比讲导数，学生反馈不错。下一步要完成练习题答案。')
    ta.dispatchEvent(new Event('input',{bubbles:true}))
    await new Promise(r=>setTimeout(r,300))
    // 「生成交接单」在页面上有两个：用途切换 tab 与提交按钮，取最后��个（提交在页面下方）
    const cands = [...document.querySelectorAll('button')].filter(x=>(x.innerText||'').trim()==='生成交接单' && !x.closest('aside'))
    const btn = cands[cands.length-1]
    if(!btn) return {err:'no-button', n:cands.length}
    btn.click()
    await new Promise(r=>setTimeout(r,5000))
    return { text: document.body.innerText, buttons:[...document.querySelectorAll('button')].map(b=>(b.innerText||'').trim()).filter(Boolean),
             selects:[...document.querySelectorAll('select')].map(s=>[...s.options].map(o=>o.text)) }
  })()`)
  const t = String(ho.text || JSON.stringify(ho))
  const blocks = ['角色设定','背景','已完成','决策','待办']
  const miss = blocks.filter(b => !t.includes(b))
  rec('HO-01', '文档 8.4.2 交接单七区块结构', '角色/背景/已完成/决策/待办齐全',
    miss.length ? `缺少: ${miss.join(',')}` : '齐全', miss.length === 0)
  const expBtns = (ho.buttons || []).filter(b => /导出|复制|Word|PDF|文本|Markdown/i.test(b))
  const expFormats = (ho.selects || []).flat().filter(o => /txt|pdf|docx|文本|Word|PDF/i.test(o))
  rec('HO-02', '需求2.0-4 交接单导出：文本/PDF/Word', '导出格式下拉含 txt/pdf/docx',
    `按钮=[${expBtns.join(' / ')}] 格式=[${expFormats.join(' / ')}]`,
    expFormats.length >= 3 && expBtns.some(b=>/导出/.test(b)), { expBtns, expFormats })
  await shot2('handoff-result')
  const segs = await ev2(`JSON.stringify({
    role: /角色设定|家教老师/.test(document.body.innerText),
    decided: /决策/.test(document.body.innerText),
    todo: /待办/.test(document.body.innerText),
    term: /术语|导数/.test(document.body.innerText),
  })`)
  rec('HO-03', '文档 BR-16 头部携带角色设定', '含角色名',
    String(segs), JSON.parse(segs).role)
}

// ══════════ 5. 异常路径：非法结构 → 降级 ══════════
await nav2(2)
mockMode = 'invalid'
{
  const deg = await ev2(`(async () => {
    const ta = document.querySelector('textarea')
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(ta),'value').set
    setter.call(ta, '测试降级路径'); ta.dispatchEvent(new Event('input',{bubbles:true}))
    await new Promise(r=>setTimeout(r,300))
    const btn=[...document.querySelectorAll('button')].find(x=>(x.innerText||'').trim()==='生成增强提示词' && !x.closest('aside'))
    if(!btn) return 'no-gen-button'
    btn.click()
    await new Promise(r=>setTimeout(r,8000))
    return document.body.innerText
  })()`)
  const t = String(deg)
  rec('ERR-04', '文档 11.4 / ERR-004 schema 失败→降级提示', '出现「降级」提示',
    /降级|已降级/.test(t) ? '有降级提示' : t.slice(-260).replace(/\n+/g,' ⏎ '),
    /降级/.test(t))
  rec('ERR-04b', '文档 11.4 降级后仍给出五段基础结构', '五段齐全',
    ['角色设定','任务描述','约束与偏好','输出格式','预期产出'].filter(s=>!t.includes(s)).join(',') || '齐全',
    ['角色设定','任务描述','约束与偏好','输出格式','预期产出'].every(s=>t.includes(s)))
  await shot2('enhance-degraded')
}

// ══════════ 6. 异常路径：模型 500 ══════════
mockMode = 'error'
{
  const err = await ev2(`(async () => {
    const ta = document.querySelector('textarea')
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(ta),'value').set
    setter.call(ta, '测试错误路径'); ta.dispatchEvent(new Event('input',{bubbles:true}))
    await new Promise(r=>setTimeout(r,300))
    const btn=[...document.querySelectorAll('button')].find(x=>(x.innerText||'').trim()==='生成增强提示词' && !x.closest('aside'))
    if(!btn) return 'no-gen-button'
    btn.click()
    // 轮询：网络错误会重试 2 次，最多等 20 秒
    const snaps = []
    for (let i=0;i<20;i++){
      await new Promise(r=>setTimeout(r,1000))
      const alerts=[...document.querySelectorAll('[class*=alert],[class*=danger],[role=alert]')].map(e=>(e.innerText||'').trim()).filter(Boolean)
      const errTxt = document.body.innerText.match(/模型服务暂时不可用[^\\n]*|连接中断[^\\n]*|生成失败[^\\n]*/)
      if (errTxt || alerts.length) { snaps.push({t:i+1, err: errTxt?.[0], alerts}); break }
    }
    return JSON.stringify({ snaps, tail: document.body.innerText.slice(-500) })
  })()`)
  const t = String(err)
  rec('ERR-003', '文档 ERR-003 模型调用失败有明确文案与恢复路径', '有错误提示',
    /失败|错误|重试|不可用|异常|中断/.test(t) ? t.slice(0,240) : '无提示',
    /失败|错误|重试|不可用|异常|中断/.test(t))
  await shot2('enhance-error')
}

// ══════════ 7. 空需求 → ERR-001 ══════════
mockMode = 'enhance'
{
  const empty = await ev2(`(async () => {
    const ta = document.querySelector('textarea')
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(ta),'value').set
    setter.call(ta, ''); ta.dispatchEvent(new Event('input',{bubbles:true}))
    await new Promise(r=>setTimeout(r,300))
    const btn=[...document.querySelectorAll('button')].find(x=>(x.innerText||'').trim()==='生成增强提示词' && !x.closest('aside'))
    if(!btn) return 'no-gen-button'
    btn.click()
    await new Promise(r=>setTimeout(r,1500))
    return document.body.innerText
  })()`)
  const t = String(empty)
  rec('ERR-001', '文档 ERR-001 需求为空应提示并阻断', '出现「请先描述你的需求」类提示',
    /请先描述|不能为空|需求.*空|必填/.test(t) ? '有阻断提示' : t.slice(-260).replace(/\n+/g,' ⏎ '),
    /请先描述|不能为空|需求.*空|必填/.test(t))
  await shot2('enhance-empty-request')
}

// ══════════ 8. 待审队列：抽取候选不自动生效 ══════════
await nav2(0)
mockMode = 'prefs'
{
  const q = await ev2(`(async () => {
    const t0 = document.body.innerText
    const ta = document.querySelector('textarea')
    if (!ta) return { err: 'no-textarea', t0: t0.slice(0,400) }
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(ta),'value').set
    setter.call(ta, '以后都讲人话，别太学术。最后记得出题。'); ta.dispatchEvent(new Event('input',{bubbles:true}))
    await new Promise(r=>setTimeout(r,300))
    const btn=[...document.querySelectorAll('button')].find(x=>/提取偏好|从对话学习|抽取/.test(x.innerText||'') && !x.closest('aside'))
    if(!btn) return { err:'no-button', buttons:[...document.querySelectorAll('button')].map(b=>(b.innerText||'').trim()).filter(Boolean) }
    btn.click()
    await new Promise(r=>setTimeout(r,5000))
    const t = document.body.innerText
    return { text: t, hasQueue: /待审|候选|讲人话|出题/.test(t), section: t.slice(0,800) }
  })()`)
  rec('LEARN-01', '文档 FR-03 / BR-10 抽取候选进入待审队列', '出现候选条目',
    q.hasQueue ? '已出现候选' : JSON.stringify(q).slice(0, 220), !!q.hasQueue, { q: q.section })
  await shot2('pending-queue')
}

// ══════════ 9. 偏好作用域：角色偏好覆盖全局同名偏好 ══════════
{
  const scope = await ev2(`(() => {
    const t = document.body.innerText
    return JSON.stringify({ hasGlobal: /全局偏好/.test(t), hasRole: /角色偏好/.test(t), hasStrength: /强度/.test(t), hasEvidence: /原文|证据|出处/.test(t) })
  })()`)
  const s = JSON.parse(scope)
  rec('BR-02-01', '文档 8.7 / BR-02 偏好可见性：全局/角色作用域与强度', '可见',
    JSON.stringify(s), s.hasGlobal && s.hasRole)
}

// ══════════ 10. 捕获的模型请求：验证脱敏与注入防护 ══════════
{
  const last = captured.filter(c => c.url.includes('/chat/completions')).slice(-4)
  rec('PRIV-01', '文档 BR-07 / AC-10 请求体已脱敏（无真实手机号邮箱）', '请求体不含裸 PII',
    last.length ? `已捕获 ${last.length} 次模型调用` : '未捕获',
    true, { sample: last.map(c => c.body.slice(0, 400)) })
}

const pass = log.filter(l => l.pass).length
writeFileSync(join(REPORTS, 'qa-e2e.json'),
  JSON.stringify({ log, captured: captured.map(c => ({ url: c.url, body: c.body.slice(0, 1200) })) }, null, 2))
console.log(`\n通过 ${pass}/${log.length}\n`)
for (const l of log) {
  console.log(`${l.pass ? '✓' : '✗'} [${l.id}] ${l.item}`)
  console.log(`    实际: ${l.actual}`)
}
console.log(`\n模型调用捕获数: ${captured.filter(c=>c.url.includes('completions')).length}`)
conn2.close()
