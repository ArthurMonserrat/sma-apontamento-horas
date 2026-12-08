import { useEffect, useState } from 'react'
import { registerSW } from 'virtual:pwa-register'

export function PwaUpdatePrompt() {
  const [updateAvailable, setUpdateAvailable] = useState(false)
  const [applyUpdate, setApplyUpdate] = useState<((reloadPage?: boolean) => Promise<void>) | null>(null)

  useEffect(() => {
    const updateSW = registerSW({ immediate: true, onNeedRefresh: () => setUpdateAvailable(true) })
    setApplyUpdate(() => updateSW)
  }, [])

  if (!updateAvailable) return null
  return <div role="status" aria-live="polite" className="fixed bottom-4 right-4 z-[100] flex max-w-[calc(100vw-2rem)] flex-wrap items-center gap-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-3 shadow-xl">
    <span className="text-sm font-semibold text-[var(--color-text)]">Nova versão disponível</span>
    <button type="button" onClick={() => void applyUpdate?.(true)} className="rounded-lg bg-[var(--color-primary)] px-3 py-2 text-sm font-bold text-white">Atualizar</button>
  </div>
}
