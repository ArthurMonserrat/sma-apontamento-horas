# Cargo, histórico de jornada e saldo por regra única — plano de implementação

> **Para agentes de implementação:** usar `superpowers:executing-plans` para executar este plano tarefa a tarefa. Cada tarefa termina com testes e commit próprio.

**Objetivo:** fazer o Banco 1 calcular carga, saldo, débitos, extras e dias pendentes no PostgreSQL, usando cargo como origem e `workloads` como exceção individual, com supervisor, diretoria e colaborador exibindo a mesma regra.

**Arquitetura:** uma tabela nova de histórico de cargos registra as vigências derivadas de `profiles.job_title`; `public.workloads` permanece como exceção individual com RLS de leitura/gestão. Funções SQL privadas calculam a jornada efetiva e RPCs públicas retornam dias e agregados. O frontend consome as RPCs e só formata os resultados.

**Stack:** React 19, TypeScript, Vitest, Supabase/PostgreSQL, Supabase JS, Vite.

**Especificação:** `docs/superpowers/specs/2026-12-01-cargo-workload-balance-design.md`

## Restrições globais

- Saldo, débitos, extras e dias pendentes devem vir sempre de RPC/função SQL; `business.ts` não calcula números.
- `profiles.created_at` é a data inicial de referência; cargo nulo não é carga efetiva.
- Cargo comum = 480 min, Estagiário = 360 min, Estagiário 4h = 240 min; variações de acento/gênero devem ser normalizadas.
- Sábado, domingo e feriado têm expectativa zero; apontamentos nesses dias são permitidos e contam como extra.
- O dia atual e datas futuras não geram débito, saldo ou pendência.
- `CANCELLED` e `REJECTED` não contam como horas trabalhadas.
- Ausência aprovada zera a expectativa; apontamento contável no mesmo dia continua trabalhado e fica como extra.
- Migration transacional, idempotente, sem apagar ou alterar dados existentes em tabelas já existentes, sem tocar `banco1_time_entries`, terminando com `notify pgrst, 'reload schema'`.
- Migration não será aplicada em produção nesta execução; SQL, pré-checagens, backup e autoavaliação serão entregues para aprovação.
- Não fazer merge na `main` nem deploy de produção; criar preview e PR.

## Review Focus

- Cargo nulo ou vazio: não pode criar débito nem exibir carga definida — teste na tarefa 1/4.
- `Estagiária`, `Estágio`, acentos ausentes e `Estagiário 4h`: devem mapear para a categoria correta — teste na tarefa 1/2.
- Ausência aprovada com apontamento contável: expectativa zero e horas como extra — teste na tarefa 2/4.
- Dia atual/futuro e apontamento parcial: sem débito futuro; parcial gera diferença, não dia pendente — teste na tarefa 2/4.
- Tentativas de RPC fora do escopo do colaborador/equipe: erro ou vazio para colaborador e supervisor — teste SQL na tarefa 2.

---

### Tarefa 1: contrato de cargo e carga no frontend

**Arquivos:**
- Modificar: `frontend/src/config/business.ts`
- Modificar: `frontend/src/features/workloads/types.ts`, `frontend/src/features/workloads/domain.ts`
- Testar: `frontend/src/config/business.test.ts`, `frontend/src/features/workloads/domain.test.ts`

**Interfaces:**
- Produz `JOB_TITLE_WORKLOAD_MINUTES`, `normalizeJobTitle`, `getJobTitleWorkloadMinutes` e rótulos de cargo para telas.
- Produz tipos para origem `JOB_TITLE`/`SUPERVISOR_EXCEPTION`, carga efetiva e linhas diárias vindas da RPC.

- [ ] Escrever testes falhos para todas as variações de cargo e para cargo sem definição.
- [ ] Rodar os testes específicos e confirmar falha por ausência do novo contrato.
- [ ] Implementar o mapeamento e os tipos sem qualquer cálculo de saldo.
- [ ] Rodar testes específicos e confirmar sucesso.
- [ ] Commitar `feat: centraliza mapeamento de carga por cargo`.

### Tarefa 2: migration de histórico, exceções e RPCs

**Arquivos:**
- Criar: `supabase/migrations/20261201120000_banco1_role_workloads_and_balance.sql`
- Criar: `supabase/tests/banco1_role_workloads_balance_assertions.sql`
- Testar: `tests/api/roleWorkloadsMigration.test.ts`

**Interfaces:**
- Consome `profiles.created_at`, `profiles.job_title`, `profile_module_access`, `teams`, `team_members`, `banco1_time_entries`, `banco1_time_off_requests` e `workloads` existentes.
- Produz `public.banco1_job_title_history`, `private.banco1_job_title_minutes(text)`, `private.banco1_effective_workload(...)`, `public.banco1_get_balance_days(...)` e a nova assinatura compatível de `public.banco1_get_balance_summary(...)`.

- [ ] Escrever testes de texto da migration: transação, tabela nova, snapshot inicial, trigger de histórico, funções com `search_path=''`, RLS, grants, exclusão de statuses e `notify` final.
- [ ] Rodar `npm run test:api -- --run tests/api/roleWorkloadsMigration.test.ts` e confirmar falha.
- [ ] Implementar SQL idempotente com cargo histórico, mapping normalizado, vigências, exceções, ausências aprovadas, dias/aggregate e autorização interna.
- [ ] Verificar que não há `DELETE`, `DROP COLUMN`, alteração de `banco1_time_entries` ou operação destrutiva em tabela existente.
- [ ] Rodar testes SQL estáticos e confirmar sucesso.
- [ ] Commitar `feat: cria histórico de cargos e saldo SQL`.

### Tarefa 3: serviços corporativos para dias, perfil e ausências

**Arquivos:**
- Modificar: `frontend/src/features/collaborator/infrastructure/balanceSummaryService.ts`
- Criar/modificar: `frontend/src/features/collaborator/infrastructure/balanceDaysService.ts`
- Modificar: `frontend/src/features/workloads/infrastructure/workloadService.ts`
- Criar/modificar: `frontend/src/features/calendar/infrastructure/calendarEventService.ts`
- Testar: serviços correspondentes em `frontend/src/features/**/infrastructure/*.test.ts`

**Interfaces:**
- `balanceSummaryService.get(...)` retorna agregados do banco.
- `balanceDaysService.list(...)` retorna linhas diárias do banco sem recalcular valores.
- `workloadService.getEffective(...)` retorna origem, minutos por dia e vigência do banco.
- `calendarEventService` corporativo converte apenas ausências aprovadas do Supabase em eventos visuais.

- [ ] Escrever testes falhos para conversão de linhas SQL, ausência de fallback numérico local e mapeamento de ausência aprovada/rejeitada/cancelada.
- [ ] Rodar testes e confirmar falha.
- [ ] Implementar chamadas RPC/consultas com tratamento de função ainda não aplicada apenas como erro explícito para produção, mantendo demo isolada.
- [ ] Rodar testes específicos e depois a suíte frontend.
- [ ] Commitar `feat: conecta jornadas e ausências ao Supabase`.

### Tarefa 4: dashboard, calendário e saldo sem cálculo local

**Arquivos:**
- Modificar: `frontend/src/features/collaborator/useCollaboratorDashboard.ts`
- Modificar: `frontend/src/features/collaborator/useDailyDashboard.ts`
- Modificar: `frontend/src/features/collaborator/domain.ts`
- Modificar: `frontend/src/features/calendar/types.ts`, `frontend/src/features/calendar/domain.ts`
- Modificar: `frontend/src/pages/collaborator/ColaboradorPage.tsx`
- Testar: `frontend/src/features/collaborator/useCollaboratorDashboard*.test.tsx`, `frontend/src/features/calendar/domain.test.ts`

**Interfaces:**
- Dashboard corporativo monta `DailySummary` diretamente das linhas da RPC e usa a RPC agregada para cartões.
- `calculateDaySummary`/`calculatePeriodSummary` deixam de ser usados para números corporativos; permanecem apenas para demo/testes locais se necessário.

- [ ] Escrever testes falhos para saldo sem cargo, carga por cargo, ausência, parcial, extra, dia atual/futuro e troca de dia sem nova chamada.
- [ ] Rodar os testes e confirmar falha.
- [ ] Implementar cache por mês, consulta do mês e consulta agregada única desde a vigência; preservar calendário anterior durante troca de mês.
- [ ] Implementar mensagens `Carga horária ainda não definida pelo supervisor` sem fabricar déficit.
- [ ] Rodar testes específicos e suíte frontend.
- [ ] Commitar `refactor: usa saldo e calendário calculados pelo banco`.

### Tarefa 5: tela de cargas do supervisor como exceção

**Arquivos:**
- Modificar: `frontend/src/features/workloads/WorkloadManagementPanel.tsx`
- Modificar: `frontend/src/features/workloads/WorkloadHistory.tsx`
- Modificar: `frontend/src/pages/supervisor/SupervisorPage.tsx`
- Modificar: `frontend/src/features/supervisor/infrastructure/supabaseSupervisorService.ts`
- Testar: `frontend/src/features/workloads/WorkloadManagementPanel.test.tsx`, `frontend/src/features/workloads/WorkloadHistory.test.tsx`

**Interfaces:**
- A tela exibe cargo/carga atual e histórico derivados do banco.
- O formulário grava somente exceção individual com vigência; não cria carga de cargo nem usa presets/lote.

- [ ] Escrever testes falhos para visualização da carga por cargo, origem, histórico e gravação de exceção.
- [ ] Rodar testes e confirmar falha.
- [ ] Implementar a UX de consulta e exceção, incluindo vigências passadas/futuras e sábado/domingo zero.
- [ ] Rodar testes específicos e suíte frontend.
- [ ] Commitar `feat: transforma cargas do supervisor em exceções`.

### Tarefa 6: equipes da diretoria e card de perfil

**Arquivos:**
- Modificar: `frontend/src/pages/administration/EquipesPage.tsx`
- Modificar: `frontend/src/features/profile/ProfileSummary.tsx`
- Modificar: `frontend/src/pages/collaborator/PerfilPage.tsx`
- Criar/modificar: `frontend/src/features/profile/WorkloadSummaryCard.tsx`
- Testar: testes de Equipes, perfil e novo card.

- [ ] Escrever testes falhos para opções `Estagiário (6h)`/`Estagiário 4h (4h)`, card de carga/origem/vigência, título único e espaçamento do tutorial.
- [ ] Rodar testes e confirmar falha.
- [ ] Implementar labels centrais, carregar carga efetiva e ajustar layout sem permitir edição de cargo pelo colaborador corporativo.
- [ ] Rodar testes específicos e suíte frontend.
- [ ] Commitar `feat: exibe carga efetiva no perfil e equipes`.

### Tarefa 7: validações de data, apontamento e relatórios administrativos

**Arquivos:**
- Modificar: `frontend/src/features/calendar/entryDatePolicy.ts`
- Modificar: `frontend/src/features/time-entries/infrastructure/timeEntryValidation.ts`
- Modificar: `frontend/src/features/reports/**`, `frontend/src/features/supervisor/**`, `frontend/src/pages/administration/**` conforme os consumidores encontrados.
- Testar: validações, relatórios, supervisor e diretoria.

- [ ] Escrever testes falhos para salvar em sábado/domingo/feriado, ignorar status cancelado/rejeitado e usar os agregados SQL nas telas administrativas.
- [ ] Rodar testes e confirmar falha.
- [ ] Corrigir somente bloqueios técnicos; não criar regra de fechamento, feriado ou aprovação não definida.
- [ ] Rodar testes específicos e suíte completa.
- [ ] Commitar `fix: alinha datas e saldos administrativos ao banco`.

### Tarefa 8: verificação final, medição e entrega de preview/PR

**Arquivos:**
- Modificar/criar: testes de integração e documentação de entrega somente quando necessário.
- Não aplicar: migration em produção.

- [ ] Rodar typecheck, testes API, testes frontend e build.
- [ ] Medir antes/depois no teste do dashboard, registrando consultas e tempo de carregamento.
- [ ] Fazer autoavaliação da migration item a item e preparar consultas de pré-checagem/pós-aplicação/teste RLS.
- [ ] Criar commit final de testes/documentação.
- [ ] Fazer push da branch e criar preview sem cache.
- [ ] Testar preview como colaborador e diretoria, sem aplicar migration se a produção ainda não a tiver.
- [ ] Abrir PR para `main`, sem merge, com relatório em português, SQL da migration e roteiro de teste.

## Verificação final

- `npm run typecheck`
- `npm run test:api`
- `npm run test:frontend`
- `npm run build`
- Teste manual no preview: colaborador comum, Estagiário, Estagiário 4h, sem cargo, ausência, parcial/extra, cargo alterado e exceção de supervisor.
