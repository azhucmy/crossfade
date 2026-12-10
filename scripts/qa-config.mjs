/**
 * QA 脚本共享配置
 *
 * 所有验收脚本（qa-*.mjs / verify-i18n-runtime.mjs）都从这里取路径，
 * 保证「换一台机器 clone 下来就能跑」，不出现任何写死的本机绝对路径。
 *
 * 全部路径都可用环境变量覆盖：
 *   CROSSFADE_CDP        CDP 调试端口地址   默认 http://127.0.0.1:9333
 *   CROSSFADE_APP_URL    被测页面地址       默认 http://127.0.0.1:8899/crossfade.html
 *   CROSSFADE_QA_OUT     截图输出目录       默认 <仓库根>/.qa-shots
 *   CROSSFADE_QA_REPORTS 报告输出目录       默认 <仓库根>/.qa-reports
 *   CROSSFADE_QA_ASSETS  测试素材目录       默认 <仓库根>/.qa-assets
 *
 * 用法（另开一个终端）：
 *   cd dist && python -m http.server 8899
 *   msedge --headless=new --remote-debugging-port=9333
 *   node scripts/qa-v4.mjs
 */

import { mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** 仓库根目录（本文件位于 <root>/scripts/ 下） */
export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/** CDP 调试端口 */
export const CDP = process.env.CROSSFADE_CDP ?? 'http://127.0.0.1:9333'

/** 被测页面地址 */
export const APP = process.env.CROSSFADE_APP_URL ?? 'http://127.0.0.1:8899/crossfade.html'

/** 截图输出目录 */
export const OUT = process.env.CROSSFADE_QA_OUT ?? join(ROOT, '.qa-shots')

/** 报告输出目录 */
export const REPORTS = process.env.CROSSFADE_QA_REPORTS ?? join(ROOT, '.qa-reports')

/** 测试素材目录（qa-fixtures.mjs 生成） */
export const ASSETS = process.env.CROSSFADE_QA_ASSETS ?? join(ROOT, '.qa-assets')

for (const dir of [OUT, REPORTS, ASSETS]) {
  mkdirSync(dir, { recursive: true })
}

/** 休眠 */
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * 在应用页面内切换界面语言并重载。
 *
 * 必须先 goto 到应用页面：**about:blank 是不透明源**，在那里写 localStorage
 * 会抛 SecurityError —— 而 CDP 的 evaluate 只把异常放进 exceptionDetails，
 * 调用方若不检查就完全感知不到。结果是应用沿用上一次运行残留的语言，
 * 后续所有「按中文文案找元素」的断言成片假失败。
 *
 * @param {(expr: string) => Promise<unknown>} ev
 * @param {() => Promise<void>} goto 导航到应用页面
 * @param {string} locale zh-CN / zh-TW / en
 */
export async function switchLocale(ev, goto, locale) {
  await goto()
  await ev(`localStorage.setItem('crossfade.locale', ${JSON.stringify(locale)})`)
  await goto()
  const got = await ev(`localStorage.getItem('crossfade.locale')`)
  if (got !== locale) {
    throw new Error(
      `切换界面语言失败：期望 ${locale}，实际 ${JSON.stringify(got)}`,
    )
  }
}

/**
 * 等待应用挂载完成。
 *
 * 固定 sleep 在连续跑多个脚本时不够用 —— 浏览器刚被唤起、标签页刚打开时，
 * React 还没挂载完，导航按钮还不存在，后续断言会成片假失败。
 * 这里改成轮询「侧栏导航是否就绪」，就绪即返回。
 *
 * @param {(expr: string) => Promise<unknown>} ev Runtime.evaluate 包装
 * @param {number} timeoutMs 最长等待
 * @returns {Promise<boolean>} 是否在超时前就绪
 */
export async function waitReady(ev, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const ok = await ev(
        `!!document.querySelector('aside button[data-nav]') && document.querySelectorAll('aside button[data-nav]').length >= 5`,
      )
      if (ok) return true
    } catch {
      /* 页面还没起来，继续等 */
    }
    await sleep(200)
  }
  return false
}

/**
 * 拼报告输出路径。
 *
 * @param {string} name 文件名
 * @returns {string} 绝对路径
 */
export function reportPath(name) {
  return join(REPORTS, name)
}
