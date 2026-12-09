import { useState } from 'react'
import { AppProvider } from './app/context'
import { I18nProvider } from './shared/i18n'
import { Layout, type PageKey } from './app/Layout'
import { RolesPage } from './pages/Roles'
import { ImportPage } from './pages/Import'
import { EnhancePage } from './pages/Enhance'
import { HandoffPage } from './pages/Handoff'
import { SettingsPage } from './pages/Settings'

/** 从导入页跳转到交接单时携带的数据（需求 1.2 用处二） */
interface HandoffDraft {
  dialogue: string
  roleId: string
}

function App() {
  // 默认落在角色档案（需求 1.1：角色档案是框架基础，列为首位）
  const [page, setPage] = useState<PageKey>('roles')
  const [handoffDraft, setHandoffDraft] = useState<HandoffDraft | null>(null)

  return (
    <I18nProvider>
      <AppProvider>
        <Layout page={page} onNavigate={setPage}>
          {page === 'roles' && <RolesPage />}
          {page === 'import' && (
            <ImportPage
              onGoHandoff={(payload) => {
                setHandoffDraft(payload)
                setPage('handoff')
              }}
            />
          )}
          {page === 'enhance' && (
            <EnhancePage onNavigate={(k) => setPage(k)} />
          )}
          {page === 'handoff' && (
            <HandoffPage
              draft={handoffDraft}
              onDraftConsumed={() => setHandoffDraft(null)}
            />
          )}
          {page === 'settings' && <SettingsPage />}
        </Layout>
      </AppProvider>
    </I18nProvider>
  )
}

export default App
