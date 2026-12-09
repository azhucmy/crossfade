import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { openDatabase } from './db/migrations'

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
    const reason = String(dbResult.reason).replace(/[<>&"']/g, '')
    root.innerHTML = `
      <div style="min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;font-family:system-ui,sans-serif;background:#f8fafc">
        <div style="max-width:520px;background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:28px">
          <h1 style="margin:0 0 12px;font-size:18px;color:#0f172a">无法启动：本地数据库不可用</h1>
          <p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:#475569">
            叠影需要用浏览器的本地数据库保存角色与偏好，当前浏览器未能打开它。
          </p>
          <p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:#475569">
            常见原因：浏览器处于无痕/隐私模式，或浏览器设置里禁用了网站数据。
          </p>
          <div style="background:#f1f5f9;border-radius:8px;padding:12px;font-size:13px;color:#64748b;word-break:break-all">
            技术细节：${reason}
          </div>
          <p style="margin:16px 0 0;font-size:13px;color:#64748b">
            建议：用 Chrome 或 Edge 的普通窗口（非无痕模式）打开本文件。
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
