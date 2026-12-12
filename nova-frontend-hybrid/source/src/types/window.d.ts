import type { NovaDesktopApi } from '@/types/nova'

declare global {
  interface Window {
    novaDesktop?: NovaDesktopApi
    electronAPI?: Partial<NovaDesktopApi>
  }
}

export {}
