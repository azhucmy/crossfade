/**
 * 运行时 i18n 验证脚本
 *
 * 用 CDP 驱动无头 Edge，真实渲染单文件产物，分别切换到
 * 简体中文 / 繁体中文 / 英文，提取界面可见文本并检查是否有
 * 「该语言下不该出现的中文」残留。
 *
 * 用法：node scripts/verify-i18n-runtime.mjs [baseUrl]
 */

const BASE = process.argv[2] ?? 'http://127.0.0.1:8899/crossfade.html'
const CDP = 'http://127.0.0.1:9222'

/** 需要逐页巡检的页面（通过点击导航切换） */
const PAGES = ['roles', 'import', 'enhance', 'handoff', 'settings']

/**
 * 简体特有字集合（这些字在繁体中文里写法不同）。
 * 用于检测「切到繁体后仍残留简体」。
 */
const SIMPLIFIED_ONLY = new Set(
  ('这为义个开发选语汇总进创删认确数据显隐压缩详简适检验试错误败责传输边达运过还远连递迁阵陈险预领额风飞饭马鱼鸟齐龙学电难题类颜页车轮转红级线组织结绝统绿编缘网罗书买乱亚产亿从们价会体儿关养单卖卫厂厅双变号后听员团园图圆场坏块声处备头奖妇宝实审写宽寻寿将层属岁币师带广应废异张强归当录怀态战户执扩扫扬护报拟挂挡挤挥损换摄摆摇敌断无旧时术机杀杂权条来极构标栏树样桥梦检楼欢残气汉汤沟没泪洁济涂涛温满滚灭灯灵灾炼烦烧热营爱独猪现疗疯监盘盖碍礼种积称稳穷竞笔筑筛签紧纯纲纳纵纷纸纹终绍绕绘给络继续维综缀罚职联聪肃肠肤肾肿胆胜胶脉脑脚脱腾艰艳艺节苏荡药获蓝虑虫补袭装见观规视觉触计订讨让训议记讲许论访证评识诉诊词译诗诚话诞询该说请诸读课谁调谈谋谢谱贝负财贤货质贫购贯贴贵贷贸费贺资赋赏赔赖赚赛赞赠赵跃践踪躯车轨轮软轰轴轻载较辅辆辈辉输迟适逊遗邓邮郑邻酱酿采释针钉钟钢钥铃铅铜银铺链销锁锅键镇镜长门闪闭问闯闲间闷闹闻阁阅阶阴阳际陆隐雾静顶项顺须频颗饮饰饱饼馆驾骑骗鲁鲜鸡鸭鸿鹅鹏鹤麦黄齿龄').split(''),
)

/** 任一汉字（用于英文界面检查） */
const CJK = /[\u4e00-\u9fa5]/

/** 建立 CDP 连接 */
async function connect(url) {
  const res = await fetch(
    `${CDP}/json/new?${encodeURIComponent(url)}`,
    { method: 'PUT' },
  )
  const target = await res.json()
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    ws.onopen = resolve
    ws.onerror = reject
  })

  let id = 0
  const pending = new Map()
  const events = new Map()
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data)
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id)
      pending.delete(msg.id)
      if (msg.error) reject(new Error(JSON.stringify(msg.error)))
      else resolve(msg.result)
    } else if (msg.method && events.has(msg.method)) {
      for (const fn of events.get(msg.method)) fn(msg.params)
    }
  }

  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const mid = ++id
      pending.set(mid, { resolve, reject })
      ws.send(JSON.stringify({ id: mid, method, params }))
    })

  const once = (method) =>
    new Promise((resolve) => {
      const list = events.get(method) ?? []
      const fn = (p) => {
        events.set(method, (events.get(method) ?? []).filter((f) => f !== fn))
        resolve(p)
      }
      list.push(fn)
      events.set(method, list)
    })

  return { send, once, close: () => ws.close() }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** 在页面里执行表达式并取回结果 */
async function evaluate(send, expression) {
  const r = await send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
  })
  return r.result?.value
}

async function main() {
  const { send, once, close } = await connect('about:blank')
  await send('Page.enable')
  await send('Runtime.enable')
  // 桌面宽度：侧边导航在 lg 断点以上才可见
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  })

  const results = []

  for (const locale of ['zh-CN', 'zh-TW', 'en']) {
    // 设置语言并重载
    await send('Page.navigate', { url: BASE })
    await once('Page.loadEventFired')
    await sleep(1500)
    await evaluate(
      send,
      `localStorage.setItem('crossfade.locale', ${JSON.stringify(locale)})`,
    )
    await send('Page.reload')
    await once('Page.loadEventFired')
    await sleep(1200)

    // 逐页巡检：点击导航项，收集可见文本
    const perPage = []
    for (const [idx, page] of PAGES.entries()) {
      // 导航按钮顺序固定（NAV 常量），按索引点击，避免文案随语言变化导致匹配失败
      const clicked = await evaluate(
        send,
        `(() => {
          const btns = [...document.querySelectorAll('aside button[data-nav]')];
          const btn = btns[${idx}];
          if (!btn) return false;
          btn.click();
          return true;
        })()`,
      )
      await sleep(500)
      const text = await evaluate(send, 'document.body.innerText')
      const lines = (text || '').split('\n').filter((l) => l.trim())
      // 繁体：只找简体特有字；英文：找任意汉字
      const cn =
        locale === 'zh-TW'
          ? lines.filter((l) => [...l].some((ch) => SIMPLIFIED_ONLY.has(ch)))
          : lines.filter((l) => CJK.test(l))
      perPage.push({ page, clicked, cnLines: cn, totalLines: lines.length })
    }

    results.push({ locale, perPage })
  }

  close()

  // ---- 输出报告 ----
  let totalIssues = 0
  for (const r of results) {
    console.log(`\n===== ${r.locale} =====`)
    for (const p of r.perPage) {
      if (!p.clicked) {
        console.log(`  ⚠ ${p.page}: 导航按钮未找到`)
        totalIssues += 1
        continue
      }
      if (r.locale === 'zh-CN') {
        // 简体：中文是正常的，只报告页面没渲染出来
        if (p.totalLines === 0) {
          console.log(`  ⚠ ${p.page}: 页面没有任何文本，可能未渲染`)
          totalIssues += 1
        } else {
          console.log(`  ✓ ${p.page}: ${p.totalLines} 行文本（正常）`)
        }
        continue
      }
      if (p.cnLines.length === 0) {
        console.log(`  ✓ ${p.page}: 无残留（${p.totalLines} 行文本）`)
      } else {
        totalIssues += p.cnLines.length
        const label = r.locale === 'zh-TW' ? '简体残留' : '中文残留'
        console.log(`  ✗ ${p.page}: ${p.cnLines.length} 行${label}`)
        for (const l of p.cnLines.slice(0, 10)) console.log(`      ${l.trim()}`)
      }
    }
  }

  console.log(`\n合计残留行数：${totalIssues}`)
  process.exit(totalIssues > 0 ? 1 : 0)
}

main().catch((e) => {
  console.error('验证脚本出错：', e)
  process.exit(2)
})
