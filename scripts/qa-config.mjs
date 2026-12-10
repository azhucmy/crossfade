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
 * 拼报告输出路径。
 *
 * @param {string} name 文件名
 * @returns {string} 绝对路径
 */
export function reportPath(name) {
  return join(REPORTS, name)
}
