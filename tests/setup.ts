/**
 * 测试环境准备。
 *
 * 我们用 Node 自带的测试运行器（node:test），它在命令行里跑，
 * 没有浏览器，所以没有 IndexedDB。
 *
 * fake-indexeddb 是纯 JS 的模拟实现，装上它 Dexie 就能在命令行里工作。
 * 必须在任何 db 模块被导入之前执行。
 */
import 'fake-indexeddb/auto'
