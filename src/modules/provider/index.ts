/**
 * MOD-01 · 模型接入层
 *
 * 依据：《叠影-开发交接文档-v3.0》
 * - 6.2 MOD-01 职责：封装不同服务商调用；参数默认值、超时、重试、流式开关；
 *   错误归一化为 ERR 码。不理解业务语义。
 * - 10.1 模型调用参数
 * - 13 错误码 ERR-002 / ERR-003 / ERR-004
 *
 * 约束：不引入 SDK 硬依赖，用 fetch 直连，兼容 OpenAI 协议
 * （DeepSeek / Claude 兼容网关 / Ollama）。
 */
import { fixed, translate, zh, type Locale } from '../../shared/i18n'

/**
 * 调用用途：决定温度、token 上限与超时。
 *
 * distill / extractRole 为改进需求 1.0 新增（需求 3、需求 4）。
 */
export type CallKind =
  | 'enhance'
  | 'handoff'
  | 'extract'
  | 'suggest'
  | 'distill'
  | 'extractRole'

/** 输出长度档位 */
export type LengthTier = 'concise' | 'standard' | 'full'

/** 模型配置（用户自带 Key） */
export interface ProviderConfig {
  /** 服务商预设名，仅用于展示 */
  providerName: string
  /** OpenAI 兼容的 base URL，如 https://api.deepseek.com/v1 */
  baseUrl: string
  /** API Key（本地加密存储，绝不上传） */
  apiKey: string
  /** 模型标识，如 deepseek-chat */
  modelId: string
  /** 展示名 */
  modelName: string
  /** 是否支持 response_format: json_object */
  supportsJsonMode: boolean
}

/** 单次调用请求 */
export interface ChatRequest {
  kind: CallKind
  systemPrompt: string
  userMessage: string
  lengthTier?: LengthTier
  /** 覆盖默认温度 */
  temperature?: number
  /** 覆盖默认 max_tokens */
  maxTokens?: number
}

/** 单次调用结果（成功） */
export interface ChatResult {
  /** 模型返回的原始文本（预期是 JSON 字符串） */
  rawText: string
  /** 本次耗时（毫秒） */
  durationMs: number
  /** 实际使用的模型标识 */
  modelId: string
}

/** 调用失败（已归一化为 ERR 码） */
export interface ChatFailure {
  ok: false
  /** ERR-002 超时 / ERR-003 调用失败 / ERR-007 未配置 */
  code: 'ERR-002' | 'ERR-003' | 'ERR-007' | 'ERR-008'
  /** 面向用户的提示语 */
  message: string
  /** 技术细节，仅用于诊断，不展示给用户 */
  detail: string
}

export type ChatOutcome =
  | ({ ok: true } & ChatResult)
  | ChatFailure

// ---------------------------------------------------------------------------
// 参数默认值（文档 10.1）
// ---------------------------------------------------------------------------

/** 超时（毫秒）：增强 15 秒，交接单 25 秒 */
const TIMEOUT_MS: Record<CallKind, number> = {
  enhance: 15_000,
  handoff: 25_000,
  extract: 25_000,
  suggest: 15_000,
  distill: 25_000,
  extractRole: 25_000,
}

/** 温度：增强需多样性，交接需稳定 */
const TEMPERATURE: Record<CallKind, number> = {
  enhance: 0.4,
  handoff: 0.2,
  extract: 0.2,
  suggest: 0.2,
  // 蒸馏与提取都需要稳定可复现的结果
  distill: 0.2,
  extractRole: 0.2,
}

/** max_tokens 与长度档位联动（文档 10.1） */
const MAX_TOKENS: Record<CallKind, Record<LengthTier, number>> = {
  enhance: { concise: 800, standard: 1500, full: 3000 },
  handoff: { concise: 1200, standard: 2000, full: 3500 },
  extract: { concise: 800, standard: 1500, full: 2000 },
  suggest: { concise: 300, standard: 500, full: 800 },
  distill: { concise: 600, standard: 1000, full: 1500 },
  extractRole: { concise: 600, standard: 1000, full: 1500 },
}

/** 网络类错误重试次数（文档 10.1） */
const NETWORK_RETRIES = 2

// ---------------------------------------------------------------------------
// 服务商预设
// ---------------------------------------------------------------------------

export const PROVIDER_PRESETS: Array<
  Omit<ProviderConfig, 'apiKey'> & { hint: string }
> = [
  {
    providerName: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    modelId: 'deepseek-chat',
    modelName: 'DeepSeek Chat',
    supportsJsonMode: true,
    hint: fixed('国内可直连，性价比高'),
  },
  {
    providerName: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    modelId: 'gpt-4o-mini',
    modelName: 'GPT-4o mini',
    supportsJsonMode: true,
    hint: fixed('需要可访问的网络环境'),
  },
  {
    providerName: fixed('Ollama 本地'),
    baseUrl: 'http://localhost:11434/v1',
    modelId: 'qwen2.5:7b',
    modelName: fixed('Qwen2.5 7B（本地）'),
    supportsJsonMode: false,
    hint: fixed('完全离线，数据不出本机'),
  },
  {
    providerName: fixed('自定义 OpenAI 兼容'),
    baseUrl: '',
    modelId: '',
    modelName: fixed('自定义模型'),
    supportsJsonMode: true,
    hint: fixed('填写任何兼容 OpenAI 协议的地址'),
  },
]

// ---------------------------------------------------------------------------
// 内部工具
// ---------------------------------------------------------------------------

/** 去掉 base URL 末尾的斜杠 */
function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, '')
}

/** 带超时的 fetch */
async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)

  try {
    return await fetch(url, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

/** 判断是否值得重试的网络类错误 */
function isRetryableNetworkError(error: unknown): boolean {
  if (error instanceof Error) {
    // 主动超时由我们自己的 AbortController 触发，不重试（超时已归一化为 ERR-002）
    if (error.name === 'AbortError') return false
    // fetch 失败（DNS、连接拒绝、断网）
    if (error.name === 'TypeError') return true
  }
  return false
}

/** 提取错误信息文本 */
function describeError(error: unknown): string {
  if (error instanceof Error) return `${error.name}: ${error.message}`
  return String(error)
}

// ---------------------------------------------------------------------------
// 主入口
// ---------------------------------------------------------------------------

/**
 * 调用模型。
 *
 * 错误归一化：
 * - ERR-007 未配置模型
 * - ERR-002 超时
 * - ERR-008 网络中断（重试耗尽后）
 * - ERR-003 模型服务不可用（HTTP 错误等）
 *
 * 注意：本函数不做 JSON 解析与 schema 校验 —— 那是 MOD-05 生成域的职责。
 */
export async function callModel(
  config: ProviderConfig | null,
  request: ChatRequest,
): Promise<ChatOutcome> {
  // ---- 配置校验 ----
  if (!config || !config.baseUrl || !config.modelId) {
    return {
      ok: false,
      code: 'ERR-007',
      message: fixed('尚未配置模型，去设置'),
      detail: fixed('config 为空或缺少 baseUrl / modelId'),
    }
  }

  // Ollama 本地通常不需要 Key，其他服务商需要
  const isLocal = normalizeBaseUrl(config.baseUrl).includes('localhost')
  if (!config.apiKey && !isLocal) {
    return {
      ok: false,
      code: 'ERR-007',
      message: fixed('尚未配置模型，去设置'),
      detail: fixed('缺少 API Key'),
    }
  }

  const tier = request.lengthTier ?? 'standard'
  const timeoutMs = TIMEOUT_MS[request.kind]
  const temperature = request.temperature ?? TEMPERATURE[request.kind]
  const maxTokens = request.maxTokens ?? MAX_TOKENS[request.kind][tier]

  const url = `${normalizeBaseUrl(config.baseUrl)}/chat/completions`

  const body: Record<string, unknown> = {
    model: config.modelId,
    messages: [
      { role: 'system', content: request.systemPrompt },
      { role: 'user', content: request.userMessage },
    ],
    temperature,
    max_tokens: maxTokens,
    stream: false,
  }

  // provider 支持时启用 JSON 模式（文档 10.1）
  if (config.supportsJsonMode) {
    body.response_format = { type: 'json_object' }
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  }
  if (config.apiKey) {
    headers.Authorization = `Bearer ${config.apiKey}`
  }

  const startedAt = Date.now()
  let lastError: unknown = null

  // ---- 网络类错误重试（最多 NETWORK_RETRIES 次）----
  for (let attempt = 0; attempt <= NETWORK_RETRIES; attempt++) {
    try {
      const response = await fetchWithTimeout(
        url,
        { method: 'POST', headers, body: JSON.stringify(body) },
        timeoutMs,
      )

      // HTTP 错误：5xx 视为服务不可用（ERR-003），4xx 直接失败不重试
      if (!response.ok) {
        const errorBody = await response.text().catch(() => '')
        const detail = `HTTP ${response.status} ${response.statusText} ${errorBody.slice(0, 300)}`

        if (response.status >= 500 && attempt < NETWORK_RETRIES) {
          lastError = new Error(detail)
          continue
        }

        return {
          ok: false,
          code: 'ERR-003',
          message: fixed('模型服务暂时不可用，请稍后重试'),
          detail,
        }
      }

      // ---- 解析响应体 ----
      const data: unknown = await response.json()
      const rawText = extractContent(data)

      if (rawText === null) {
        return {
          ok: false,
          code: 'ERR-003',
          message: fixed('模型服务暂时不可用，请稍后重试'),
          detail: fixed('响应体缺少 choices[0].message.content'),
        }
      }

      return {
        ok: true,
        rawText,
        durationMs: Date.now() - startedAt,
        modelId: config.modelId,
      }
    } catch (error) {
      lastError = error

      // 超时：归一化为 ERR-002，不重试
      if (error instanceof Error && error.name === 'AbortError') {
        return {
          ok: false,
          code: 'ERR-002',
          message: fixed('生成超时（15 秒），可重试或缩短需求描述'),
          detail: fixed('等待模型响应超时'),
        }
      }

      // 可重试的网络错误
      if (isRetryableNetworkError(error) && attempt < NETWORK_RETRIES) {
        continue
      }

      // 重试耗尽：区分「连不上」和「服务报错」
      if (isRetryableNetworkError(error)) {
        return {
          ok: false,
          code: 'ERR-008',
          message: fixed('连接中断，输入内容已保留'),
          detail: describeError(error),
        }
      }

      return {
        ok: false,
        code: 'ERR-003',
        message: fixed('模型服务暂时不可用，请稍后重试'),
        detail: describeError(error),
      }
    }
  }

  // 理论上不会走到这里（循环内都会 return），兜底
  return {
    ok: false,
    code: 'ERR-003',
    message: fixed('模型服务暂时不可用，请稍后重试'),
    detail: describeError(lastError),
  }
}

/**
 * 从 OpenAI 兼容响应体里取出文本内容。
 * 兼容 content 为字符串或数组（部分网关返回分段）两种形态。
 */
function extractContent(data: unknown): string | null {
  if (typeof data !== 'object' || data === null) return null

  const choices = (data as { choices?: unknown }).choices
  if (!Array.isArray(choices) || choices.length === 0) return null

  const first = choices[0] as { message?: { content?: unknown } }
  const content = first?.message?.content

  if (typeof content === 'string') return content

  // 分段数组形态
  if (Array.isArray(content)) {
    const parts = content
      .map((part: unknown) => {
        if (typeof part === 'string') return part
        if (typeof part === 'object' && part !== null) {
          const text = (part as { text?: unknown }).text
          if (typeof text === 'string') return text
        }
        return ''
      })
      .filter(Boolean)
    return parts.length > 0 ? parts.join('') : null
  }

  return null
}

/**
 * 连通性测试（设置页「测试连接」按钮用）。
 * 发一条极短请求，确认 Key 与地址可用。
 */
export async function testConnection(
  config: ProviderConfig,
  /** 界面语言：决定测试结果与错误详情的措辞 */
  locale: Locale = 'zh-CN',
): Promise<{ ok: true; message: string } | { ok: false; message: string }> {
  const outcome = await callModel(config, {
    kind: 'suggest',
    systemPrompt: zh('你只回复 JSON。'),
    userMessage: zh('回复 {"ok":true}'),
    maxTokens: 20,
  })

  if (outcome.ok) {
    return {
      ok: true,
      message: translate(locale, '连接成功，模型 {model} 可用', {
        model: config.modelId,
      }),
    }
  }
  return {
    ok: false,
    message: translate(locale, '{message}（{detail}）', {
      message: translate(locale, outcome.message),
      detail: translate(locale, outcome.detail),
    }),
  }
}
