/**
 * 分享链接识别测试
 *
 * 验证：
 * - 各平台分享链接格式能被正确识别
 * - 无效链接与不支持的平台被正确拒绝
 * - 从一段文本中能提取链接
 * - 明确声明需要手动粘贴（不做虚假承诺）
 */

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  detectShareLink,
  listSupportedPlatforms,
  MANUAL_PASTE_NOTICE,
  PLATFORM_RULES,
} from '../../src/shared/shareLink'

describe('分享链接识别 · 真实平台格式', () => {
  const cases: Array<[string, string]> = [
    ['https://chat.deepseek.com/share/i3e7eiiu35a0fit1wl', 'DeepSeek'],
    ['https://www.kimi.com/share/1a0fd54a-ce02-885e-8000-0000846051f8', 'Kimi'],
    ['https://www.doubao.com/thread/xwxJLF6kYpPZDDBnr', '豆包'],
    [
      'https://qianwen.my.cn/share/chat/d5f7798b535046b996c3078c09d20947',
      '通义千问',
    ],
    ['https://mr.baidu.com/r/23Rb8kHpSKs', '文心一言'],
    ['https://chatgpt.com/share/693df0fb-ab38-800f-83b2-96f4cc74826b', 'ChatGPT'],
    ['https://claude.ai/share/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', 'Claude'],
    ['https://g.co/gemini/share/abcxyz', 'Gemini'],
  ]

  for (const [url, expected] of cases) {
    it(`识别 ${expected}`, () => {
      const r = detectShareLink(url)
      assert.equal(r.recognized, true, `${url} 应被识别`)
      assert.equal(r.platform?.name, expected)
    })
  }
})

describe('分享链接识别 · 边界情况', () => {
  it('空输入给出提示', () => {
    const r = detectShareLink('')
    assert.equal(r.recognized, false)
    assert.ok(r.message.includes('请粘贴'))
  })

  it('纯文本无链接被拒绝', () => {
    const r = detectShareLink('这是一段普通文字')
    assert.equal(r.recognized, false)
    assert.ok(r.message.includes('未识别到链接'))
  })

  it('不支持的平台被拒绝并给出替代方案', () => {
    const r = detectShareLink('https://example.com/chat/123')
    assert.equal(r.recognized, false)
    assert.ok(r.message.includes('暂不支持'))
  })

  it('从一段话里提取链接', () => {
    const r = detectShareLink(
      '我分享给你 https://chat.deepseek.com/share/abc123 你看看',
    )
    assert.equal(r.recognized, true)
    assert.equal(r.platform?.name, 'DeepSeek')
  })

  it('http 协议也能识别', () => {
    const r = detectShareLink('http://chat.deepseek.com/share/abc')
    assert.equal(r.recognized, true)
  })

  it('域名相似但不同平台不会被误判', () => {
    // 伪造的相似域名不应通过
    const r = detectShareLink('https://chat.deepseek.com.evil.com/share/x')
    assert.equal(r.recognized, false)
  })

  it('路径不含 share 的同域名链接不识别', () => {
    const r = detectShareLink('https://chat.deepseek.com/a/chat/s/abc')
    assert.equal(r.recognized, false)
  })

  it('大小写不敏感', () => {
    const r = detectShareLink('HTTPS://CHAT.DEEPSEEK.COM/SHARE/ABC')
    assert.equal(r.recognized, true)
  })
})

describe('分享链接识别 · 诚实性约束', () => {
  it('所有平台都标记为需要手动粘贴', () => {
    for (const rule of PLATFORM_RULES) {
      const r = detectShareLink(rule.example)
      assert.equal(
        r.requiresManualPaste,
        true,
        `${rule.name} 必须标记为需手动粘贴`,
      )
    }
  })

  it('说明文案解释了为什么不能直接抓取', () => {
    assert.ok(MANUAL_PASTE_NOTICE.includes('跨域'))
    assert.ok(MANUAL_PASTE_NOTICE.includes('复制'))
  })

  it('每个平台都提供了获取步骤', () => {
    for (const rule of PLATFORM_RULES) {
      assert.ok(rule.howToShare.length > 0, `${rule.name} 缺少获取步骤`)
      assert.ok(rule.example.startsWith('http'), `${rule.name} 缺少示例链接`)
    }
  })

  it('每个平台的示例链接都能被自己识别', () => {
    for (const rule of PLATFORM_RULES) {
      const r = detectShareLink(rule.example)
      assert.equal(r.recognized, true, `${rule.name} 的示例链接无法被识别`)
      assert.equal(r.platform?.id, rule.id)
    }
  })
})

describe('分享链接识别 · 覆盖度', () => {
  it('覆盖国内外主流平台', () => {
    const names = listSupportedPlatforms()
    for (const expected of [
      'DeepSeek',
      'Kimi',
      '豆包',
      '通义千问',
      'ChatGPT',
      'Claude',
      'Gemini',
    ]) {
      assert.ok(names.includes(expected), `缺少 ${expected}`)
    }
  })

  it('规则表无重复平台 id', () => {
    const ids = PLATFORM_RULES.map((r) => r.id)
    assert.equal(new Set(ids).size, ids.length)
  })

  it('规则表覆盖国内与海外两类', () => {
    const regions = new Set(PLATFORM_RULES.map((r) => r.region))
    assert.ok(regions.has('domestic'))
    assert.ok(regions.has('overseas'))
  })
})
