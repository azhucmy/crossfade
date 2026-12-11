/**
 * 跨平台单元测试入口
 *
 * 背景：Node 20 的 `node --test` **不支持 glob 位置参数**（该能力在 Node 21.7 /
 * 22.6 才加入，且没有回合到 20.x）。而 npm script 里的 "tests/unit/*.test.ts"
 * 带引号，shell 不会展开，Node 20 会把它当成字面路径并报：
 *   Could not find '...\tests\unit\*.test.ts'
 * 于是 CI 的 Node 20 矩阵必然失败，而 Node 22 通过。
 *
 * 这里在 Node 侧把测试文件列展开出来，再以**显式文件路径**调用 --test，
 * Node 20 / 22 / 24 行为完全一致，且与原先的隔离（每个文件独立子进程）保持不变。
 *
 * 用法：npm test
 */

import { readdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const testDir = join(root, 'tests', 'unit')

const files = readdirSync(testDir)
  .filter((f) => f.endsWith('.test.ts'))
  .sort()
  .map((f) => join(testDir, f))

if (files.length === 0) {
  console.error(`[run-tests] 在 ${testDir} 下没有找到 *.test.ts`)
  process.exit(1)
}

// 优先用绝对 file:// 定位 tsx loader，避免依赖当前工作目录
let tsx = 'tsx'
try {
  tsx = import.meta.resolve('tsx')
} catch {
  // Node < 20.6 没有 import.meta.resolve，退回裸包名由 Node 按 cwd 解析
}

const result = spawnSync(
  process.execPath,
  ['--import', tsx, '--test', ...files],
  { stdio: 'inherit', cwd: root },
)

if (result.error) {
  console.error('[run-tests] 启动测试进程失败：', result.error)
  process.exit(1)
}

process.exit(result.status ?? 1)
