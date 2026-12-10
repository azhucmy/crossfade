/**
 * i18n 覆盖率守护测试
 *
 * 背景：改进需求 2.0 之后，用户要求「语言改了，所有文字都要跟着变」。
 * 光靠人肉检查迟早会漏，所以这里用自动化手段兜底：
 *
 * 1. 键完整性：源码里每一个 t('…') / translate(…) / fixed('…') 的键，
 *    都必须能在词典里找到（否则切到英文/繁体时该文案会退回简体）
 * 2. 漏网检测：界面相关源码里不应出现「没走 i18n 的中文」
 *    （这是「切到英文还有中文」的根因）
 *
 * 约定：
 * - fixed('…') = 这是 i18n 键字面量，稍后由 t() 翻译 → **必须在词典中**
 * - zh('…')    = 这是故意保留中文的提示词原文，不翻译 → 不必在词典中
 *
 * 少数文件的中文是合法的 —— 它们本身就是送给模型的提示词，或仅用于内部
 * 诊断的结构校验消息。这类文件在 ALLOW_CHINESE_FILES 中显式列出。
 */

import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { DICTIONARY, LOCALE_OPTIONS, translate } from '../../src/shared/i18n'

/** 允许出现中文原文的文件及原因 */
const ALLOW_CHINESE_FILES: Record<string, string> = {
  'src/shared/i18n.tsx': '词典本身，中文即键',
  'src/prompts/index.ts': '送给模型的系统提示词，不进界面',
  'src/modules/role/distill.ts': '送给模型的蒸馏提示词，不进界面',
  'src/modules/role/merge.ts': '送给模型的融入提示词，不进界面',
  'src/shared/summaryPrompt.ts': '三语提示词原文（含繁体段），不进界面',
  'src/modules/terminology/index.ts': '术语锁定块，送进模型提示词，不进界面',
  'src/schemas/index.ts': 'Zod 结构校验消息，仅用于内部诊断，不直接展示',
}

/** 会被扫描的源码目录 */
const SCAN_DIRS = ['src']
const SCAN_EXT = ['.ts', '.tsx']

/**
 * i18n 调用的字符串实参。
 *
 * 形如 t('…') / translate(locale, '…') / fixed('…') / zh('…')。
 *
 * 用正则而非完整解析器，原因有三：
 * 1. i18n 调用可能跨行、可能嵌在模板字符串里，正则已足够覆盖
 * 2. 我们只关心「紧跟调用括号的那个字符串字面量」，不需要完整 AST
 * 3. 避免依赖解析器版本差异，守护测试要长期稳定
 */
const I18N_ARG_RE =
  /\b(t|translate|fixed|zh)\(\s*(?:[A-Za-z_$][\w$]*\s*,\s*)?(['"`])((?:\\.|(?!\2)[^\\])*)\2/g

/**
 * zh() 包裹的数组字面量。
 *
 * 用于「中文关键词表」这类必须保持中文的内部数据
 * （例如识别用户「简短 / 详细」等表达的匹配词）。
 */
const I18N_ARRAY_RE = /\bzh\(\[[\s\S]*?\]\)/g

/**
 * 含中文的正则字面量。
 *
 * 例如 /(?:有限公司|集团|科技)/g —— 这是检测用的模式，不是界面文案，
 * 不应参与翻译。
 */
const CN_REGEX_LITERAL_RE = /\/[^\/\n]*[\u4e00-\u9fa5][^\/\n]*\/[gimsuy]*/g

/** 递归收集源码文件 */
function collectFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) {
      collectFiles(full, out)
    } else if (SCAN_EXT.some((ext) => entry.endsWith(ext))) {
      out.push(full.replace(/\\/g, '/'))
    }
  }
  return out
}

/** 去掉块注释与行注释（保留换行，行号不变） */
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    // 行注释：排除 URL（// 前面是冒号）与字符串（// 前面是引号）
    .replace(/(^|[^:'"/])\/\/[^\n]*/g, (m) => m.replace(/[^\n]/g, ' '))
}

/**
 * 抹掉所有 i18n 调用的实参（连同函数名一起抹掉）。
 *
 * 抹掉之后，剩下的中文才是「漏走 i18n」的漏网之鱼；
 * 同时 JSX 文本（<p>中文</p>）仍会被逐行检查覆盖到。
 */
function blankI18nArgs(src: string): string {
  const chars = src.split('')
  const blank = (from: number, to: number) => {
    for (let i = from; i < to && i < chars.length; i += 1) {
      if (chars[i] !== '\n') chars[i] = ' '
    }
  }
  for (const re of [I18N_ARG_RE, I18N_ARRAY_RE, CN_REGEX_LITERAL_RE]) {
    const g = new RegExp(re.source, 'g')
    let m: RegExpExecArray | null
    while ((m = g.exec(src)) !== null) blank(m.index, m.index + m[0].length)
  }
  return chars.join('')
}

/** 收集源码里所有 i18n 键（t / translate / fixed），zh 不计入 */
function collectUsedKeys(src: string): string[] {
  const keys: string[] = []
  const re = new RegExp(I18N_ARG_RE.source, 'g')
  let m: RegExpExecArray | null
  while ((m = re.exec(src)) !== null) {
    const fn = m[1]
    if (fn === 'zh') continue
    keys.push(m[3])
  }
  return keys
}

/** 找出包含中文的行（用于报告） */
function findChineseLines(src: string): Array<{ line: number; text: string }> {
  const out: Array<{ line: number; text: string }> = []
  src.split('\n').forEach((text, idx) => {
    if (/[一-龥]/.test(text)) {
      out.push({ line: idx + 1, text: text.trim() })
    }
  })
  return out
}

// ---------------------------------------------------------------------------

describe('i18n · 词典完整性', () => {
  const files = SCAN_DIRS.flatMap((d) => collectFiles(d))

  it('词典里没有任何重复键（重复会导致后者覆盖前者）', () => {
    const source = readFileSync('src/shared/i18n.tsx', 'utf8')
    const block = source.slice(
      source.indexOf('const DICT: Record<string, Translation> = {'),
      source.indexOf('/** 字典表（对外只读） */'),
    )
    const keys = [...block.matchAll(/^\s{2}(?:'([^']+)'|([^\s'{][^'{\n]*?))\s*:\s*\{/gm)].map(
      (m) => m[1] ?? m[2],
    )
    const seen = new Set<string>()
    const dups: string[] = []
    for (const k of keys) {
      if (seen.has(k)) dups.push(k)
      seen.add(k)
    }
    assert.deepEqual(dups, [], `词典存在重复键：${dups.join('、')}`)
  })

  it('每条译文都有繁体与英文两种', () => {
    for (const [key, entry] of Object.entries(DICTIONARY)) {
      assert.ok(entry['zh-TW']?.length, `缺少繁体译文：${key}`)
      assert.ok(entry.en?.length, `缺少英文译文：${key}`)
    }
  })

  it('源码里用到的每个 i18n 键都能在词典里找到', () => {
    const missing: string[] = []
    for (const file of files) {
      if (file === 'src/shared/i18n.tsx') continue
      const src = readFileSync(file, 'utf8')
      for (const key of collectUsedKeys(src)) {
        if (!DICTIONARY[key]) missing.push(`${file} → ${key}`)
      }
    }
    assert.deepEqual(missing, [], `以下文案缺少翻译：\n${missing.join('\n')}`)
  })

  it('界面源码里没有漏走 i18n 的中文文案', () => {
    const offenders: string[] = []
    for (const file of files) {
      if (ALLOW_CHINESE_FILES[file]) continue
      const raw = readFileSync(file, 'utf8')
      // 先剥注释，再抹掉已走 i18n 的实参，剩下的中文就是漏网的
      const cleaned = blankI18nArgs(stripComments(raw))
      for (const hit of findChineseLines(cleaned)) {
        offenders.push(`${file}:${hit.line}  ${hit.text}`)
      }
    }
    assert.deepEqual(
      offenders,
      [],
      `以下中文没有走 i18n，请改用 t('…')：\n${offenders.join('\n')}`,
    )
  })

  it('繁体与英文译文确实不是简体中文', () => {
    // 抽查若干关键文案，确保不是「直接复制简体」
    const probes = ['角色档案', '设置', '交接单', '导入', '保存', '删除']
    for (const key of probes) {
      const entry = DICTIONARY[key]
      assert.ok(entry, `词典缺少 ${key}`)
      assert.notEqual(entry.en, key, `${key} 的英文译文仍是简体`)
    }
  })

  it('白名单文件都是「不进界面」的提示词或诊断信息', () => {
    // 白名单是守护测试的豁免口子，必须显式写明原因，且不得包含界面组件
    for (const [file, reason] of Object.entries(ALLOW_CHINESE_FILES)) {
      assert.ok(reason.length > 4, `${file} 的豁免理由过于简略`)
      assert.ok(
        !file.includes('/pages/') && !file.includes('/app/'),
        `${file} 属于界面层，不应豁免`,
      )
    }
  })
})

// ---------------------------------------------------------------------------

describe('i18n · 翻译函数行为', () => {
  it('简体中文直接返回原文，无需查表', () => {
    assert.equal(translate('zh-CN', '角色档案'), '角色档案')
    assert.equal(translate('zh-CN', '未收录的文案'), '未收录的文案')
  })

  it('繁体与英文返回译文', () => {
    assert.equal(translate('zh-TW', '角色档案'), '角色檔案')
    assert.equal(translate('en', '角色档案'), 'Role Profiles')
  })

  it('缺失译文时回退到简体原文，不会出现空字符串', () => {
    const out = translate('en', '这是一条没有译文的文案')
    assert.equal(out, '这是一条没有译文的文案')
    assert.ok(out.length > 0)
  })

  it('占位符会被正确替换', () => {
    assert.equal(
      translate('en', '已读取 {file}（{type}，{n} 字）', {
        file: 'a.txt',
        type: 'Plain text',
        n: 12,
      }),
      'Read a.txt (Plain text, 12 characters)',
    )
    assert.equal(
      translate('zh-CN', '已读取 {file}（{type}，{n} 字）', {
        file: 'a.txt',
        type: '纯文本',
        n: 12,
      }),
      '已读取 a.txt（纯文本，12 字）',
    )
  })

  it('三种语言都提供选项', () => {
    assert.deepEqual(
      LOCALE_OPTIONS.map((o) => o.value),
      ['zh-CN', 'zh-TW', 'en'],
    )
  })
})
