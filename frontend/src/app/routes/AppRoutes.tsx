import { lazy, Suspense, type ReactNode } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { AppLayout } from '../layouts/AppLayout'
import { ColaboradorPage } from '../../pages/collaborator/ColaboradorPage'
import { HistoricoPage } from '../../pages/collaborator/HistoricoPage'
import { EcosystemLogin } from '../../pages/access/EcosystemLogin'
import { NovoApontamentoPage } from '../../pages/collaborator/NovoApontamentoPage'
import { PerfilPage } from '../../pages/collaborator/PerfilPage'
import { ProtectedRoute } from '../../features/session/ProtectedRoute'
import { AuthCallbackPage } from '../../pages/access/AuthCallbackPage'

const SupervisorPage = lazy(() => import('../../pages/supervisor/SupervisorPage').then(({ SupervisorPage }) => ({ default: SupervisorPage })))
const DiretoriaPage = lazy(() => import('../../pages/administration/DiretoriaPage').then(({ DiretoriaPage }) => ({ default: DiretoriaPage })))
const EquipesPage = lazy(() => import('../../pages/administration/EquipesPage').then(({ EquipesPage }) => ({ default: EquipesPage })))
const RelatoriosPage = lazy(() => import('../../pages/administration/RelatoriosPage').then(({ RelatoriosPage }) => ({ default: RelatoriosPage })))
const DiretorPerfilPage = lazy(() => import('../../pages/administration/DiretorPerfilPage').then(({ DiretorPerfilPage }) => ({ default: DiretorPerfilPage })))

function DeferredPage({ children }: { children: ReactNode }) {
  return <Suspense fallback={<main className="flex min-h-screen items-center justify-center bg-[var(--color-background)] p-6 text-[var(--color-text)]"><p role="status">Carregando área…</p></main>}>{children}</Suspense>
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<EcosystemLogin />} />
      <Route path="/auth/callback" element={<AuthCallbackPage />} />
      <Route path="/login" element={<Navigate to="/" replace />} />
      <Route path="/colaborador" element={<ProtectedRoute allowedRoles={['COLLABORATOR']}><AppLayout /></ProtectedRoute>}>
        <Route index element={<ColaboradorPage />} />
        <Route path="apontamentos/novo" element={<NovoApontamentoPage />} />
        <Route path="apontamentos/:entryId/editar" element={<NovoApontamentoPage />} />
        <Route path="historico" element={<HistoricoPage />} />
        <Route path="perfil" element={<PerfilPage />} />
      </Route>
      <Route path="/supervisor" element={<ProtectedRoute allowedRoles={['SUPERVISOR']}><DeferredPage><SupervisorPage /></DeferredPage></ProtectedRoute>} />
      <Route path="/administracao" element={<ProtectedRoute allowedRoles={['DIRECTOR_ADMIN']}><DeferredPage><DiretoriaPage /></DeferredPage></ProtectedRoute>} />
      <Route path="/administracao/equipes" element={<ProtectedRoute allowedRoles={['DIRECTOR_ADMIN']}><DeferredPage><EquipesPage /></DeferredPage></ProtectedRoute>} />
      <Route path="/administracao/relatorios" element={<ProtectedRoute allowedRoles={['DIRECTOR_ADMIN']}><DeferredPage><RelatoriosPage /></DeferredPage></ProtectedRoute>} />
      <Route path="/administracao/perfil" element={<ProtectedRoute allowedRoles={['DIRECTOR_ADMIN']}><DeferredPage><DiretorPerfilPage /></DeferredPage></ProtectedRoute>} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
