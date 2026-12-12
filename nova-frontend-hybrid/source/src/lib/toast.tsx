import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react'
import { cn } from '@/lib/cn'

interface ToastItem {
  id: string
  message: string
  tone: 'default' | 'error'
}

interface ToastApi {
  toast: (message: string) => void
  toastError: (message: string) => void
}

const ToastContext = createContext<ToastApi | null>(null)

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([])

  const push = useCallback((message: string, tone: ToastItem['tone']) => {
    const id = `t-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    setItems((prev) => [...prev.slice(-4), { id, message, tone }])
    window.setTimeout(() => {
      setItems((prev) => prev.filter((item) => item.id !== id))
    }, tone === 'error' ? 4200 : 2400)
  }, [])

  const toast = useCallback((message: string) => push(message, 'default'), [push])
  const toastError = useCallback((message: string) => push(message, 'error'), [push])

  const value = useMemo(() => ({ toast, toastError }), [toast, toastError])

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="pointer-events-none fixed bottom-10 right-4 z-[80] flex w-[min(22rem,calc(100vw-2rem))] flex-col gap-2">
        {items.map((item) => (
          <div
            key={item.id}
            role={item.tone === 'error' ? 'alert' : 'status'}
            className={cn(
              'pointer-events-auto rounded-md border px-3 py-2 text-sm shadow-xl fade-in',
              item.tone === 'error'
                ? 'border-red-500/40 bg-red-950/90 text-red-100'
                : 'border-[var(--border)] bg-[var(--panel)] text-[var(--fg)]',
            )}
          >
            {item.message}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}

export function useToast() {
  const ctx = useContext(ToastContext)
  if (!ctx) throw new Error('useToast requires ToastProvider')
  return ctx
}
