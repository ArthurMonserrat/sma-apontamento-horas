import { useNavigate } from 'react-router-dom'
import { BrandMark } from '../../shared/ui/BrandMark'
import { ThemeToggle } from '../../app/layouts/ThemeToggle'
import { getDemoHomePath } from '../../features/session/routePolicy'
import { useSession } from '../../features/session/useSession'

export function Portal() {
  const { session } = useSession()
  const navigate = useNavigate()

  function openBanco1() {
    navigate(getDemoHomePath(session?.role ?? 'COLLABORATOR'))
  }

  return (
    <main className="relative flex min-h-screen items-center justify-center bg-[var(--color-background)] px-4 py-12 text-[var(--color-text)] sm:px-6">
      <div className="absolute right-4 top-4"><ThemeToggle /></div>
      <section className="mx-auto w-full max-w-2xl text-center">
        <BrandMark variant="full" className="mx-auto" />
        <p className="ui-badge-secondary mt-3">Ambiente corporativo</p>
        <h1 className="mt-5 text-3xl font-extrabold text-[var(--color-primary)] sm:text-4xl">Apontamento de horas</h1>

        <div className="mx-auto mt-8 max-w-md">
          <article className="ui-card flex flex-col rounded-2xl p-6 text-left">
            <div className="mb-5 flex h-12 w-12 items-center justify-center rounded-xl bg-[var(--color-primary)] text-2xl text-white" aria-hidden="true">◷</div>
            <h2 className="text-xl font-extrabold text-[var(--color-text)]">Apontamento de horas</h2>
            <button type="button" onClick={openBanco1} className="ui-button-primary mt-6 w-full">Entrar</button>
          </article>
        </div>
      </section>
    </main>
  )
}
