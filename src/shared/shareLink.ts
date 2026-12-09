/**
 * AI 平台分享链接识别
 *
 * 背景：主流 AI 平台都提供「分享对话」功能，生成公开链接。
 * 调研确认支持该功能的平台（2026-12）：
 *
 * | 平台 | 分享链接格式 | 页面渲染 | 浏览器端可抓取 |
 * |---|---|---|---|
 * | ChatGPT | chatgpt.com/share/{uuid} | 客户端 | 否 |
 * | Claude | claude.ai/share/{uuid} | 客户端 | 否 |
 * | Gemini | g.co/gemini/share/{id} | 客户端 | 否 |
 * | DeepSeek | chat.deepseek.com/share/{id} | 客户端 | 否 |
 * | Kimi | www.kimi.com/share/{uuid} | 客户端 | 否 |
 * | 豆包 | www.doubao.com/thread/{id} | 客户端 | 否 |
 * | 通义千问 | qianwen.my.cn/share/chat/{id} | 客户端 | 否 |
 * | 文心一言 | mr.baidu.com/r/{id} | 客户端 | 否 |
 * | 腾讯元宝 | 元宝分享页 | 客户端 | 否 |
 * | 讯飞星火 | 星火分享页 | 客户端 | 否 |
 * | 智谱清言 | 清言分享页 | 客户端 | 否 |
 *
 * ── 为什么不能直接抓取 ──────────────────────────────────────────────
 * 1. 上述平台均未返回 Access-Control-Allow-Origin 响应头，
 *    浏览器端 fetch 会被 CORS 策略拦截。
 * 2. 分享页是客户端渲染（CSR），初始 HTML 里不含对话正文，
 *    即使绕过 CORS 也拿不到内容。
 * 3. 本项目架构硬约束为「不引入任何后端服务」，无法做服务端代理。
 *
 * 因此本模块的职责是：
 * - 识别链接属于哪个平台（给出准确的获取引导）
 * - 校验链接格式是否正确（提前拦截无效链接）
 * - 明确告知用户需要自行粘贴内容，不做虚假承诺
 */

/** 平台标识 */
export type PlatformId =
  | 'chatgpt'
  | 'claude'
  | 'gemini'
  | 'deepseek'
  | 'kimi'
  | 'doubao'
  | 'qianwen'
  | 'wenxin'
  | 'yuanbao'
  | 'xinghuo'
  | 'zhipu'
  | 'unknown'

/** 单个平台的识别规则 */
export interface PlatformRule {
  id: PlatformId
  /** 展示名 */
  name: string
  /** 地区 */
  region: 'domestic' | 'overseas'
  /** 匹配链接的域名（含路径前缀） */
  hostPatterns: RegExp[]
  /** 链接格式示例，用于界面提示 */
  example: string
  /** 获取分享链接的步骤 */
  howToShare: string
}

/** 平台规则表 */
export const PLATFORM_RULES: PlatformRule[] = [
  {
    id: 'deepseek',
    name: 'DeepSeek',
    region: 'domestic',
    hostPatterns: [/^https?:\/\/chat\.deepseek\.com\/share\//i],
    example: 'https://chat.deepseek.com/share/i3e7eiiu35a0fit1wl',
    howToShare: '对话页右上角「分享」→ 复制链接',
  },
  {
    id: 'kimi',
    name: 'Kimi',
    region: 'domestic',
    hostPatterns: [/^https?:\/\/(www\.)?kimi\.com\/share\//i],
    example: 'https://www.kimi.com/share/1a0fd54a-ce02-885e-8000-0000846051f8',
    howToShare: '对话页「分享」图标 → 复制链接',
  },
  {
    id: 'doubao',
    name: '豆包',
    region: 'domestic',
    hostPatterns: [/^https?:\/\/(www\.)?doubao\.com\/thread\//i],
    example: 'https://www.doubao.com/thread/xwxJLF6kYpPZDDBnr',
    howToShare: '对话页「分享」图标 → 复制链接',
  },
  {
    id: 'qianwen',
    name: '通义千问',
    region: 'domestic',
    hostPatterns: [/^https?:\/\/(www\.)?qianwen\.my\.cn\/share\/chat\//i],
    example: 'https://qianwen.my.cn/share/chat/d5f7798b535046b996c3078c09d20947',
    howToShare: '对话页「分享」图标 → 复制链接',
  },
  {
    id: 'wenxin',
    name: '文心一言',
    region: 'domestic',
    hostPatterns: [/^https?:\/\/mr\.baidu\.com\/r\//i],
    example: 'https://mr.baidu.com/r/23Rb8kHpSKs',
    howToShare: '对话页「分享」图标 → 复制链接',
  },
  {
    id: 'chatgpt',
    name: 'ChatGPT',
    region: 'overseas',
    hostPatterns: [
      /^https?:\/\/chatgpt\.com\/share\//i,
      /^https?:\/\/chat\.openai\.com\/share\//i,
    ],
    example: 'https://chatgpt.com/share/693df0fb-ab38-800f-83b2-96f4cc74826b',
    howToShare: '对话页右上角「分享」→ 创建链接 → 复制',
  },
  {
    id: 'claude',
    name: 'Claude',
    region: 'overseas',
    hostPatterns: [/^https?:\/\/(www\.)?claude\.ai\/share\//i],
    example: 'https://claude.ai/share/xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx',
    howToShare: '对话页右上角「分享」→ 复制链接',
  },
  {
    id: 'gemini',
    name: 'Gemini',
    region: 'overseas',
    hostPatterns: [
      /^https?:\/\/g\.co\/gemini\/share\//i,
      /^https?:\/\/gemini\.google\.com\/share\//i,
    ],
    example: 'https://g.co/gemini/share/abcxyz',
    howToShare: '对话页「分享」图标 → 创建链接 → 复制',
  },
]

/** 识别结果 */
export interface LinkDetection {
  /** 是否为可识别的分享链接 */
  recognized: boolean
  /** 平台规则，未识别时为 null */
  platform: PlatformRule | null
  /** 面向用户的说明 */
  message: string
  /** 是否需要用户手动粘贴内容（当前所有平台都是） */
  requiresManualPaste: boolean
}

/**
 * 识别一段文本里的分享链接。
 *
 * 支持直接传入链接，也支持从一段话里提取第一个 http(s) 链接。
 *
 * @param input 用户输入的链接或包含链接的文本
 */
export function detectShareLink(input: string): LinkDetection {
  const text = input.trim()

  if (!text) {
    return {
      recognized: false,
      platform: null,
      message: '请粘贴分享链接',
      requiresManualPaste: true,
    }
  }

  // 提取第一个 http(s) 链接
  const urlMatch = text.match(/https?:\/\/[^\s"'<>]+/i)
  if (!urlMatch) {
    return {
      recognized: false,
      platform: null,
      message: '未识别到链接，请粘贴完整的分享链接（以 http 开头）',
      requiresManualPaste: true,
    }
  }

  const url = urlMatch[0]

  for (const rule of PLATFORM_RULES) {
    if (rule.hostPatterns.some((p) => p.test(url))) {
      return {
        recognized: true,
        platform: rule,
        message: `已识别为 ${rule.name} 分享链接`,
        requiresManualPaste: true,
      }
    }
  }

  return {
    recognized: false,
    platform: null,
    message:
      '暂不支持该平台的分享链接。可改用复制粘贴，或粘贴到「对话内容」框中',
    requiresManualPaste: true,
  }
}

/** 列出所有支持的平台名，用于界面展示 */
export function listSupportedPlatforms(): string[] {
  return PLATFORM_RULES.map((r) => r.name)
}

/**
 * 统一的说明文案：解释为什么需要手动粘贴。
 * 界面上必须展示，避免让用户误以为可以直接抓取。
 */
export const MANUAL_PASTE_NOTICE =
  '各平台的分享页都需要登录状态或禁止跨域读取，无法直接抓取。请打开分享链接，全选复制对话内容后粘贴到下方。'
