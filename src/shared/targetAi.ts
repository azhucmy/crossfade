/**
 * 目标 AI 预设清单
 *
 * 依据：《crossfade 改进需求 1.0》需求 6：
 * 「目标 AI 应当有备选项，请你预先设定好国内外各大主流 AI」
 *
 * 用途：交接单页的「目标 AI」下拉选项。
 * 这只是给用户填写的名称标签，用于提示语与埋点，不涉及调用。
 */
import { fixed } from './i18n'

/** 地区分组 */
export type AiRegion = 'domestic' | 'overseas'

/** 单个预设 */
export interface TargetAiPreset {
  /** 展示名 */
  name: string
  /** 所属地区 */
  region: AiRegion
}

/** 地区展示名 */
export const REGION_LABEL: Record<AiRegion, string> = {
  domestic: fixed('国内'),
  overseas: fixed('海外'),
}

/**
 * 国内外主流 AI 预设。
 * 顺序即下拉框中的展示顺序，组内按常用度排列。
 */
export const TARGET_AI_PRESETS: TargetAiPreset[] = [
  // ---- 国内 ----
  { name: 'DeepSeek', region: 'domestic' },
  { name: fixed('豆包'), region: 'domestic' },
  { name: 'Kimi', region: 'domestic' },
  { name: fixed('通义千问'), region: 'domestic' },
  { name: fixed('文心一言'), region: 'domestic' },
  { name: fixed('智谱清言'), region: 'domestic' },
  { name: fixed('腾讯元宝'), region: 'domestic' },
  { name: fixed('讯飞星火'), region: 'domestic' },
  { name: 'MiniMax', region: 'domestic' },
  { name: fixed('阶跃AI'), region: 'domestic' },

  // ---- 海外 ----
  { name: 'ChatGPT', region: 'overseas' },
  { name: 'Claude', region: 'overseas' },
  { name: 'Gemini', region: 'overseas' },
  { name: 'Grok', region: 'overseas' },
  { name: 'Copilot', region: 'overseas' },
  { name: 'Perplexity', region: 'overseas' },
  { name: 'Mistral', region: 'overseas' },
]

/** 按地区分组，便于下拉框用 optgroup 展示 */
export function groupPresetsByRegion(): Record<AiRegion, TargetAiPreset[]> {
  return {
    domestic: TARGET_AI_PRESETS.filter((p) => p.region === 'domestic'),
    overseas: TARGET_AI_PRESETS.filter((p) => p.region === 'overseas'),
  }
}

/** 自定义选项的哨兵值：选中它时显示自由输入框 */
export const CUSTOM_TARGET_AI = '__custom__'
