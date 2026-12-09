import { useState } from 'react'
import { AppProvider } from './app/context'
import { Layout, type PageKey } from './app/Layout'
import { EnhancePage } from './pages/Enhance'
import { RolesPage } from './pages/Roles'
import { PreferencesPage } from './pages/Preferences'
import { HandoffPage } from './pages/Handoff'
import { SettingsPage } from './pages/Settings'

function App() {
  const [page, setPage] = useState<PageKey>('enhance')

  return (
    <AppProvider>
      <Layout page={page} onNavigate={setPage}>
        {page === 'enhance' && <EnhancePage onNavigate={(k) => setPage(k)} />}
        {page === 'roles' && <RolesPage />}
        {page === 'preferences' && <PreferencesPage />}
        {page === 'handoff' && <HandoffPage />}
        {page === 'settings' && <SettingsPage />}
      </Layout>
    </AppProvider>
  )
}

export default App
