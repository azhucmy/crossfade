/**
 * 国际化（i18n）
 *
 * 依据：《crossfade 改进需求 2.0》需求 2：
 * 设置中新增语言选项，可选简体中文、繁体中文、英文。
 *
 * ── 设计要点 ──────────────────────────────────────────────
 * 以「简体中文原文」作为文案键：
 * - 简体中文：直接返回原文，无需查表，零维护成本
 * - 繁体中文 / English：查 DICT 拿到译文
 *
 * 这样做的好处是新增文案时不可能「忘记加翻译」——
 * tests/unit/i18n-coverage.test.ts 会扫描全部源码，
 * 发现未走 t() 的中文文案、或缺失的译文时直接让测试失败。
 *
 * 键中可用 {name} 形式的占位符，调用时通过第二个参数传值：
 *   t('已读取 {file}（{n} 字）', { file: 'a.txt', n: 120 })
 *
 * 繁简通过独立译文实现，而非字符串替换，避免专业术语转换出错。
 */

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'

/** 支持的语言 */
export type Locale = 'zh-CN' | 'zh-TW' | 'en'

/** 语言选项（设置页用） */
export const LOCALE_OPTIONS: Array<{ value: Locale; label: string }> = [
  { value: 'zh-CN', label: fixed('简体中文') },
  { value: 'zh-TW', label: fixed('繁體中文') },
  { value: 'en', label: fixed('English') },
]

const STORAGE_KEY = 'crossfade.locale'

/** 单条译文：简体原文为键，繁体与英文为值 */
type Translation = { 'zh-TW': string; en: string }

/**
 * 翻译表。
 *
 * 键 = 简体中文原文；值 = 各语言的译文。
 * 缺少某个键时，translate() 会回退到简体原文（不会白屏或崩溃）。
 */
const DICT: Record<string, Translation> = {
  // ── 品牌与导航 ────────────────────────────────────────────
  叠影: { 'zh-TW': '疊影', en: 'Crossfade' },
  '叠影 Crossfade': { 'zh-TW': '疊影 Crossfade', en: 'Crossfade' },
  '角色驱动的跨 AI 工作台': {
    'zh-TW': '角色驅動的跨 AI 工作台',
    en: 'A role-driven workspace across AIs',
  },
  角色档案: { 'zh-TW': '角色檔案', en: 'Role Profiles' },
  '创建与管理角色': { 'zh-TW': '建立與管理角色', en: 'Create and manage roles' },
  导入: { 'zh-TW': '匯入', en: 'Import' },
  '导入对话并选择用途': {
    'zh-TW': '匯入對話並選擇用途',
    en: 'Import chats and pick a use',
  },
  角色提示词: { 'zh-TW': '角色提示詞', en: 'Role Prompts' },
  '选定角色生成增强提示词': {
    'zh-TW': '選定角色生成增強提示詞',
    en: 'Pick a role, generate a prompt',
  },
  交接单: { 'zh-TW': '交接單', en: 'Handoff' },
  '跨 AI 传递背景': { 'zh-TW': '跨 AI 傳遞背景', en: 'Carry context across AIs' },
  设置: { 'zh-TW': '設定', en: 'Settings' },
  '模型配置与数据': { 'zh-TW': '模型設定與資料', en: 'Model config and data' },
  '导航菜单': { 'zh-TW': '導覽選單', en: 'Navigation menu' },
  '收起侧边栏': { 'zh-TW': '收起側邊欄', en: 'Collapse sidebar' },
  '展开侧边栏': { 'zh-TW': '展開側邊欄', en: 'Expand sidebar' },

  // ── 通用 ─────────────────────────────────────────────────
  '模型已配置': { 'zh-TW': '模型已設定', en: 'Model configured' },
  '尚未配置模型': { 'zh-TW': '尚未設定模型', en: 'No model configured' },
  去设置: { 'zh-TW': '前往設定', en: 'Settings' },
  保存: { 'zh-TW': '儲存', en: 'Save' },
  取消: { 'zh-TW': '取消', en: 'Cancel' },
  复制: { 'zh-TW': '複製', en: 'Copy' },
  导出: { 'zh-TW': '匯出', en: 'Export' },
  删除: { 'zh-TW': '刪除', en: 'Delete' },
  编辑: { 'zh-TW': '編輯', en: 'Edit' },
  确认: { 'zh-TW': '確認', en: 'Confirm' },
  关闭: { 'zh-TW': '關閉', en: 'Close' },
  选填: { 'zh-TW': '選填', en: 'Optional' },
  必填: { 'zh-TW': '必填', en: 'Required' },
  '关闭提示': { 'zh-TW': '關閉提示', en: 'Dismiss notification' },
  '已复制到剪贴板': {
    'zh-TW': '已複製到剪貼簿',
    en: 'Copied to clipboard',
  },
  '打开菜单': { 'zh-TW': '開啟選單', en: 'Open menu' },
  '切换到浅色模式': { 'zh-TW': '切換到淺色模式', en: 'Switch to light mode' },
  '切换到深色模式': { 'zh-TW': '切換到深色模式', en: 'Switch to dark mode' },
  '浅色模式': { 'zh-TW': '淺色模式', en: 'Light mode' },
  '深色模式': { 'zh-TW': '深色模式', en: 'Dark mode' },
  当前角色: { 'zh-TW': '目前角色', en: 'Current role' },
  通用模式: { 'zh-TW': '通用模式', en: 'General mode' },
  '{n} 字': { 'zh-TW': '{n} 字', en: '{n} chars' },
  无: { 'zh-TW': '無', en: 'None' },
  '（无）': { 'zh-TW': '（無）', en: '(none)' },

  // ── 角色档案 ─────────────────────────────────────────────
  '为每个身份建一套偏好，让 AI 第一次见面就知道该怎么跟你说话。': {
    'zh-TW': '為每個身分建一套偏好，讓 AI 第一次見面就知道該怎麼跟你說話。',
    en: 'Give each identity its own preferences, so an AI knows how to talk to you from the first message.',
  },
  新建角色: { 'zh-TW': '新增角色', en: 'New role' },
  '请至少填写其中一项': {
    'zh-TW': '請至少填寫其中一項',
    en: 'Fill in at least one field',
  },
  '角色已保存。未配置模型，暂无法蒸馏': {
    'zh-TW': '角色已儲存。未設定模型，暫無法蒸餾',
    en: 'Role saved. No model configured, so distillation was skipped',
  },
  '角色已保存并完成蒸馏': {
    'zh-TW': '角色已儲存並完成蒸餾',
    en: 'Role saved and distilled',
  },
  蒸馏完成: { 'zh-TW': '蒸餾完成', en: 'Distilled' },
  蒸馏失败: { 'zh-TW': '蒸餾失敗', en: 'Distillation failed' },
  '角色已保存，但蒸馏失败': {
    'zh-TW': '角色已儲存，但蒸餾失敗',
    en: 'Role saved, but distillation failed',
  },
  '请先粘贴或导入对话内容': {
    'zh-TW': '請先貼上或匯入對話內容',
    en: 'Paste or import a conversation first',
  },
  '尚未配置模型，去设置': {
    'zh-TW': '尚未設定模型，前往設定',
    en: 'No model configured. Go to Settings',
  },
  '已提取 {n} 项信息': {
    'zh-TW': '已提取 {n} 項資訊',
    en: 'Extracted {n} field(s)',
  },
  '未从对话中提取到有效信息': {
    'zh-TW': '未從對話中提取到有效資訊',
    en: 'No useful information found in the conversation',
  },
  提取失败: { 'zh-TW': '提取失敗', en: 'Extraction failed' },
  '提取中': { 'zh-TW': '提取中', en: 'Extracting' },
  提取信息: { 'zh-TW': '提取資訊', en: 'Extract fields' },
  '已读取 {file}（{type}，{n} 字）': {
    'zh-TW': '已讀取 {file}（{type}，{n} 字）',
    en: 'Read {file} ({type}, {n} characters)',
  },
  '已导入 {file}（{type}，{n} 字）': {
    'zh-TW': '已匯入 {file}（{type}，{n} 字）',
    en: 'Imported {file} ({type}, {n} characters)',
  },
  '读取文件失败，请改用复制粘贴': {
    'zh-TW': '讀取檔案失敗，請改用複製貼上',
    en: 'Could not read the file. Copy and paste instead',
  },
  '已从总结导入 {n} 项信息': {
    'zh-TW': '已從總結匯入 {n} 項資訊',
    en: 'Imported {n} field(s) from the summary',
  },
  '「{name}」已删除': {
    'zh-TW': '「{name}」已刪除',
    en: '"{name}" deleted',
  },
  '已复制角色（含偏好与术语）': {
    'zh-TW': '已複製角色（含偏好與術語）',
    en: 'Role duplicated (with preferences and terms)',
  },
  '编辑「{name}」': { 'zh-TW': '編輯「{name}」', en: 'Edit "{name}"' },
  未命名: { 'zh-TW': '未命名', en: 'Untitled' },
  未命名角色: { 'zh-TW': '未命名角色', en: 'Untitled role' },
  收起导入: { 'zh-TW': '收起匯入', en: 'Hide import' },
  从对话导入: { 'zh-TW': '從對話匯入', en: 'Import from chat' },
  导入到表单: { 'zh-TW': '匯入到表單', en: 'Fill the form' },
  '或者：粘贴对话原文，让叠影自己提取': {
    'zh-TW': '或者：貼上對話原文，讓疊影自己提取',
    en: 'Or paste the raw conversation and let Crossfade extract it',
  },
  对话内容: { 'zh-TW': '對話內容', en: 'Conversation' },
  '把和 AI 的对话整段粘贴到这里，叠影会调用模型提取角色信息': {
    'zh-TW': '把和 AI 的對話整段貼上到這裡，疊影會呼叫模型提取角色資訊',
    en: 'Paste the whole chat here; Crossfade will call the model to extract the role fields',
  },
  '把和 AI 的对话整段粘贴到这里，叠影会调用模型找出你反复表达的沟通要求': {
    'zh-TW': '把和 AI 的對話整段貼上到這裡，疊影會呼叫模型找出你反覆表達的溝通要求',
    en: 'Paste the whole chat here; Crossfade will call the model to find the rules you keep repeating',
  },
  从文件导入: { 'zh-TW': '從檔案匯入', en: 'Import from file' },
  角色名: { 'zh-TW': '角色名', en: 'Role name' },
  角色定位: { 'zh-TW': '角色定位', en: 'Positioning' },
  '选填。一句话说明「我是谁」，会进入提示词的角色设定段': {
    'zh-TW': '選填。一句話說明「我是誰」，會進入提示詞的角色設定段',
    en: 'Optional. One sentence on "who I am"; it goes into the role section of the prompt',
  },
  交付物格式: { 'zh-TW': '交付物格式', en: 'Deliverable format' },
  角色说明: { 'zh-TW': '角色說明', en: 'Role notes' },
  '选填。你对这个角色的说明、要求、理解，保存时会被蒸馏成详细的角色描述': {
    'zh-TW': '選填。你對這個角色的說明、要求、理解，儲存時會被蒸餾成詳細的角色描述',
    en: 'Optional. Your notes, requirements and understanding of this role; distilled on save',
  },
  '尚未配置模型，保存后无法蒸馏角色信息。': {
    'zh-TW': '尚未設定模型，儲存後無法蒸餾角色資訊。',
    en: 'No model configured, so the role cannot be distilled on save.',
  },
  保存并重新蒸馏: {
    'zh-TW': '儲存並重新蒸餾',
    en: 'Save and re-distill',
  },
  保存并蒸馏: { 'zh-TW': '儲存並蒸餾', en: 'Save and distill' },
  还没有角色: { 'zh-TW': '還沒有角色', en: 'No roles yet' },
  '角色决定 AI 用什么口吻、什么格式跟你说话。创建第一个身份开始吧。': {
    'zh-TW': '角色決定 AI 用什麼口吻、什麼格式跟你說話。建立第一個身分開始吧。',
    en: 'A role decides the tone and format an AI uses with you. Create your first identity to begin.',
  },
  创建第一个角色: { 'zh-TW': '建立第一個角色', en: 'Create the first role' },
  '我的角色（{n}）': { 'zh-TW': '我的角色（{n}）', en: 'My roles ({n})' },
  '点击「设为当前」后，增强页会套用该角色的偏好与蒸馏文本': {
    'zh-TW': '點擊「設為目前」後，增強頁會套用該角色的偏好與蒸餾文字',
    en: 'After "Set as current", the prompt page uses that role’s preferences and distilled text',
  },
  当前: { 'zh-TW': '目前', en: 'Current' },
  已蒸馏: { 'zh-TW': '已蒸餾', en: 'Distilled' },
  未蒸馏: { 'zh-TW': '未蒸餾', en: 'Not distilled' },
  '交付物格式：{v}': {
    'zh-TW': '交付物格式：{v}',
    en: 'Deliverable format: {v}',
  },
  '角色说明：{v}': { 'zh-TW': '角色說明：{v}', en: 'Role notes: {v}' },
  角色核心要领: { 'zh-TW': '角色核心要領', en: 'Role essence' },
  '蒸馏于 {date}': { 'zh-TW': '蒸餾於 {date}', en: 'Distilled on {date}' },
  '使用该角色做提示词增强时，这段内容会作为补充自动注入': {
    'zh-TW': '使用該角色做提示詞增強時，這段內容會作為補充自動注入',
    en: 'When this role generates a prompt, this text is injected as extra context',
  },
  '尚未蒸馏。点「蒸馏」让 AI 提炼这个角色的核心要领。': {
    'zh-TW': '尚未蒸餾。點「蒸餾」讓 AI 提煉這個角色的核心要領。',
    en: 'Not distilled yet. Click "Distill" to have AI extract the essence of this role.',
  },
  设为当前: { 'zh-TW': '設為目前', en: 'Set as current' },
  重新蒸馏: { 'zh-TW': '重新蒸餾', en: 'Re-distill' },
  蒸馏: { 'zh-TW': '蒸餾', en: 'Distill' },
  确认删除: { 'zh-TW': '確認刪除', en: 'Confirm delete' },

  // ── 偏好与待审 ───────────────────────────────────────────
  '偏好与待审': { 'zh-TW': '偏好與待審', en: 'Preferences & review' },
  '全局偏好对所有角色生效；角色偏好只在对应角色下生效，并覆盖同名的全局偏好。': {
    'zh-TW': '全域偏好對所有角色生效；角色偏好只在對應角色下生效，並覆蓋同名的全域偏好。',
    en: 'Global preferences apply to every role; role preferences apply only to that role and override same-named global ones.',
  },
  偏好作用域: { 'zh-TW': '偏好作用域', en: 'Preference scope' },
  全局偏好: { 'zh-TW': '全域偏好', en: 'Global' },
  角色偏好: { 'zh-TW': '角色偏好', en: 'Role' },
  选择角色: { 'zh-TW': '選擇角色', en: 'Choose a role' },
  '选择角色…': { 'zh-TW': '選擇角色…', en: 'Choose a role…' },
  手动添加偏好: { 'zh-TW': '手動新增偏好', en: 'Add a preference' },
  '写一条你希望 AI 始终遵守的沟通要求': {
    'zh-TW': '寫一條你希望 AI 始終遵守的溝通要求',
    en: 'One thing you always want the AI to follow',
  },
  添加: { 'zh-TW': '新增', en: 'Add' },
  强度: { 'zh-TW': '強度', en: 'Strength' },
  '强度影响注入优先级，低于 0.3 建议归档': {
    'zh-TW': '強度影響注入優先級，低於 0.3 建議封存',
    en: 'Strength affects injection priority; below 0.3 consider archiving',
  },
  '请填写偏好内容': { 'zh-TW': '請填寫偏好內容', en: 'Enter a preference' },
  '请先选择归属角色': {
    'zh-TW': '請先選擇歸屬角色',
    en: 'Choose the owning role first',
  },
  偏好已添加: { 'zh-TW': '偏好已新增', en: 'Preference added' },
  '已改写，旧版本保留可回溯': {
    'zh-TW': '已改寫，舊版本保留可回溯',
    en: 'Rewritten; the old version is kept',
  },
  '请先粘贴对话内容': {
    'zh-TW': '請先貼上對話內容',
    en: 'Paste a conversation first',
  },
  抽取失败: { 'zh-TW': '抽取失敗', en: 'Extraction failed' },
  '抽取到 {n} 条候选偏好': {
    'zh-TW': '抽取到 {n} 條候選偏好',
    en: 'Found {n} candidate preference(s)',
  },
  '总结里的偏好都已存在，未新增候选': {
    'zh-TW': '總結裡的偏好都已存在，未新增候選',
    en: 'Those preferences already exist; nothing new was added',
  },
  '已导入 {n} 条候选，请确认后采纳': {
    'zh-TW': '已匯入 {n} 條候選，請確認後採納',
    en: 'Imported {n} candidate(s); confirm them to accept',
  },
  '已采纳并写入偏好库': {
    'zh-TW': '已採納並寫入偏好庫',
    en: 'Accepted and written to the preference library',
  },
  '全局偏好（{n}）': { 'zh-TW': '全域偏好（{n}）', en: 'Global ({n})' },
  '角色偏好（{n}）': { 'zh-TW': '角色偏好（{n}）', en: 'Role ({n})' },
  '改写会生成新版本并保留旧版，随时可回溯': {
    'zh-TW': '改寫會產生新版本並保留舊版，隨時可回溯',
    en: 'Rewriting creates a new version and keeps the old one',
  },
  还没有偏好: { 'zh-TW': '還沒有偏好', en: 'No preferences yet' },
  '全局偏好对所有角色生效。添加第一条，让 AI 记住你的沟通习惯。': {
    'zh-TW': '全域偏好對所有角色生效。新增第一條，讓 AI 記住你的溝通習慣。',
    en: 'Global preferences apply to every role. Add the first one so the AI remembers your style.',
  },
  '这个角色还没有专属偏好。角色偏好会覆盖同名的全局偏好。': {
    'zh-TW': '這個角色還沒有專屬偏好。角色偏好會覆蓋同名的全域偏好。',
    en: 'This role has no preferences yet. Role preferences override same-named global ones.',
  },
  改写偏好内容: { 'zh-TW': '改寫偏好內容', en: 'Rewrite preference' },
  手动: { 'zh-TW': '手動', en: 'Manual' },
  学习: { 'zh-TW': '學習', en: 'Learned' },
  '强度 {v}': { 'zh-TW': '強度 {v}', en: 'Strength {v}' },
  '命中 {n} 次': { 'zh-TW': '命中 {n} 次', en: 'Used {n} times' },
  改写自旧版本: { 'zh-TW': '改寫自舊版本', en: 'Rewritten from an earlier version' },
  '依据：「{v}」': { 'zh-TW': '依據：「{v}」', en: 'Evidence: "{v}"' },
  依据: { 'zh-TW': '依據：', en: 'Evidence: ' },
  上下文: { 'zh-TW': '上下文：', en: 'Context: ' },
  改写: { 'zh-TW': '改寫', en: 'Rewrite' },
  '强度 +0.05': { 'zh-TW': '強度 +0.05', en: 'Strength +0.05' },
  增强: { 'zh-TW': '增強', en: 'Boost' },
  已停用: { 'zh-TW': '已停用', en: 'Disabled' },
  停用: { 'zh-TW': '停用', en: 'Disable' },
  已恢复: { 'zh-TW': '已恢復', en: 'Restored' },
  恢复: { 'zh-TW': '恢復', en: 'Restore' },
  已归档: { 'zh-TW': '已封存', en: 'Archived' },
  归档: { 'zh-TW': '封存', en: 'Archive' },
  从对话中学习: { 'zh-TW': '從對話中學習', en: 'Learn from a chat' },
  '让原 AI 总结对话后导入，或粘贴对话原文由叠影提取。候选必须由你确认后才会写入偏好库。': {
    'zh-TW': '讓原 AI 總結對話後匯入，或貼上對話原文由疊影提取。候選必須由你確認後才會寫入偏好庫。',
    en: 'Have the original AI summarise the chat and import it, or paste the raw chat for Crossfade to extract. Candidates only become preferences after you confirm.',
  },
  导入到待审队列: {
    'zh-TW': '匯入到待審佇列',
    en: 'Import to the review queue',
  },
  抽取中: { 'zh-TW': '抽取中', en: 'Extracting' },
  抽取候选偏好: { 'zh-TW': '抽取候選偏好', en: 'Extract candidates' },
  '待审队列（{n}）': { 'zh-TW': '待審佇列（{n}）', en: 'Review queue ({n})' },
  '这些是从对话里识别出的候选，确认后才会成为正式偏好': {
    'zh-TW': '這些是從對話裡識別出的候選，確認後才會成為正式偏好',
    en: 'Candidates detected from chats; they become preferences only after you confirm',
  },
  '已清空历史候选': {
    'zh-TW': '已清空歷史候選',
    en: 'History cleared',
  },
  清空历史: { 'zh-TW': '清空歷史', en: 'Clear history' },
  暂无待审候选: { 'zh-TW': '暫無待審候選', en: 'Nothing to review' },
  '粘贴一段对话并抽取后，识别出的候选偏好会出现在这里等待你确认。': {
    'zh-TW': '貼上一段對話並抽取後，識別出的候選偏好會出現在這裡等待你確認。',
    en: 'After extracting from a chat, candidates show up here for you to confirm.',
  },
  '出现 {n} 次': { 'zh-TW': '出現 {n} 次', en: 'Seen {n} times' },
  建议全局: { 'zh-TW': '建議全域', en: 'Suggest global' },
  建议角色: { 'zh-TW': '建議角色', en: 'Suggest role' },
  采纳: { 'zh-TW': '採納', en: 'Accept' },
  已忽略: { 'zh-TW': '已忽略', en: 'Ignored' },
  忽略: { 'zh-TW': '忽略', en: 'Ignore' },
  待确认: { 'zh-TW': '待確認', en: 'Pending' },
  生效中: { 'zh-TW': '生效中', en: 'Active' },
  休眠: { 'zh-TW': '休眠', en: 'Dormant' },
  冲突: { 'zh-TW': '衝突', en: 'Conflicted' },

  // ── 导入页 ───────────────────────────────────────────────
  '导入与 AI 的对话，勾选这段对话的用途。': {
    'zh-TW': '匯入與 AI 的對話，勾選這段對話的用途。',
    en: 'Import a chat with an AI and choose what to use it for.',
  },
  '把和 AI 的对话整段粘贴到这里，或从文件导入': {
    'zh-TW': '把和 AI 的對話整段貼上到這裡，或從檔案匯入',
    en: 'Paste the whole chat here, or import from a file',
  },
  '这段对话的用途': {
    'zh-TW': '這段對話的用途',
    en: 'What is this chat for?',
  },
  改进已保存的角色: { 'zh-TW': '改進已儲存的角色', en: 'Improve a saved role' },
  '把这段对话蒸馏，融入所选角色的信息特征': {
    'zh-TW': '把這段對話蒸餾，融入所選角色的資訊特徵',
    en: 'Distill this chat into the chosen role’s traits',
  },
  '把这段对话与所选角色的特征综合，生成一份交接单': {
    'zh-TW': '把這段對話與所選角色的特徵綜合，生成一份交接單',
    en: 'Combine this chat with the chosen role’s traits into a handoff doc',
  },
  '这段对话会关联到该角色': {
    'zh-TW': '這段對話會關聯到該角色',
    en: 'This chat will be linked to that role',
  },
  '请先选择角色': { 'zh-TW': '請先選擇角色', en: 'Choose a role first' },
  开始处理: { 'zh-TW': '開始處理', en: 'Start' },
  '已把对话蒸馏并融入角色': {
    'zh-TW': '已把對話蒸餾並融入角色',
    en: 'Chat distilled into the role',
  },
  处理失败: { 'zh-TW': '處理失敗', en: 'Processing failed' },

  // ── 角色提示词（增强） ───────────────────────────────────
  提示词增强: { 'zh-TW': '提示詞增強', en: 'Prompt Enhancement' },
  '写一句你的需求，叠影会套用当前角色的偏好，生成结构完整的提示词。': {
    'zh-TW': '寫一句你的需求，疊影會套用目前角色的偏好，產生結構完整的提示詞。',
    en: 'Write what you need; Crossfade applies the current role’s preferences and produces a structured prompt.',
  },
  你的需求: { 'zh-TW': '你的需求', en: 'Your request' },
  '写清楚你要 AI 做什么、需要什么形式的结果': {
    'zh-TW': '寫清楚你要 AI 做什麼、需要什麼形式的結果',
    en: 'Say what the AI should do and what form the result should take',
  },
  '请先描述你的需求': {
    'zh-TW': '請先描述你的需求',
    en: 'Describe your request first',
  },
  生成失败: { 'zh-TW': '生成失敗', en: 'Generation failed' },
  '增强提示词': { 'zh-TW': '增強提示詞', en: 'Enhanced prompt' },
  '已导出 Markdown': { 'zh-TW': '已匯出 Markdown', en: 'Markdown exported' },
  '增强提示词-术语修正': {
    'zh-TW': '增強提示詞-術語修正',
    en: 'Enhanced prompt (terminology fixed)',
  },
  '已替换 {n} 处术语并导出': {
    'zh-TW': '已替換 {n} 處術語並匯出',
    en: 'Replaced {n} term(s) and exported',
  },
  '已记录否决，该偏好强度下降': {
    'zh-TW': '已記錄否決，該偏好強度下降',
    en: 'Rejection recorded; that preference is now weaker',
  },
  输出语言: { 'zh-TW': '輸出語言', en: 'Output language' },
  输出长度: { 'zh-TW': '輸出長度', en: 'Output length' },
  中文: { 'zh-TW': '中文', en: 'Chinese' },
  英文: { 'zh-TW': '英文', en: 'English' },
  中英对照: { 'zh-TW': '中英對照', en: 'Chinese + English' },
  精简: { 'zh-TW': '精簡', en: 'Concise' },
  标准: { 'zh-TW': '標準', en: 'Standard' },
  完整: { 'zh-TW': '完整', en: 'Full' },
  自动脱敏: { 'zh-TW': '自動脫敏', en: 'Auto-redact' },
  '手机号、邮箱、身份证等敏感信息会被替换成占位符，不发送给模型': {
    'zh-TW': '手機號碼、電子郵件、身分證等敏感資訊會被替換成佔位符，不傳送給模型',
    en: 'Phone numbers, emails and IDs are replaced with placeholders and never sent to the model',
  },
  '尚未配置模型，无法生成。': {
    'zh-TW': '尚未設定模型，無法生成。',
    en: 'No model configured, so nothing can be generated.',
  },
  生成中: { 'zh-TW': '生成中', en: 'Generating' },
  生成增强提示词: { 'zh-TW': '生成增強提示詞', en: 'Generate enhanced prompt' },
  '本次注入了 {n} 条偏好': {
    'zh-TW': '本次注入了 {n} 條偏好',
    en: '{n} preferences injected',
  },
  '约 {n} token': { 'zh-TW': '約 {n} token', en: 'about {n} tokens' },
  '注入内容决定了提示词里的「约束与偏好」段': {
    'zh-TW': '注入內容決定了提示詞裡的「約束與偏好」段',
    en: 'What gets injected decides the "constraints and preferences" section',
  },
  收起: { 'zh-TW': '收起', en: 'Hide' },
  '为什么这段提示词长这样': {
    'zh-TW': '為什麼這段提示詞長這樣',
    en: 'Why this prompt looks like this',
  },
  '已注入（按优先级排序）': {
    'zh-TW': '已注入（按優先級排序）',
    en: 'Injected (by priority)',
  },
  全局: { 'zh-TW': '全域', en: 'Global' },
  '这次不该用它': { 'zh-TW': '這次不該用它', en: 'Not this time' },
  否决: { 'zh-TW': '否決', en: 'Reject' },
  '被你的当次表达覆盖': {
    'zh-TW': '被你的當次表達覆蓋',
    en: 'Overridden by what you just asked for',
  },
  '因注入预算未生效': {
    'zh-TW': '因注入預算未生效',
    en: 'Left out to stay within the injection budget',
  },
  增强结果: { 'zh-TW': '增強結果', en: 'Enhanced result' },
  '置信度 {n}%': { 'zh-TW': '信賴度 {n}%', en: 'Confidence {n}%' },
  已降级: { 'zh-TW': '已降級', en: 'Degraded' },
  'schema 重试 {n} 次': {
    'zh-TW': 'schema 重試 {n} 次',
    en: '{n} schema retries',
  },
  '耗时 {n}ms': { 'zh-TW': '耗時 {n}ms', en: '{n}ms' },
  '部分要求把握不足，以下是草稿，请确认': {
    'zh-TW': '部分要求把握不足，以下是草稿，請確認',
    en: 'Some requirements were uncertain; this is a draft, please confirm',
  },
  重新生成: { 'zh-TW': '重新生成', en: 'Regenerate' },
  '把握不足，建议重新生成或补充需求描述': {
    'zh-TW': '把握不足，建議重新生成或補充需求描述',
    en: 'Too uncertain. Regenerate or describe your request in more detail.',
  },
  '一、角色设定': { 'zh-TW': '一、角色設定', en: '1. Role setup' },
  '二、任务描述': { 'zh-TW': '二、任務描述', en: '2. Task' },
  '三、约束与偏好': {
    'zh-TW': '三、約束與偏好',
    en: '3. Constraints and preferences',
  },
  '四、输出格式': { 'zh-TW': '四、輸出格式', en: '4. Output format' },
  '五、预期产出': { 'zh-TW': '五、預期產出', en: '5. Expected deliverable' },
  角色: { 'zh-TW': '角色', en: 'Role' },
  定位: { 'zh-TW': '定位', en: 'Positioning' },
  语气: { 'zh-TW': '語氣', en: 'Tone' },
  无额外要求: { 'zh-TW': '無額外要求', en: 'No extra requirements' },
  '采用术语表译法': {
    'zh-TW': '採用術語表譯法',
    en: 'Apply glossary translations',
  },
  '译文与术语表不一致（一致率 {n}%）': {
    'zh-TW': '譯文與術語表不一致（一致率 {n}%）',
    en: 'Translations differ from the glossary ({n}% consistent)',
  },
  '「{zh}」应译为「{en}」': {
    'zh-TW': '「{zh}」應譯為「{en}」',
    en: '"{zh}" should be "{en}"',
  },
  还没有生成结果: { 'zh-TW': '還沒有生成結果', en: 'Nothing generated yet' },
  '在上面写下你的需求，叠影会套用当前角色的偏好，生成可直接投入使用的完整提示词。': {
    'zh-TW': '在上面寫下你的需求，疊影會套用目前角色的偏好，產生可直接投入使用的完整提示詞。',
    en: 'Write your request above and Crossfade will apply the current role’s preferences to produce a ready-to-use prompt.',
  },

  // ── 交接单 ───────────────────────────────────────────────
  '把一段对话整理成背景文档，交给下一个 AI，让它接着干而不必从头讲起。': {
    'zh-TW': '把一段對話整理成背景文件，交給下一個 AI，讓它接著幹而不必從頭講起。',
    en: 'Turn a chat into a context doc for the next AI, so it can continue without a recap.',
  },
  '从总结导入（推荐）': {
    'zh-TW': '從總結匯入（推薦）',
    en: 'Import from a summary (recommended)',
  },
  '让原 AI 把对话总结成交接单格式，粘贴回来即可生成，无需调用模型': {
    'zh-TW': '讓原 AI 把對話總結成交接單格式，貼上回來即可生成，無需呼叫模型',
    en: 'Have the original AI summarise the chat into handoff format, then paste it back. No model call needed.',
  },
  导入并生成交接单: {
    'zh-TW': '匯入並生成交接單',
    en: 'Import and generate handoff',
  },
  使用角色: { 'zh-TW': '使用角色', en: 'Role' },
  '选择后，交接单会带上该角色的设定、偏好与术语': {
    'zh-TW': '選擇後，交接單會帶上該角色的設定、偏好與術語',
    en: 'The handoff will carry that role’s setup, preferences and terms',
  },
  未选择角色: { 'zh-TW': '未選擇角色', en: 'No role selected' },
  '要交接的对话': {
    'zh-TW': '要交接的對話',
    en: 'Conversation to hand off',
  },
  '对话较长，生成时可能丢失细节，建议精简后再试': {
    'zh-TW': '對話較長，生成時可能遺失細節，建議精簡後再試',
    en: 'This chat is long; details may be lost. Trim it and try again.',
  },
  '可直接粘贴，也可导入文件': {
    'zh-TW': '可直接貼上，也可匯入檔案',
    en: 'Paste it, or import a file',
  },
  导入对话文件: { 'zh-TW': '匯入對話檔案', en: 'Import conversation file' },
  清空: { 'zh-TW': '清空', en: 'Clear' },
  目标: { 'zh-TW': '目標：', en: 'Target: ' },
  '目标：{v}': { 'zh-TW': '目標：{v}', en: 'Target: {v}' },
  目标AI: { 'zh-TW': '目標 AI', en: 'Target AI' },
  不指定: { 'zh-TW': '不指定', en: 'Not specified' },
  国内: { 'zh-TW': '國內', en: 'China' },
  海外: { 'zh-TW': '海外', en: 'Global' },
  '其他（手动填写）': {
    'zh-TW': '其他（手動填寫）',
    en: 'Other (type it yourself)',
  },
  '自定义目标 AI': { 'zh-TW': '自訂目標 AI', en: 'Custom target AI' },
  语言: { 'zh-TW': '語言', en: 'Language' },
  长度: { 'zh-TW': '長度', en: 'Length' },
  '交接单里的敏感信息会被替换成占位符': {
    'zh-TW': '交接單裡的敏感資訊會被替換成佔位符',
    en: 'Sensitive data in the handoff is replaced with placeholders',
  },
  '请先粘贴或导入要交接的对话': {
    'zh-TW': '請先貼上或匯入要交接的對話',
    en: 'Paste or import the conversation to hand off',
  },
  '已从总结导入交接单': {
    'zh-TW': '已從總結匯入交接單',
    en: 'Handoff imported from the summary',
  },
  'Word 导出失败': { 'zh-TW': 'Word 匯出失敗', en: 'Word export failed' },
  '已打开打印面板，请选择「另存为 PDF」': {
    'zh-TW': '已開啟列印面板，請選擇「另存為 PDF」',
    en: 'Print dialog opened — choose "Save as PDF"',
  },
  '无法打开打印面板，请检查浏览器是否拦截了弹出窗口': {
    'zh-TW': '無法開啟列印面板，請檢查瀏覽器是否攔截了彈出視窗',
    en: 'Could not open the print dialog; check whether pop-ups are blocked',
  },
  生成交接单: { 'zh-TW': '生成交接單', en: 'Generate handoff' },
  关键偏好: { 'zh-TW': '關鍵偏好', en: 'Key preferences' },
  背景与目标: { 'zh-TW': '背景與目標', en: 'Background and goal' },
  已完成事项: { 'zh-TW': '已完成事項', en: 'Completed' },
  关键决策与理由: {
    'zh-TW': '關鍵決策與理由',
    en: 'Key decisions and reasons',
  },
  '决策：{v}': { 'zh-TW': '決策：{v}', en: 'Decision: {v}' },
  '理由：{v}': { 'zh-TW': '理由：{v}', en: 'Reason: {v}' },
  已排除方案: { 'zh-TW': '已排除方案', en: 'Ruled out' },
  待办与下一步: { 'zh-TW': '待辦與下一步', en: 'Todos and next steps' },
  术语附注: { 'zh-TW': '術語附註', en: 'Glossary notes' },
  还没有交接单: { 'zh-TW': '還沒有交接單', en: 'No handoff yet' },
  '粘贴或导入一段对话，叠影会整理成背景文档，包含已完成事项、关键决策、待办与术语对照。': {
    'zh-TW': '貼上或匯入一段對話，疊影會整理成背景文件，包含已完成事項、關鍵決策、待辦與術語對照。',
    en: 'Paste or import a chat and Crossfade will produce a context doc with completed work, key decisions, todos and terms.',
  },
  历史交接单: { 'zh-TW': '歷史交接單', en: 'Past handoffs' },
  '最近的 10 份，可随时复制内容': {
    'zh-TW': '最近的 10 份，可隨時複製內容',
    en: 'The latest 10, copyable anytime',
  },
  已复制: { 'zh-TW': '已複製', en: 'Copied' },

  // ── 设置 ─────────────────────────────────────────────────
  '界面语言': { 'zh-TW': '介面語言', en: 'Interface language' },
  '切换后界面文案立即生效': {
    'zh-TW': '切換後介面文案立即生效',
    en: 'Takes effect immediately',
  },

  // ── 背景图（改进需求 3.0 需求 2）────────────────────────────
  背景图: { 'zh-TW': '背景圖', en: 'Background image' },
  '上传一张图片作为应用背景，只保存在这台设备上，不会上传到任何服务器。': {
    'zh-TW': '上傳一張圖片作為應用程式背景，只保存在這台裝置上，不會上傳到任何伺服器。',
    en: 'Upload an image as the app background. It stays on this device and is never uploaded.',
  },
  上传背景图: { 'zh-TW': '上傳背景圖', en: 'Upload background' },
  更换背景图: { 'zh-TW': '更換背景圖', en: 'Change background' },
  尚未设置: { 'zh-TW': '尚未設定', en: 'Not set' },
  移除: { 'zh-TW': '移除', en: 'Remove' },
  已启用: { 'zh-TW': '已啟用', en: 'Enabled' },
  已暂停: { 'zh-TW': '已暫停', en: 'Paused' },
  '图片会自动压缩后保存在本地，刷新页面也不会丢失。扫描件或截图同样可以上传。': {
    'zh-TW': '圖片會自動壓縮後保存在本機，重新整理頁面也不會遺失。掃描件或截圖同樣可以上傳。',
    en: 'Images are compressed and stored locally, so they survive a page refresh. Scans and screenshots work too.',
  },
  显示背景图: { 'zh-TW': '顯示背景圖', en: 'Show background image' },
  '关闭后保留这张图，随时可以再打开': {
    'zh-TW': '關閉後保留這張圖，隨時可以再打開',
    en: 'Turning it off keeps the image, so you can switch it back on any time',
  },
  遮罩强度: { 'zh-TW': '遮罩強度', en: 'Overlay strength' },
  '遮罩越强，正文越清晰，背景图越淡': {
    'zh-TW': '遮罩越強，正文越清晰，背景圖越淡',
    en: 'A stronger overlay keeps the text crisp and the image subdued',
  },
  背景模糊: { 'zh-TW': '背景模糊', en: 'Background blur' },
  '适度模糊可以让背景更安静，不抢正文的注意力': {
    'zh-TW': '適度模糊可以讓背景更安靜，不搶正文的注意力',
    en: 'A touch of blur keeps the background quiet and lets the text lead',
  },
  '背景图需要是图片文件（PNG / JPG / WebP）': {
    'zh-TW': '背景圖需要是圖片檔（PNG / JPG / WebP）',
    en: 'The background must be an image file (PNG / JPG / WebP)',
  },
  '这张图有 {mb} MB，超过 8 MB 上限，请换一张小一点的': {
    'zh-TW': '這張圖有 {mb} MB，超過 8 MB 上限，請換一張小一點的',
    en: 'This image is {mb} MB, over the 8 MB limit. Please pick a smaller one',
  },
  背景图已应用: { 'zh-TW': '背景圖已套用', en: 'Background applied' },
  背景图已移除: { 'zh-TW': '背景圖已移除', en: 'Background removed' },
  '这张图片读不出来，请换一张 PNG 或 JPG 试试': {
    'zh-TW': '這張圖片讀不出來，請換一張 PNG 或 JPG 試試',
    en: 'This image could not be read. Try a different PNG or JPG',
  },


  // ── 文件导入（改进需求 3.0 需求 1）────────────────────────────
  纯文本: { 'zh-TW': '純文字', en: 'Plain text' },
  'Word 文档': { 'zh-TW': 'Word 文件', en: 'Word document' },
  'Word 97-2003 文档': {
    'zh-TW': 'Word 97-2003 文件',
    en: 'Word 97-2003 document',
  },
  网页: { 'zh-TW': '網頁', en: 'Web page' },
  '文件「{file}」是空的，请换一个文件或直接粘贴内容': {
    'zh-TW': '檔案「{file}」是空的，請換一個檔案或直接貼上內容',
    en: '"{file}" is empty. Choose another file or paste the content directly',
  },
  '文件「{file}」有 {mb} MB，超过 10 MB 上限，请拆分后再导入': {
    'zh-TW': '檔案「{file}」有 {mb} MB，超過 10 MB 上限，請拆分後再匯入',
    en: '"{file}" is {mb} MB, over the 10 MB limit. Split it and try again',
  },
  '暂不支持「{file}」这种格式，请选择 Word（.docx）、PDF 或纯文本文件': {
    'zh-TW': '暫不支援「{file}」這種格式，請選擇 Word（.docx）、PDF 或純文字檔',
    en: '"{file}" is not a supported format. Choose a Word (.docx), PDF, or plain text file',
  },
  '「{file}」不是有效的 Word 文档，请另存为 .docx 后再导入': {
    'zh-TW': '「{file}」不是有效的 Word 文件，請另存為 .docx 後再匯入',
    en: '"{file}" is not a valid Word document. Save it as .docx and try again',
  },
  '「{file}」的 Word 结构无法读取，请用 Word 另存为 .docx 后重试': {
    'zh-TW': '「{file}」的 Word 結構無法讀取，請用 Word 另存為 .docx 後重試',
    en: 'The Word structure in "{file}" could not be read. Save it as .docx and try again',
  },
  '「{file}」里没有可提取的文字，可能是纯图片文档': {
    'zh-TW': '「{file}」裡沒有可擷取的文字，可能是純圖片文件',
    en: 'No text could be extracted from "{file}". It may contain only images',
  },
  '读取「{file}」失败，请用 Word 另存为 .docx 后重试': {
    'zh-TW': '讀取「{file}」失敗，請用 Word 另存為 .docx 後重試',
    en: 'Could not read "{file}". Save it as .docx and try again',
  },
  '「{file}」里没有可提取的文字，可能是扫描件或加密文档，请改用复制粘贴': {
    'zh-TW': '「{file}」裡沒有可擷取的文字，可能是掃描件或加密文件，請改用複製貼上',
    en: 'No text could be extracted from "{file}". It may be a scan or an encrypted file — copy and paste instead',
  },
  '「{file}」是加密文档，无法读取，请去掉密码或改用复制粘贴': {
    'zh-TW': '「{file}」是加密文件，無法讀取，請去掉密碼或改用複製貼上',
    en: '"{file}" is encrypted and cannot be read. Remove the password or copy and paste instead',
  },
  '读取「{file}」失败，请改用复制粘贴': {
    'zh-TW': '讀取「{file}」失敗，請改用複製貼上',
    en: 'Could not read "{file}". Copy and paste instead',
  },
  '旧版 Word 文档「{file}」无法提取文字，请用 Word 另存为 .docx 后重试': {
    'zh-TW': '舊版 Word 文件「{file}」無法擷取文字，請用 Word 另存為 .docx 後重試',
    en: 'Text could not be extracted from the legacy Word file "{file}". Save it as .docx and try again',
  },
  '「{file}」里没有可提取的文字': {
    'zh-TW': '「{file}」裡沒有可擷取的文字',
    en: 'No text could be extracted from "{file}"',
  },

  模型配置: { 'zh-TW': '模型設定', en: 'Model configuration' },
  '密钥用 WebCrypto 加密后存在浏览器本地，不会发送到任何第三方服务器。': {
    'zh-TW': '金鑰用 WebCrypto 加密後存在瀏覽器本機，不會傳送到任何第三方伺服器。',
    en: 'The key is encrypted with WebCrypto and stored in the browser. It is never sent to any third-party server.',
  },
  服务商: { 'zh-TW': '服務商', en: 'Provider' },
  接口地址: { 'zh-TW': '介面位址', en: 'Endpoint URL' },
  '任何兼容 OpenAI 协议的服务地址': {
    'zh-TW': '任何相容 OpenAI 協定的服務位址',
    en: 'Any OpenAI-compatible endpoint',
  },
  模型标识: { 'zh-TW': '模型標識', en: 'Model ID' },
  展示名: { 'zh-TW': '展示名', en: 'Display name' },
  '已保存 · 留空表示不修改': {
    'zh-TW': '已儲存 · 留空表示不修改',
    en: 'Saved · leave blank to keep',
  },
  '加密后存储，界面上无法读回明文': {
    'zh-TW': '加密後儲存，介面上無法讀回明文',
    en: 'Stored encrypted; the plaintext cannot be read back',
  },
  '该服务商支持 JSON 输出模式': {
    'zh-TW': '該服務商支援 JSON 輸出模式',
    en: 'This provider supports JSON output mode',
  },
  '不支持时会自动改用提示约束 + 校验': {
    'zh-TW': '不支援時會自動改用提示約束 + 校驗',
    en: 'Otherwise we fall back to prompt constraints plus validation',
  },
  保存配置: { 'zh-TW': '儲存設定', en: 'Save config' },
  测试中: { 'zh-TW': '測試中', en: 'Testing' },
  测试连接: { 'zh-TW': '測試連線', en: 'Test connection' },
  术语表: { 'zh-TW': '術語表', en: 'Glossary' },
  '为角色锁定中英译法。输出英文或中英对照时会注入，并自动校验一致性。': {
    'zh-TW': '為角色鎖定中英譯法。輸出英文或中英對照時會注入，並自動校驗一致性。',
    en: 'Pin translations for a role. Injected for English or bilingual output, with consistency checks.',
  },
  归属角色: { 'zh-TW': '歸屬角色', en: 'Role' },
  中文术语: { 'zh-TW': '中文術語', en: 'Chinese term' },
  固定译法: { 'zh-TW': '固定譯法', en: 'Fixed translation' },
  备注: { 'zh-TW': '備註', en: 'Note' },
  更新术语: { 'zh-TW': '更新術語', en: 'Update term' },
  添加术语: { 'zh-TW': '新增術語', en: 'Add term' },
  '该角色还没有术语': { 'zh-TW': '該角色還沒有術語', en: 'This role has no terms yet' },
  '添加术语后，生成英文或中英对照内容时会自动锁定译法并校验一致性。': {
    'zh-TW': '新增術語後，生成英文或中英對照內容時會自動鎖定譯法並校驗一致性。',
    en: 'Once added, English or bilingual output will lock to these translations and check consistency.',
  },
  术语已更新: { 'zh-TW': '術語已更新', en: 'Term updated' },
  术语已添加: { 'zh-TW': '術語已新增', en: 'Term added' },
  术语已删除: { 'zh-TW': '術語已刪除', en: 'Term deleted' },
  数据管理: { 'zh-TW': '資料管理', en: 'Data management' },
  '所有数据存在浏览器本地数据库里。导出的文件不含脱敏映射表与 API 密钥。': {
    'zh-TW': '所有資料存在瀏覽器本機資料庫裡。匯出的檔案不含脫敏對應表與 API 金鑰。',
    en: 'All data lives in the browser’s local database. Exports never include the redaction map or API keys.',
  },
  数据从不出本机: { 'zh-TW': '資料從不出本機', en: 'Data never leaves this machine' },
  '角色、偏好、术语、交接单全部存在浏览器本地。没有后端服务器，没有任何数据会被上传。': {
    'zh-TW': '角色、偏好、術語、交接單全部存在瀏覽器本機。沒有後端伺服器，沒有任何資料會被上傳。',
    en: 'Roles, preferences, terms and handoffs are stored locally. There is no backend and nothing is uploaded.',
  },
  导出全部数据: { 'zh-TW': '匯出全部資料', en: 'Export all data' },
  一键清空: { 'zh-TW': '一鍵清空', en: 'Clear everything' },
  '确定清空？不可恢复': {
    'zh-TW': '確定清空？不可復原',
    en: 'Clear everything? This cannot be undone',
  },
  确认清空: { 'zh-TW': '確認清空', en: 'Confirm clear' },
  '请填写接口地址与模型标识': {
    'zh-TW': '請填寫介面位址與模型標識',
    en: 'Enter the endpoint URL and model ID',
  },
  '配置已保存（密钥已加密存储）': {
    'zh-TW': '設定已儲存（金鑰已加密儲存）',
    en: 'Config saved (key encrypted)',
  },
  '请填写中文术语与固定译法': {
    'zh-TW': '請填寫中文術語與固定譯法',
    en: 'Enter both the Chinese term and its fixed translation',
  },
  数据已导出: { 'zh-TW': '資料已匯出', en: 'Data exported' },
  '全部本地数据已清空': {
    'zh-TW': '全部本機資料已清空',
    en: 'All local data cleared',
  },
  '本文件不包含脱敏映射表与 API 密钥': {
    'zh-TW': '本檔案不包含脫敏對應表與 API 金鑰',
    en: 'This file excludes the redaction map and API keys',
  },
  叠影数据备份: { 'zh-TW': '疊影資料備份', en: 'Crossfade data backup' },

  // ── 错误码（shared/errors.ts 与 provider 模块） ──────────
  需求为空: { 'zh-TW': '需求為空', en: 'Empty request' },
  模型超时: { 'zh-TW': '模型逾時', en: 'Model timed out' },
  模型调用失败: { 'zh-TW': '模型呼叫失敗', en: 'Model call failed' },
  输出结构不合规: { 'zh-TW': '輸出結構不合規', en: 'Invalid output shape' },
  输入超长: { 'zh-TW': '輸入過長', en: 'Input too long' },
  '角色不存在或已删除': {
    'zh-TW': '角色不存在或已刪除',
    en: 'Role missing or deleted',
  },
  模型未配置: { 'zh-TW': '模型未設定', en: 'Model not configured' },
  网络中断: { 'zh-TW': '網路中斷', en: 'Connection dropped' },
  术语不一致: { 'zh-TW': '術語不一致', en: 'Terminology mismatch' },
  脱敏误伤: { 'zh-TW': '脫敏誤傷', en: 'Over-redaction' },
  偏好冲突: { 'zh-TW': '偏好衝突', en: 'Preference conflict' },
  置信度过低: { 'zh-TW': '信賴度過低', en: 'Low confidence' },
  '本地存储写入失败': {
    'zh-TW': '本機儲存寫入失敗',
    en: 'Local storage write failed',
  },
  内容安全拦截: { 'zh-TW': '內容安全攔截', en: 'Blocked by safety filter' },
  '生成超时（15 秒），可重试或缩短需求描述': {
    'zh-TW': '生成逾時（15 秒），可重試或縮短需求描述',
    en: 'Timed out after 15s. Retry, or shorten your request.',
  },
  '模型服务暂时不可用，请稍后重试': {
    'zh-TW': '模型服務暫時不可用，請稍後重試',
    en: 'The model service is temporarily unavailable. Try again shortly.',
  },
  '本次生成异常，已降级为基础结构': {
    'zh-TW': '本次生成異常，已降級為基礎結構',
    en: 'This run was malformed and fell back to a basic structure',
  },
  '对话过长，已分段压缩，细节可能丢失': {
    'zh-TW': '對話過長，已分段壓縮，細節可能遺失',
    en: 'The chat was too long and was compressed; details may be lost',
  },
  '该角色已被删除，请重新选择': {
    'zh-TW': '該角色已被刪除，請重新選擇',
    en: 'That role was deleted. Please choose another.',
  },
  '连接中断，输入内容已保留': {
    'zh-TW': '連線中斷，輸入內容已保留',
    en: 'Connection lost; your input has been kept',
  },
  '译文与术语表不一致，已高亮': {
    'zh-TW': '譯文與術語表不一致，已高亮',
    en: 'Translations differ from the glossary; they are highlighted',
  },
  '这可能是误判，可取消脱敏': {
    'zh-TW': '這可能是誤判，可取消脫敏',
    en: 'This may be a false positive; you can turn redaction off',
  },
  '导出失败，内容已保留，请重试': {
    'zh-TW': '匯出失敗，內容已保留，請重試',
    en: 'Export failed; the content is kept. Please retry.',
  },
  '已按角色偏好优先处理，可临时覆盖': {
    'zh-TW': '已按角色偏好優先處理，可暫時覆蓋',
    en: 'Role preferences took priority; you can override temporarily',
  },
  '保存失败，可能是浏览器存储空间不足': {
    'zh-TW': '儲存失敗，可能是瀏覽器儲存空間不足',
    en: 'Could not save; the browser may be out of storage space',
  },
  该请求无法处理: { 'zh-TW': '該請求無法處理', en: 'This request cannot be processed' },

  // ── 服务商预设 ───────────────────────────────────────────
  'Ollama 本地': { 'zh-TW': 'Ollama 本機', en: 'Ollama (local)' },
  'Qwen2.5 7B（本地）': {
    'zh-TW': 'Qwen2.5 7B（本機）',
    en: 'Qwen2.5 7B (local)',
  },
  '自定义 OpenAI 兼容': {
    'zh-TW': '自訂 OpenAI 相容',
    en: 'Custom OpenAI-compatible',
  },
  自定义模型: { 'zh-TW': '自訂模型', en: 'Custom model' },
  '完全离线，数据不出本机': {
    'zh-TW': '完全離線，資料不出本機',
    en: 'Fully offline; data never leaves this machine',
  },
  '填写任何兼容 OpenAI 协议的地址': {
    'zh-TW': '填寫任何相容 OpenAI 協定的位址',
    en: 'Enter any OpenAI-compatible endpoint',
  },

  // ── 导出格式与交接单区块 ─────────────────────────────────
  文本: { 'zh-TW': '文字', en: 'Text' },
  PDF: { 'zh-TW': 'PDF', en: 'PDF' },
  Word: { 'zh-TW': 'Word', en: 'Word' },
  导出格式: { 'zh-TW': '匯出格式', en: 'Export format' },
  角色设定: { 'zh-TW': '角色設定', en: 'Role setup' },

  // ── 导出文档的结构标签 ───────────────────────────────────
  '【角色设定】': { 'zh-TW': '【角色設定】', en: '[Role setup]' },
  '【任务描述】': { 'zh-TW': '【任務描述】', en: '[Task]' },
  '【约束与偏好】': { 'zh-TW': '【約束與偏好】', en: '[Constraints and preferences]' },
  '【输出格式】': { 'zh-TW': '【輸出格式】', en: '[Output format]' },
  '【预期产出】': { 'zh-TW': '【預期產出】', en: '[Expected deliverable]' },
  '【背景与目标】': { 'zh-TW': '【背景與目標】', en: '[Background and goal]' },
  '【已完成事项】': { 'zh-TW': '【已完成事項】', en: '[Completed]' },
  '【关键决策与理由】': {
    'zh-TW': '【關鍵決策與理由】',
    en: '[Key decisions and reasons]',
  },
  '【已排除方案】': { 'zh-TW': '【已排除方案】', en: '[Ruled out]' },
  '【待办与下一步】': { 'zh-TW': '【待辦與下一步】', en: '[Todos and next steps]' },
  '【术语附注】': { 'zh-TW': '【術語附註】', en: '[Glossary notes]' },
  '角色：{v}': { 'zh-TW': '角色：{v}', en: 'Role: {v}' },
  '定位：{v}': { 'zh-TW': '定位：{v}', en: 'Positioning: {v}' },
  '语气：{v}': { 'zh-TW': '語氣：{v}', en: 'Tone: {v}' },
  '关键偏好：': { 'zh-TW': '關鍵偏好：', en: 'Key preferences:' },
  '来源：{v}': { 'zh-TW': '來源：{v}', en: 'Source: {v}' },
  增强后的提示词: { 'zh-TW': '增強後的提示詞', en: 'Enhanced prompt' },
  '置信度：{n}%': { 'zh-TW': '信賴度：{n}%', en: 'Confidence: {n}%' },
  '| 中文 | 英文 |': { 'zh-TW': '| 中文 | 英文 |', en: '| Chinese | English |' },
  未知错误: { 'zh-TW': '未知錯誤', en: 'Unknown error' },
  '复制失败，请手动选中后复制': {
    'zh-TW': '複製失敗，請手動選取後複製',
    en: 'Copy failed; select the text and copy manually',
  },
  '导出失败，内容已保留，请重试（{reason}）': {
    'zh-TW': '匯出失敗，內容已保留，請重試（{reason}）',
    en: 'Export failed; the content is kept. Please retry. ({reason})',
  },

  // ── 总结导入面板 ─────────────────────────────────────────
  选择用途: { 'zh-TW': '選擇用途', en: 'Choose a purpose' },
  总结用途: { 'zh-TW': '總結用途', en: 'Summary purpose' },
  '第一步 · 复制这段提示词，发给原 AI': {
    'zh-TW': '第一步 · 複製這段提示詞，發給原 AI',
    en: 'Step 1 · Copy this prompt and send it to the original AI',
  },
  '第二步 · 把 AI 输出的内容粘贴到这里': {
    'zh-TW': '第二步 · 把 AI 輸出的內容貼上到這裡',
    en: 'Step 2 · Paste the AI’s output here',
  },
  复制提示词: { 'zh-TW': '複製提示詞', en: 'Copy prompt' },
  '粘贴 AI 返回的完整 JSON（以 { 开头、} 结尾）': {
    'zh-TW': '貼上 AI 返回的完整 JSON（以 { 開頭、} 結尾）',
    en: 'Paste the full JSON the AI returned (starts with { and ends with })',
  },
  '请先粘贴 AI 输出的总结内容': {
    'zh-TW': '請先貼上 AI 輸出的總結內容',
    en: 'Paste the AI’s summary first',
  },
  导入角色: { 'zh-TW': '匯入角色', en: 'Import role' },
  提取偏好: { 'zh-TW': '提取偏好', en: 'Extract preferences' },
  '让 AI 从对话中提炼出可复用的角色设定': {
    'zh-TW': '讓 AI 從對話中提煉出可重用的角色設定',
    en: 'Have the AI distil a reusable role setup from the chat',
  },
  '让 AI 从对话中找出你反复表达的沟通要求': {
    'zh-TW': '讓 AI 從對話中找出你反覆表達的溝通要求',
    en: 'Have the AI find the communication rules you repeat',
  },
  '让 AI 把对话整理成可交给下一个 AI 的背景文档': {
    'zh-TW': '讓 AI 把對話整理成可交給下一個 AI 的背景文件',
    en: 'Have the AI turn the chat into a context doc for the next AI',
  },
  '未能识别出总结内容。请确认粘贴的是 AI 输出的完整 JSON（以 { 开头、} 结尾）': {
    'zh-TW': '未能識別出總結內容。請確認貼上的是 AI 輸出的完整 JSON（以 { 開頭、} 結尾）',
    en: 'Could not read the summary. Make sure you pasted the AI’s full JSON (starts with { and ends with })',
  },
  '总结内容里没有角色信息，请检查 AI 的输出是否完整': {
    'zh-TW': '總結內容裡沒有角色資訊，請檢查 AI 的輸出是否完整',
    en: 'The summary has no role information — check whether the AI’s output is complete',
  },
  '总结内容里没有 preferences 字段，请检查 AI 的输出': {
    'zh-TW': '總結內容裡沒有 preferences 欄位，請檢查 AI 的輸出',
    en: 'The summary has no "preferences" field — check the AI’s output',
  },
  '未从总结内容中提取到任何偏好': {
    'zh-TW': '未從總結內容中提取到任何偏好',
    en: 'No preferences found in the summary',
  },
  '总结内容里没有交接单信息，请检查 AI 的输出是否完整': {
    'zh-TW': '總結內容裡沒有交接單資訊，請檢查 AI 的輸出是否完整',
    en: 'The summary has no handoff information — check whether the AI’s output is complete',
  },

  // ── 注入清单与脱敏 ───────────────────────────────────────
  '本次要求简短': { 'zh-TW': '本次要求簡短', en: 'This request asks for brevity' },
  '本次要求详细': { 'zh-TW': '本次要求詳細', en: 'This request asks for detail' },
  '本次要求英文': { 'zh-TW': '本次要求英文', en: 'This request asks for English' },
  '本次要求中文': { 'zh-TW': '本次要求中文', en: 'This request asks for Chinese' },
  '本次覆盖：{content}（{label}）': {
    'zh-TW': '本次覆蓋：{content}（{label}）',
    en: 'Overridden: {content} ({label})',
  },
  '另有 {n} 条偏好因注入预算未生效': {
    'zh-TW': '另有 {n} 條偏好因注入預算未生效',
    en: '{n} more preference(s) left out to stay within the injection budget',
  },
  姓名: { 'zh-TW': '姓名', en: 'Name' },
  手机: { 'zh-TW': '手機', en: 'Phone' },
  邮箱: { 'zh-TW': '電子郵件', en: 'Email' },
  证件: { 'zh-TW': '證件', en: 'ID' },
  地址: { 'zh-TW': '地址', en: 'Address' },
  公司: { 'zh-TW': '公司', en: 'Company' },
  密钥: { 'zh-TW': '金鑰', en: 'Key' },
  '{label} {n} 处': { 'zh-TW': '{label} {n} 處', en: '{n} {label}' },
  '已脱敏 {n} 处：{parts}': {
    'zh-TW': '已脫敏 {n} 處：{parts}',
    en: 'Redacted {n}: {parts}',
  },
  '已覆盖同名全局偏好': {
    'zh-TW': '已覆蓋同名全域偏好',
    en: 'Overrides a global preference with the same name',
  },

  // ── 服务商预设 ───────────────────────────────────────────
  '国内可直连，性价比高': {
    'zh-TW': '國內可直連，性價比高',
    en: 'Direct access from China, good value',
  },
  '需要可访问的网络环境': {
    'zh-TW': '需要可存取的網路環境',
    en: 'Requires a reachable network',
  },
  '本地运行，无需联网': {
    'zh-TW': '本地執行，無需連網',
    en: 'Runs locally, no internet needed',
  },

  // ── 环境提示与启动页 ─────────────────────────────────────
  '当前环境不支持 WebCrypto，API Key 无法加密存储（仍可使用，但刷新页面后需重新填写）': {
    'zh-TW': '目前環境不支援 WebCrypto，API Key 無法加密儲存（仍可使用，但重新整理頁面後需重新填寫）',
    en: 'WebCrypto is unavailable here, so the API key cannot be encrypted (it still works, but you must re-enter it after a reload)',
  },
  '无法启动：本地数据库不可用': {
    'zh-TW': '無法啟動：本機資料庫不可用',
    en: 'Cannot start: local database unavailable',
  },
  '叠影需要用浏览器的本地数据库保存角色与偏好，当前浏览器未能打开它。': {
    'zh-TW': '疊影需要用瀏覽器的本機資料庫儲存角色與偏好，目前瀏覽器未能開啟它。',
    en: 'Crossfade stores roles and preferences in the browser’s local database, and this browser could not open it.',
  },
  '常见原因：浏览器处于无痕/隐私模式，或浏览器设置里禁用了网站数据。': {
    'zh-TW': '常見原因：瀏覽器處於無痕/隱私模式，或瀏覽器設定裡停用了網站資料。',
    en: 'Common causes: the browser is in a private/incognito window, or site data is disabled in settings.',
  },
  '技术细节：{reason}': {
    'zh-TW': '技術細節：{reason}',
    en: 'Details: {reason}',
  },
  '建议：用 Chrome 或 Edge 的普通窗口（非无痕模式）打开本文件。': {
    'zh-TW': '建議：用 Chrome 或 Edge 的普通視窗（非無痕模式）開啟本檔案。',
    en: 'Tip: open this file in a normal (non-private) Chrome or Edge window.',
  },

  // ── 导出与降级兜底 ─────────────────────────────────────────
  '导出失败': { 'zh-TW': '匯出失敗', en: 'Export failed' },
  '关键偏好：{v}': { 'zh-TW': '關鍵偏好：{v}', en: 'Key preferences: {v}' },
  '未选择角色，按通用方式处理': {
    'zh-TW': '未選擇角色，按通用方式處理',
    en: 'No role selected, handled in general mode',
  },
  '（无法解析为 JSON）': {
    'zh-TW': '（無法解析為 JSON）',
    en: '(Could not parse as JSON)',
  },
  '（降级模式，未生成）': {
    'zh-TW': '（降級模式，未生成）',
    en: '(Degraded mode — not generated)',
  },
  '（降级模式，未能整理对话背景，请手动补充）': {
    'zh-TW': '（降級模式，未能整理對話背景，請手動補充）',
    en: '(Degraded mode — the conversation context could not be prepared, please fill it in manually)',
  },

  // ── 界面语言说明 ───────────────────────────────────────────
  简体中文: { 'zh-TW': '簡體中文', en: 'Simplified Chinese' },
  繁體中文: { 'zh-TW': '繁體中文', en: 'Traditional Chinese' },
  English: { 'zh-TW': 'English', en: 'English' },
  '切换后，界面文案、导出内容与模型提示词都会同步更新': {
    'zh-TW': '切換後，介面文案、匯出內容與模型提示詞都會同步更新',
    en: 'Switching updates the interface text, exported content, and model prompts together.',
  },

  // ── 内部错误（会显示在启动失败页或提示条里） ───────────────
  '打开本地数据库超时（8 秒）': {
    'zh-TW': '開啟本機資料庫逾時（8 秒）',
    en: 'Timed out opening the local database (8 seconds)',
  },
  'useApp 必须在 AppProvider 内使用': {
    'zh-TW': 'useApp 必須在 AppProvider 內使用',
    en: 'useApp must be used inside AppProvider',
  },
  'source=learned 时 evidenceQuote 必填（BR-12）': {
    'zh-TW': 'source=learned 時 evidenceQuote 必填（BR-12）',
    en: 'evidenceQuote is required when source=learned (BR-12)',
  },

  // ── 模型连接与诊断 ─────────────────────────────────────────
  'config 为空或缺少 baseUrl / modelId': {
    'zh-TW': 'config 為空或缺少 baseUrl / modelId',
    en: 'config is empty or missing baseUrl / modelId',
  },
  '缺少 API Key': { 'zh-TW': '缺少 API Key', en: 'API key is missing' },
  '响应体缺少 choices[0].message.content': {
    'zh-TW': '回應體缺少 choices[0].message.content',
    en: 'Response body is missing choices[0].message.content',
  },
  '等待模型响应超时': {
    'zh-TW': '等待模型回應逾時',
    en: 'Timed out waiting for the model to respond',
  },
  '连接成功，模型 {model} 可用': {
    'zh-TW': '連線成功，模型 {model} 可用',
    en: 'Connected — model {model} is available',
  },
  '{message}（{detail}）': {
    'zh-TW': '{message}（{detail}）',
    en: '{message} ({detail})',
  },

  // ── 偏好注入清单 ───────────────────────────────────────────
  '{index}. {content}（来源：{label}）': {
    'zh-TW': '{index}. {content}（來源：{label}）',
    en: '{index}. {content} (source: {label})',
  },
  '（无偏好）': { 'zh-TW': '（無偏好）', en: '(no preferences)' },

  // ── 角色与偏好 ─────────────────────────────────────────────
  角色不存在: { 'zh-TW': '角色不存在', en: 'Role not found' },
  偏好不存在: { 'zh-TW': '偏好不存在', en: 'Preference not found' },
  '{name} 副本': { 'zh-TW': '{name} 副本', en: '{name} (copy)' },

  // ── 目标 AI 品牌名（英文界面用官方英文名） ─────────────────
  豆包: { 'zh-TW': '豆包', en: 'Doubao' },
  通义千问: { 'zh-TW': '通義千問', en: 'Tongyi Qianwen' },
  文心一言: { 'zh-TW': '文心一言', en: 'ERNIE Bot' },
  智谱清言: { 'zh-TW': '智譜清言', en: 'ChatGLM' },
  腾讯元宝: { 'zh-TW': '騰訊元寶', en: 'Yuanbao' },
  讯飞星火: { 'zh-TW': '訊飛星火', en: 'iFlytek Spark' },
  阶跃AI: { 'zh-TW': '階躍AI', en: 'StepFun' },
}

/** 字典表（对外只读） */
export const DICTIONARY = DICT

/**
 * 标注一段「i18n 键字面量」。
 *
 * 用于数据表里的键（如导航项 label、状态下拉项 label）：此处只存中文原文，
 * 渲染时由 t() 翻译。词典完整性测试会强制这些键必须存在于 DICT 中，
 * 因此标注了 fixed() 就等于承诺「这条文案一定会被翻译」。
 */
export function fixed<T extends string>(text: T): T {
  return text
}

/**
 * 标注一段「故意保留中文」的文案。
 *
 * 用于送给模型、不进界面的内容（提示词、术语锁定块、JSON 字段说明等），
 * 以及必须保持中文的内部数据（识别用户表达用的中文关键词表）。
 * 这类文案不做翻译，也不要求出现在词典里。
 *
 * 与 fixed() 的区别：
 * - fixed() = 「这是键，会被翻译」→ 必须在词典中
 * - zh()    = 「这是原文，不翻译」→ 不必在词典中
 */
export function zh<T>(text: T): T {
  return text
}

/** 插值：把 {name} 替换为实际值 */
function interpolate(text: string, vars?: Record<string, string | number>): string {
  if (!vars) return text
  let out = text
  for (const [k, v] of Object.entries(vars)) {
    out = out.split(`{${k}}`).join(String(v))
  }
  return out
}

/**
 * 翻译函数（不依赖 React，可在任意模块中使用）。
 *
 * @param locale 目标语言
 * @param key 简体中文原文，可用 {name} 占位
 * @param vars 占位符取值
 */
export function translate(
  locale: Locale,
  key: string,
  vars?: Record<string, string | number>,
): string {
  if (locale === 'zh-CN') return interpolate(key, vars)

  const entry = DICT[key]
  if (!entry) {
    // 缺译文时回退到简体原文，保证不会出现空字符串
    if (import.meta.env?.DEV) {
      console.warn(`[i18n] 缺少译文：${key}`)
    }
    return interpolate(key, vars)
  }

  return interpolate(locale === 'zh-TW' ? entry['zh-TW'] : entry.en, vars)
}

/** 按当前语言格式化日期 */
export function formatDate(
  value: number | Date,
  locale: Locale,
  options: Intl.DateTimeFormatOptions = { dateStyle: 'medium' },
): string {
  const date = value instanceof Date ? value : new Date(value)
  try {
    return date.toLocaleDateString(locale, options)
  } catch {
    return date.toISOString().slice(0, 10)
  }
}

/** 按当前语言格式化时间 */
export function formatDateTime(
  value: number | Date,
  locale: Locale,
  options: Intl.DateTimeFormatOptions = { dateStyle: 'short', timeStyle: 'short' },
): string {
  const date = value instanceof Date ? value : new Date(value)
  try {
    return date.toLocaleString(locale, options)
  } catch {
    return date.toISOString()
  }
}

// ---------------------------------------------------------------------------
// Context
// ---------------------------------------------------------------------------

interface I18nValue {
  locale: Locale
  setLocale: (next: Locale) => void
  /** 取文案，支持 {n} 形式的插值 */
  t: (key: string, vars?: Record<string, string | number>) => string
}

const I18nContext = createContext<I18nValue | null>(null)

/** 读取初始语言：优先用户选择，其次浏览器语言 */
export function readInitialLocale(): Locale {
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    if (stored === 'zh-CN' || stored === 'zh-TW' || stored === 'en') {
      return stored
    }
  } catch {
    // 隐私模式下可能不可用
  }

  try {
    const nav = navigator.language
    if (nav.startsWith('zh-TW') || nav.startsWith('zh-HK') || nav.startsWith('zh-Hant')) {
      return 'zh-TW'
    }
    if (nav.startsWith('zh')) return 'zh-CN'
    if (nav.startsWith('en')) return 'en'
  } catch {
    // 忽略
  }

  return 'zh-CN'
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(readInitialLocale)

  useEffect(() => {
    document.documentElement.lang = locale
    try {
      localStorage.setItem(STORAGE_KEY, locale)
    } catch {
      // 忽略
    }
  }, [locale])

  const setLocale = (next: Locale) => setLocaleState(next)

  const t = (key: string, vars?: Record<string, string | number>): string =>
    translate(locale, key, vars)

  return (
    <I18nContext.Provider value={{ locale, setLocale, t }}>
      {children}
    </I18nContext.Provider>
  )
}

export function useI18n(): I18nValue {
  const ctx = useContext(I18nContext)
  if (!ctx) throw new Error('useI18n 必须在 I18nProvider 内使用')
  return ctx
}
