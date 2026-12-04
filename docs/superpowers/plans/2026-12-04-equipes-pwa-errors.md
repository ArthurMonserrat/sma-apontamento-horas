# Equipes load errors and PWA freshness

## Goal

Diagnose the production Equipes loading failure against the current production Supabase schema, make all screen loads fail visibly with retry instead of hanging, and ensure a new deployment or rollback is detected by the installed PWA.

## Evidence collected

- The current database contains the screen's key RPCs with matching identity arguments and `EXECUTE` for `authenticated`: `banco1_people()`, `banco1_get_activity_catalog()`, `banco1_save_team_directory(uuid,text,uuid,uuid,uuid[],uuid[],uuid[],uuid,uuid[])`, and `banco1_deactivate_team(uuid)`.
- The exact deployment URL `sma-apontamento-horas-732po1mnc-arthur-monserrat.vercel.app` has no matching exact callback in the compiled redirect allowlist, so OAuth is rejected before any screen RPC is sent.
- `OnlineTeamsPanel` catches rejections but has no retry action or console diagnostic. `OrganizationManagementPanel` catches errors but leaves its empty state labelled as loading and has no retry action.
- PWA registration currently uses `autoUpdate` but has no update prompt or visible update state.
- The first branch deployment began before Vercel branch-scoped browser variables were attached; after adding those variables, a fresh preview build is required before Microsoft sign-in validation.

## Plan

1. Add failing component tests for team-load error/retry and organization-load error/retry, including a never-settling load that must time out.
2. Add a reusable bounded-load helper; log actionable errors; show clear alert and retry controls in both screens.
3. Configure PWA registration to prompt on a new worker and add a visible “Nova versão disponível — Atualizar” control that activates the worker and reloads.
4. Add tests for update prompt visibility/activation and safe redirect matching for authorized Vercel preview host patterns while preserving exact origin checks elsewhere.
5. Verify RPC signatures and direct-table policies against production again; no database changes are planned.
6. Run typecheck, frontend/API tests and build; publish a preview, validate login, Equipes, disposable team create/remove, and Arthur's 6h management calendar.
7. Before production merge, record rollback deployment; merge only after preview passes; deploy and rerun the smoke tests; Instant Rollback to `dpl_H8ydejCCtZTuvB9gtfWkVUKDrhQ8` if required by the user's criteria.

## Safety

- Preserve original checkout and its untracked `work/` directory.
- No database writes or migration are planned unless new evidence proves necessary; any such need must follow the previously authorized rehearsal and before/after snapshot process.
- Test team must be removed immediately after verification.
