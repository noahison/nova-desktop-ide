import { AppShell } from '@/components/shell/AppShell'
import { ToastProvider } from '@/lib/toast'
import { AppProvider } from '@/stores/app-store'

export default function App() {
  return (
    <AppProvider>
      <ToastProvider>
        <AppShell />
      </ToastProvider>
    </AppProvider>
  )
}
