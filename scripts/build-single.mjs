/**
 * 单文件打包脚本
 *
 * 把 vite 构建产物（dist/index.html + assets/*.js + assets/*.css）
 * 内联成单个 HTML 文件，双击即可打开使用。
 *
 * 用法：npm run build:single
 * 产物：dist/crossfade.html
 */

import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const distDir = join(root, 'dist')
const assetsDir = join(distDir, 'assets')

if (!existsSync(join(distDir, 'index.html'))) {
  console.error('找不到 dist/index.html，请先运行 npm run build')
  process.exit(1)
}

let html = readFileSync(join(distDir, 'index.html'), 'utf8')

const assetFiles = readdirSync(assetsDir)
const jsFile = assetFiles.find((f) => f.endsWith('.js'))
const cssFile = assetFiles.find((f) => f.endsWith('.css'))

if (!jsFile || !cssFile) {
  console.error('在 dist/assets 里找不到 js 或 css 文件')
  process.exit(1)
}

const js = readFileSync(join(assetsDir, jsFile), 'utf8')
const css = readFileSync(join(assetsDir, cssFile), 'utf8')

/**
 * 内联脚本里的 `</script>` 会被浏览器误判为标签结束，
 * 必须转义。这是单文件打包最常见的坑。
 */
const safeJs = js.replace(/<\/script/gi, '<\\/script')

// 内联 CSS
html = html.replace(
  /<link[^>]*rel="stylesheet"[^>]*>/i,
  () => `<style>\n${css}\n</style>`,
)

// 内联 JS（用函数形式避免 $ 被当作替换占位符）
html = html.replace(
  /<script[^>]*type="module"[^>]*src="[^"]*"[^>]*><\/script>/i,
  () => `<script type="module">\n${safeJs}\n</script>`,
)

// 图标内联成 data URI，避免 file:// 下找不到
const faviconPath = join(root, 'public', 'favicon.svg')
if (existsSync(faviconPath)) {
  const svg = readFileSync(faviconPath, 'utf8')
  const dataUri = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`
  html = html.replace(
    /<link[^>]*rel="icon"[^>]*>/i,
    () => `<link rel="icon" type="image/svg+xml" href="${dataUri}" />`,
  )
}

const outPath = join(distDir, 'crossfade.html')
writeFileSync(outPath, html, 'utf8')

const sizeKb = (Buffer.byteLength(html, 'utf8') / 1024).toFixed(0)
console.log(`单文件已生成：dist/crossfade.html（${sizeKb} KB）`)

// 自检：确认没有残留的外部引用
const leftovers = html.match(/(?:src|href)="(?:\/|\.\/)?assets\/[^"]*"/g)
if (leftovers) {
  console.error('警告：仍有未内联的外部资源引用：', leftovers)
  process.exit(1)
}
console.log('自检通过：无外部资源依赖')
