# Progresso — Etapa 2 Banco 1 online

- [x] Branch isolada criada a partir de `origin/main`.
- [x] Dependências instaladas via `pnpm` sem alterar lockfiles.
- [x] Baseline: typecheck passou; API 88/88 passou; frontend 478/478 passou executando Vitest diretamente.
- [x] Item 1 — sessão corporativa e perfil real. Commit `c2efd93`.
- [x] Item 2 — histórico Supabase. Commit `83f2cdb`.
- [x] Item 3 — Visão geral/calendário. Commit `3ed0db8`.
- [x] Item 4 — remoção de códigos primário/secundário. Commit `4846239`.
- [x] Item 5 — validações de data. Commit `44b8d06`.
- [x] Item 6 — detalhamento e RDO. Commit `2152f04`.
- [x] Item 7 — rodapé da sidebar. Commit `714d53d`.
- [x] Item 8 — validação final da etapa anterior: frontend 483/483, API 88/88, typechecks raiz/frontend e build Vite/PWA passaram; push e Preview pendentes.

## Ajuste de carga individual — 2026-12-01

- [x] Decisão de negócio atualizada: não existe jornada global; cada colaborador terá versões de carga por dia útil, com sábado/domingo zero.
- [x] Migration idempotente criada para colunas semanais, RLS de gestão e RPC agregada; não aplicada em produção.
- [x] Frontend ajustado para carga real, ausência de carga, feriados/fins de semana e supervisor.
- [x] Validação: frontend 491/491, API 88/88, typechecks e build Vite/PWA passaram.
- [x] Medição sintética: varredura diária de 46.384 dias em 272,443 ms; caminho agregado em 0,257 ms no mock, uma RPC.

## Decisões registradas

- Não há jornada padrão global. A vigência da primeira carga do colaborador inicia o saldo.
- A migration `20261130130000_banco1_individual_workloads_and_balance.sql` foi criada no repositório e não foi aplicada contra o banco.
