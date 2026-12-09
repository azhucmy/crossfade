import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { openDatabase } from './db/migrations'
import { readInitialLocale, translate } from './shared/i18n'

const root = document.getElementById('root')!

/**
 * 启动前先确认本地数据库可用。
 *
 * 单文件双击打开时跑在 file:// 协议下，部分浏览器会禁用 IndexedDB。
 * 与其让用户看到一堆报错，不如先检测并给出明确说明。
 */
async function bootstrap() {
  const dbResult = await openDatabase()

  if (!dbResult.ok) {
    // 启动失败页在 React 之前渲染，这里直接用独立翻译函数
    const locale = readInitialLocale()
    const t = (key: string, vars?: Record<string, string | number>) =>
      translate(locale, key, vars)
    const rawReason = String(dbResult.reason).replace(/[<>&"']/g, '')
    // 技术细节同样跟随界面语言：词典里有对应条目时翻译，否则回退原文
    const reason = translate(locale, rawReason)
    root.innerHTML = `
      <div style="min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;font-family:system-ui,-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;background:#fafaf9">
        <div style="max-width:520px;background:#fff;border:1px solid #e7e5e4;border-radius:14px;padding:32px;box-shadow:0 1px 3px 0 rgb(0 0 0 / 0.05),0 8px 16px -4px rgb(0 0 0 / 0.06)">
          <div style="display:flex;align-items:center;gap:10px;margin-bottom:16px">
            <div style="width:32px;height:32px;border-radius:8px;background:#f4f4f5;display:flex;align-items:center;justify-content:center;flex-shrink:0">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#a1a1aa" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
                <path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"/>
                <path d="M12 9v4M12 17h.01"/>
              </svg>
            </div>
            <h1 style="margin:0;font-size:17px;font-weight:600;letter-spacing:-0.01em;color:#1c1917">${t('无法启动：本地数据库不可用')}</h1>
          </div>
          <p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:#57534e">
            ${t('叠影需要用浏览器的本地数据库保存角色与偏好，当前浏览器未能打开它。')}
          </p>
          <p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:#57534e">
            ${t('常见原因：浏览器处于无痕/隐私模式，或浏览器设置里禁用了网站数据。')}
          </p>
          <div style="background:#f5f5f4;border-radius:10px;padding:12px 14px;font-size:12px;line-height:1.5;color:#78716c;word-break:break-all;font-family:ui-monospace,Consolas,monospace">
            ${t('技术细节：{reason}', { reason })}
          </div>
          <p style="margin:18px 0 0;font-size:13px;line-height:1.6;color:#78716c">
            ${t('建议：用 Chrome 或 Edge 的普通窗口（非无痕模式）打开本文件。')}
          </p>
        </div>
      </div>
    `
    return
  }

  // 数据库已就绪，启动应用
  // （WebCrypto 等其他能力的降级提示由 Layout 负责展示）
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}

void bootstrap()
