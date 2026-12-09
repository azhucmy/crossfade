function App() {
  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-8">
      <div className="max-w-lg w-full rounded-xl border border-slate-200 bg-white p-8">
        <h1 className="text-2xl font-semibold text-slate-900">叠影 Crossfade</h1>
        <p className="mt-2 text-slate-600">
          项目骨架已就绪。接下来按开发交接文档的任务卡顺序逐步实现。
        </p>

        <div className="mt-6 space-y-2 text-sm text-slate-700">
          <div className="flex items-center gap-2">
            <span className="inline-block h-2 w-2 rounded-full bg-emerald-500" />
            <span>React 18 + TypeScript + Vite</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="inline-block h-2 w-2 rounded-full bg-emerald-500" />
            <span>Tailwind CSS</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="inline-block h-2 w-2 rounded-full bg-emerald-500" />
            <span>Dexie（本地数据库）</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="inline-block h-2 w-2 rounded-full bg-emerald-500" />
            <span>Zod（数据校验）</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="inline-block h-2 w-2 rounded-full bg-emerald-500" />
            <span>TanStack Query（异步请求管理）</span>
          </div>
        </div>
      </div>
    </div>
  )
}

export default App
