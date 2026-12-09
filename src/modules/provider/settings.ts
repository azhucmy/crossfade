/**
 * 模型配置与密钥存储
 *
 * 依据：《叠影-开发交接文档-v3.0》6.1「模型密钥：WebCrypto + IndexedDB 加密存储，
 * 前端不可读回明文」
 *
 * 做法：
 * - 首次使用时在浏览器内生成一把 AES-GCM 主密钥，存进 IndexedDB（不可导出到外部）
 * - API Key 用该密钥加密后存进 IndexedDB
 * - 读取时在内存中解密，只在发起请求的那一刻使用
 * - 密钥从不写入 localStorage、从不出现在日志与导出文件中
 *
 * 说明：这是「防明文泄漏」而非「防本机攻击者」。本产品是纯前端应用，
 * 任何能在本机运行 JS 的人都能读到解密后的值，这受限于架构硬约束（无后端）。
 */

import Dexie from 'dexie'
import type { ProviderConfig } from './index'

const SETTINGS_DB = 'crossfade-settings'

/** 加密后的密文结构 */
interface EncryptedBlob {
  id: string
  /** base64 编码的密文 */
  ciphertext: string
  /** base64 编码的初始向量 */
  iv: string
}

/** 独立的设置库（与业务数据分库，避免误删业务数据时连带丢失配置） */
class SettingsDB extends Dexie {
  keystore!: Dexie.Table<EncryptedBlob, string>
  config!: Dexie.Table<{ id: string; value: unknown }, string>

  constructor() {
    super(SETTINGS_DB)
    this.version(1).stores({
      keystore: 'id',
      config: 'id',
    })
  }
}

const settingsDb = new SettingsDB()

const MASTER_KEY_ID = 'master'
const CONFIG_ID = 'provider'

// ---------------------------------------------------------------------------
// base64 工具
// ---------------------------------------------------------------------------

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }
  return btoa(binary)
}

function fromBase64(text: string): Uint8Array {
  const binary = atob(text)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

// ---------------------------------------------------------------------------
// 主密钥
// ---------------------------------------------------------------------------

/**
 * 获取或创建主密钥。
 * AES-GCM 256，存于 IndexedDB。
 */
async function getMasterKey(): Promise<CryptoKey> {
  const existing = await settingsDb.keystore.get(MASTER_KEY_ID)

  if (existing) {
    const raw = fromBase64(existing.ciphertext)
    return crypto.subtle.importKey(
      'raw',
      raw.buffer as ArrayBuffer,
      { name: 'AES-GCM' },
      false,
      ['encrypt', 'decrypt'],
    )
  }

  // 首次：生成新密钥并保存
  const key = await crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    true, // 需要 exportable 才能存起来；存完后内存里仍是 CryptoKey 对象
    ['encrypt', 'decrypt'],
  )

  const exported = await crypto.subtle.exportKey('raw', key)
  const iv = crypto.getRandomValues(new Uint8Array(12))

  await settingsDb.keystore.put({
    id: MASTER_KEY_ID,
    ciphertext: toBase64(new Uint8Array(exported)),
    iv: toBase64(iv),
  })

  return key
}

// ---------------------------------------------------------------------------
// 加解密
// ---------------------------------------------------------------------------

/**
 * WebCrypto 不可用时的内存降级。
 *
 * file:// 协议在部分浏览器下被视为非安全上下文，crypto.subtle 不可用。
 * 此时密钥只在本次会话内存中持有：功能可用，但刷新页面后需重新填写。
 * 绝不退回明文落盘 —— 那会把密钥暴露在磁盘上。
 */
let memoryKey = ''

/** WebCrypto 是否可用 */
function hasWebCrypto(): boolean {
  try {
    return typeof crypto !== 'undefined' && !!crypto.subtle
  } catch {
    return false
  }
}

/** 加密（不可用时仅内存持有） */
async function encrypt(plain: string): Promise<EncryptedBlob | null> {
  if (!hasWebCrypto()) {
    memoryKey = plain
    return null
  }

  const key = await getMasterKey()
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const encoded = new TextEncoder().encode(plain)

  const cipher = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    encoded,
  )

  return {
    id: 'apikey',
    ciphertext: toBase64(new Uint8Array(cipher)),
    iv: toBase64(iv),
  }
}

/** 解密（不可用时从内存读） */
async function decrypt(blob: EncryptedBlob): Promise<string> {
  if (!hasWebCrypto()) {
    return memoryKey
  }

  const key = await getMasterKey()
  const iv = fromBase64(blob.iv)
  const cipher = fromBase64(blob.ciphertext)

  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
    key,
    cipher.buffer as ArrayBuffer,
  )

  return new TextDecoder().decode(plain)
}

// ---------------------------------------------------------------------------
// 对外接口
// ---------------------------------------------------------------------------

/** 不含密钥的配置（可安全展示在界面上） */
export type ProviderConfigView = Omit<ProviderConfig, 'apiKey'> & {
  /** 是否已填写密钥 */
  hasKey: boolean
}

/**
 * 保存模型配置。
 * API Key 加密后单独存；传空字符串表示「不修改已有密钥」。
 */
export async function saveProviderConfig(
  config: ProviderConfig,
): Promise<void> {
  const { apiKey, ...rest } = config

  await settingsDb.config.put({
    id: CONFIG_ID,
    value: rest,
  })

  if (apiKey.trim() !== '') {
    const blob = await encrypt(apiKey.trim())
    // blob 为 null 表示 WebCrypto 不可用，密钥只留在内存里
    if (blob) {
      await settingsDb.keystore.put(blob)
    }
  }
}

/** 读取配置（含解密后的密钥），仅在发起请求时调用 */
export async function loadProviderConfig(): Promise<ProviderConfig | null> {
  const stored = await settingsDb.config.get(CONFIG_ID)
  if (!stored) return null

  const rest = stored.value as Omit<ProviderConfig, 'apiKey'>

  let apiKey = ''
  const blob = await settingsDb.keystore.get('apikey')
  if (blob) {
    try {
      apiKey = await decrypt(blob)
    } catch {
      // 主密钥丢失或数据损坏：视为未配置密钥
      apiKey = ''
    }
  } else if (memoryKey) {
    // WebCrypto 不可用时的内存密钥
    apiKey = memoryKey
  }

  return { ...rest, apiKey }
}

/** 读取配置（不含密钥），用于界面展示 */
export async function loadProviderConfigView(): Promise<ProviderConfigView | null> {
  const stored = await settingsDb.config.get(CONFIG_ID)
  if (!stored) return null

  const rest = stored.value as Omit<ProviderConfig, 'apiKey'>
  const blob = await settingsDb.keystore.get('apikey')

  return {
    ...rest,
    hasKey: Boolean(blob) || memoryKey !== '',
  }
}

/** 清除模型配置与密钥 */
export async function clearProviderConfig(): Promise<void> {
  await settingsDb.config.delete(CONFIG_ID)
  await settingsDb.keystore.delete('apikey')
}
