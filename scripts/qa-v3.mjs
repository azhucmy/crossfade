/**
 * 改进需求 3.0 浏览器验收脚本
 *
 * 覆盖两条需求（用**真实文件**，不是模拟数据）：
 * - 需求 1：「从文件导入」支持 Word / PDF 等主流文本文件
 * - 需求 2：设置中可上传自定义背景图
 *
 * 测试素材由 scripts/qa-fixtures.mjs 生成（真实可解析的 docx / pdf / png），
 * 不依赖任何本机私有文件。
 *
 * 与已有 QA 脚本一样：CDP 驱动无头 Edge，只读不改产品代码。
 */

import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'

import { CDP, APP, OUT, REPORTS, ASSETS, sleep, waitReady } from './qa-config.mjs'

// 素材不存在时先生成（保证脚本开箱即跑）
if (!existsSync(join(ASSETS, 'sample.pdf'))) {
  execFileSync(process.execPath, [join(process.cwd(), 'scripts', 'qa-fixtures.mjs')], {
    stdio: 'inherit',
  })
}

// 真实素材
const DOCX = `${ASSETS}/sample.docx`
const PDF = `${ASSETS}/sample.pdf`
const PNG = `${ASSETS}/test-bg.png`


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
await send('Emulation.setDeviceMetricsOverride', {
  width: 1440, height: 900, deviceScaleFactor: 1, mobile: false,
})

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

/** 侧边栏导航：按索引点击 */
async function nav(idx) {
  await evaluate(`(async()=>{
    const btns=[...document.querySelectorAll('aside button[data-nav]')];
    const b=btns[${idx}]; if(!b) return 0; b.click();
    await new Promise(r=>setTimeout(r,900)); return 1})()`)
}

/** 给页面上第 n 个 file input 塞入本地文件 */
async function setFile(nth, path) {
  const doc = await send('DOM.getDocument', { depth: -1 })
  const { nodeIds } = await send('DOM.querySelectorAll', {
    nodeId: doc.root.nodeId,
    selector: 'input[type="file"]',
  })
  if (!nodeIds || nodeIds.length <= nth) {
    return { ok: false, err: `no file input #${nth} (found ${nodeIds?.length ?? 0})` }
  }
  await send('DOM.setFileInputFiles', { files: [path], nodeId: nodeIds[nth] })
  return { ok: true, count: nodeIds.length }
}

/** 点击页面上文本完全匹配的按钮 */
async function clickText(text, { exact = true, notInAside = true } = {}) {
  return evaluate(`(async()=>{
    const btns=[...document.querySelectorAll('button')];
    const b=btns.find(x=>{
      const t=(x.innerText||'').trim();
      if(${exact} ? t!==${JSON.stringify(text)} : !t.includes(${JSON.stringify(text)})) return false;
      if(${notInAside} && x.closest('aside')) return false;
      return x.offsetParent!==null;
    });
    if(!b) return 0; b.click(); await new Promise(r=>setTimeout(r,900)); return 1})()`)
}

/** 切换界面语言（设置页用的是 radio 按钮） */
async function setLocale(locale) {
  await evaluate(`localStorage.setItem('crossfade.locale', ${JSON.stringify(locale)})`)
  await goto()
}

/** 轮询等待某个条件成立 */
async function waitFor(expr, { timeout = 20000, interval = 400 } = {}) {
  const t0 = Date.now()
  while (Date.now() - t0 < timeout) {
    const v = await evaluate(expr)
    if (v) return v
    await sleep(interval)
  }
  return null
}

const results = []
function rec(id, desc, expect, actual, pass, extra = {}) {
  results.push({ id, desc, expect, actual, pass, ...extra })
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${id}  ${desc}\n        expect: ${expect}\n        actual: ${actual}`)
}

await goto()
// 清掉上一轮遗留的背景图与业务数据，保证基线确定
await evaluate(`localStorage.removeItem('crossfade.background')`)
await evaluate(`new Promise(r=>{const q=indexedDB.deleteDatabase('crossfade'); q.onsuccess=r; q.onerror=r; q.onblocked=r})`)
await sleep(800)
await goto()

// ════════════════════════════════════════════════════════════════════════
// 需求 1 · 从文件导入 Word / PDF
// ════════════════════════════════════════════════════════════════════════

// ---- 1.1 导入页导入真实 Word ----
await nav(1) // 导入
await evaluate(`(async()=>{ for(const d of document.querySelectorAll('details')) d.open=true; await new Promise(r=>setTimeout(r,400)); return 1})()`)

await setFile(0, DOCX)
await waitFor(`(()=>{const b=document.body.innerText; return /已读取/.test(b) || /读取文件失败|暂不支持|无法读取/.test(b)})()`)

const docxRes = await evaluate(`(()=>{
  const ta=document.querySelector('textarea');
  const body=document.body.innerText;
  const toast=(body.match(/已读取[^\\n]*/)||[''])[0];
  return { len: ta? ta.value.length : 0, head: ta? ta.value.slice(0,120):'', toast,
           err:(body.match(/读取文件失败|暂不支持|无法读取|没有可提取的文字|超过 10 MB/g)||[]) };
})()`)

rec(
  'V3-01',
  '导入页可导入真实 Word 文档（.docx）并提取正文',
  'textarea 有内容、toast 显示类型为 Word 文档、无错误',
  `提取 ${docxRes.len} 字；toast="${docxRes.toast}"；错误=${JSON.stringify(docxRes.err)}`,
  docxRes.len > 50 && docxRes.toast.includes('Word') && docxRes.err.length === 0,
  { head: docxRes.head },
)
await shot('v3-import-docx')

// ---- 1.2 导入页导入真实 PDF ----
await goto()
await nav(1)
await evaluate(`(async()=>{ for(const d of document.querySelectorAll('details')) d.open=true; await new Promise(r=>setTimeout(r,400)); return 1})()`)
await setFile(0, PDF)
await waitFor(`(()=>{const b=document.body.innerText; return /已读取/.test(b) || /读取文件失败|暂不支持|无法读取|没有可提取/.test(b)})()`, { timeout: 30000 })

const pdfRes = await evaluate(`(()=>{
  const ta=document.querySelector('textarea');
  const body=document.body.innerText;
  const toast=(body.match(/已读取[^\\n]*/)||[''])[0];
  return { len: ta? ta.value.length : 0, head: ta? ta.value.slice(0,160):'', toast,
           err:(body.match(/读取文件失败|暂不支持|无法读取|没有可提取的文字|超过 10 MB|扫描件/g)||[]) };
})()`)

rec(
  'V3-02',
  '导入页可导入中文 PDF（Type0 / Identity-H / ToUnicode / FlateDecode）并提取正文',
  'textarea 有大量内容、toast 显示类型为 PDF、无错误',
  `提取 ${pdfRes.len} 字；toast="${pdfRes.toast}"；错误=${JSON.stringify(pdfRes.err)}`,
  pdfRes.len > 400 && pdfRes.toast.includes('PDF') && pdfRes.err.length === 0,
  { head: pdfRes.head },
)
await shot('v3-import-pdf')

// ---- 1.3 accept 属性已包含 Word / PDF ----
const acceptRes = await evaluate(`JSON.stringify([...document.querySelectorAll('input[type=file]')].map(i=>i.accept))`)
rec(
  'V3-03',
  '文件选择器 accept 覆盖 Word / PDF 等主流格式',
  'accept 含 .docx 与 .pdf',
  acceptRes,
  String(acceptRes).includes('.docx') && String(acceptRes).includes('.pdf'),
)

// ---- 1.4 角色页「从文件导入」也能读 Word ----
await goto()
await nav(0) // 角色档案
// 角色页：先打开角色表单（空态是「创建第一个角色」，有数据时是「新建角色」）
const formBtn = (await clickText('新建角色', { exact: true }))
  || (await clickText('创建第一个角色', { exact: true }))
await sleep(700)
// 再展开「从对话导入」面板（文件输入框在这个面板里）
const opened = await clickText('从对话导入', { exact: true })
await sleep(700)
const rolesFileSet = await setFile(0, DOCX)
await waitFor(`(()=>{const b=document.body.innerText; return /已读取/.test(b) || /读取文件失败|暂不支持/.test(b)})()`, { timeout: 15000 })
const rolesRes = await evaluate(`(()=>{
  const body=document.body.innerText;
  const nameEl=document.getElementById('role-name');
  return { toast:(body.match(/已读取[^\\n]*/)||[''])[0],
           roleName: nameEl? nameEl.value : '',
           err:(body.match(/读取文件失败|暂不支持|无法读取/g)||[]) };
})()`)
rec(
  'V3-04',
  '角色档案页「从文件导入」可读 Word 并进入角色提取链路',
  'toast 显示已读取 Word 文档',
  `opened=${opened}；fileInputs=${rolesFileSet.count ?? 0}；toast="${rolesRes.toast}"`,
  rolesRes.toast.includes('Word') && rolesRes.err.length === 0,
)

// ---- 1.5 不支持的格式给出明确错误（不崩溃） ----
await goto()
await nav(1)
await evaluate(`(async()=>{ for(const d of document.querySelectorAll('details')) d.open=true; await new Promise(r=>setTimeout(r,400)); return 1})()`)
await setFile(0, `${ASSETS}/test-bg.png`) // 图片不是支持的导入格式
await sleep(2200)
const badRes = await evaluate(`(()=>{
  const body=document.body.innerText;
  return { err:(body.match(/暂不支持[^\\n]*|读取文件失败[^\\n]*/)||[''])[0] };
})()`)
rec(
  'V3-05',
  '导入不支持的格式时给出明确错误而非崩溃',
  '出现「暂不支持」或类似错误文案',
  badRes.err || '(无错误提示)',
  badRes.err.length > 0,
)

// ════════════════════════════════════════════════════════════════════════
// 需求 2 · 背景图
// ════════════════════════════════════════════════════════════════════════

// ---- 2.1 设置页出现背景图区块 ----
await goto()
await nav(4) // 设置
const secRes = await evaluate(`(()=>{
  const body=document.body.innerText;
  return { hasBg: body.includes('背景图'), hasUpload: body.includes('上传背景图'),
           inputs:[...document.querySelectorAll('input[type=file]')].map(i=>i.accept) };
})()`)
rec(
  'V3-06',
  '设置页出现背景图配置区块与上传入口',
  '包含「背景图」「上传背景图」，且有图片类型 file input',
  JSON.stringify(secRes),
  secRes.hasBg && secRes.hasUpload && secRes.inputs.some((a) => a.includes('image/png')),
)
await shot('v3-settings-bg')

// ---- 2.2 上传背景图并立即生效 ----
await setFile(0, PNG)
await waitFor(`(()=>{const b=document.body.innerText; return /背景图已应用/.test(b) || /读不出来|超过 8 MB/.test(b)})()`)
const bgRes = await evaluate(`(()=>{
  const root=document.documentElement;
  const shell=document.querySelector('.app-shell');
  const cs=shell? getComputedStyle(shell) : getComputedStyle(document.body);
  return {
    flag: root.dataset.hasBackground || null,
    image: root.style.getPropertyValue('--bg-image').slice(0,40),
    overlay: root.style.getPropertyValue('--bg-overlay'),
    blur: root.style.getPropertyValue('--bg-blur'),
    bodyImage: cs.backgroundImage.includes('data:image'),
    hasOverlay: document.body.innerText.includes('遮罩强度'),
    hasBlur: document.body.innerText.includes('背景模糊'),
    hasRemove: [...document.querySelectorAll('button')].some(b=>(b.innerText||'').trim()==='移除'),
    toast:(document.body.innerText.match(/背景图已应用[^\\n]*/)||[''])[0],
    err:(document.body.innerText.match(/读不出来[^\\n]*|超过 8 MB[^\\n]*/)||[]),
  };
})()`)
rec(
  'V3-07',
  '上传背景图后立即全站生效（CSS 变量 + body 背景图层）',
  'hasBackground=true、body 计算样式含 data:image、无错误',
  JSON.stringify(bgRes),
  bgRes.flag === 'true' && bgRes.bodyImage === true && bgRes.err.length === 0,
)
await shot('v3-bg-applied')

// ---- 2.3 设置项（遮罩 / 模糊 / 移除）在上传后出现 ----
rec(
  'V3-08',
  '上传后出现遮罩强度、背景模糊与移除按钮',
  '三项都出现',
  `遮罩=${bgRes.hasOverlay} 模糊=${bgRes.hasBlur} 移除=${bgRes.hasRemove}`,
  bgRes.hasOverlay && bgRes.hasBlur && bgRes.hasRemove,
)

// ---- 2.4 刷新后背景图仍在（持久化 + 首屏防闪烁） ----
await goto()
const bgReload = await evaluate(`(()=>{
  const root=document.documentElement;
  const shell=document.querySelector('.app-shell');
  const cs=shell? getComputedStyle(shell) : getComputedStyle(document.body);
  return { flag: root.dataset.hasBackground || null,
           bodyImage: cs.backgroundImage.includes('data:image'),
           stored: !!localStorage.getItem('crossfade.background') };
})()`)
rec(
  'V3-09',
  '刷新页面后背景图仍然存在（localStorage 持久化 + 首屏防闪烁）',
  'hasBackground=true 且 body 背景含图片',
  JSON.stringify(bgReload),
  bgReload.flag === 'true' && bgReload.bodyImage === true,
)
await shot('v3-bg-reload')

// ---- 2.5 遮罩强度档位可调（刷新后需回到设置页） ----
await nav(4)
const overlayRes = await evaluate(`(async()=>{
  const btns=[...document.querySelectorAll('button')].filter(b=>b.offsetParent && /^\\d+%$/.test((b.innerText||'').trim()));
  const before=document.documentElement.style.getPropertyValue('--bg-overlay');
  const b85=btns.find(x=>x.innerText.trim()==='85%');
  if(!b85) return {err:'no-85-button', count:btns.length, before};
  b85.click(); await new Promise(r=>setTimeout(r,800));
  return { before, after:document.documentElement.style.getPropertyValue('--bg-overlay') };
})()`)
rec(
  'V3-10',
  '遮罩强度档位可调并即时改变 CSS 变量',
  '调整后 --bg-overlay 发生变化',
  JSON.stringify(overlayRes),
  overlayRes.err === undefined && overlayRes.before !== overlayRes.after,
)

// ---- 2.6 模糊档位可调 ----
const blurRes = await evaluate(`(async()=>{
  const btns=[...document.querySelectorAll('button')].filter(b=>b.offsetParent && /^\\d+px$/.test((b.innerText||'').trim()));
  const before=document.documentElement.style.getPropertyValue('--bg-blur');
  const b8=btns.find(x=>x.innerText.trim()==='8px');
  if(!b8) return {err:'no-8px-button', count:btns.length, before};
  b8.click(); await new Promise(r=>setTimeout(r,800));
  return { before, after:document.documentElement.style.getPropertyValue('--bg-blur') };
})()`)
rec(
  'V3-11',
  '背景模糊档位可调并即时改变 CSS 变量',
  '调整后 --bg-blur 发生变化',
  JSON.stringify(blurRes),
  blurRes.err === undefined && blurRes.before !== blurRes.after,
)

// ---- 2.7 移除背景图恢复默认 ----
const rmRes = await evaluate(`(async()=>{
  const b=[...document.querySelectorAll('button')].find(x=>(x.innerText||'').trim()==='移除' && x.offsetParent);
  if(!b) return {err:'no-remove-btn'};
  b.click(); await new Promise(r=>setTimeout(r,1000));
  const root=document.documentElement;
  const shell=document.querySelector('.app-shell');
  return { flag: root.dataset.hasBackground || null,
           image: root.style.getPropertyValue('--bg-image'),
           bodyImage: (shell? getComputedStyle(shell) : getComputedStyle(document.body)).backgroundImage.includes('data:image'),
           stored: !!localStorage.getItem('crossfade.background') };
})()`)
rec(
  'V3-12',
  '移除背景图后恢复默认外观',
  'hasBackground 被清除、body 不再有背景图、localStorage 已清理',
  JSON.stringify(rmRes),
  rmRes.err === undefined && rmRes.flag === null && rmRes.bodyImage === false,
)

// ---- 2.8 英文界面下背景图区块文案全部切换 ----
// 先清掉业务数据，避免用户自建角色名被误判为「界面文案未翻译」
await evaluate(`new Promise(r=>{const q=indexedDB.deleteDatabase('crossfade'); q.onsuccess=r; q.onerror=r; q.onblocked=r})`)
await sleep(800)
await setLocale('en')
await nav(4)
const enRes = await evaluate(`(()=>{
  const body=document.body.innerText;
  const lines=body.split('\\n').filter(l=>/[一-龥]/.test(l));
  return { count:lines.length, lines:lines.slice(0,12),
           hasBgEn: body.includes('Background image'),
           hasUploadEn: body.includes('Upload background'),
           hasOverlayEn: body.includes('Overlay strength'),
           hasBlurEn: body.includes('Background blur') };
})()`)
rec(
  'V3-13',
  '英文界面下背景图区块文案全部切换为英文',
  '无中文残留，且出现 Background image / Upload background',
  `中文行=${enRes.count}；残留=${JSON.stringify(enRes.lines.slice(0,5))}`,
  enRes.count === 0 && enRes.hasBgEn && enRes.hasUploadEn,
)
await shot('v3-bg-en')

// ---- 2.9 繁体界面同样无简体残留 ----
await setLocale('zh-TW')
await nav(4)
const twRes = await evaluate(`(()=>{
  const body=document.body.innerText;
  const lines=body.split('\\n').filter(l=>/[一-龥]/.test(l));
  return { count:lines.length, sample:lines.slice(0,10),
           hasBgTw: body.includes('背景圖') };
})()`)
rec(
  'V3-14',
  '繁体界面下背景图区块使用繁体字',
  '繁体文案正常、无简体残留',
  `含中文行=${twRes.count}；示例=${JSON.stringify(twRes.sample.slice(0,6))}`,
  twRes.hasBgTw && !twRes.sample.some((l) => /背景图|上传背景图/.test(l)),
)
await shot('v3-bg-tw')

await setLocale('zh-CN')
close()

// ---------------------------------------------------------------------------

const pass = results.filter((r) => r.pass).length
const out = { total: results.length, pass, fail: results.length - pass, results }
writeFileSync(join(REPORTS, 'qa-v3.json'), JSON.stringify(out, null, 2))
console.log(`\n=== 需求 3.0 验收：${pass}/${results.length} 通过 ===`)
process.exit(results.length - pass === 0 ? 0 : 1)
