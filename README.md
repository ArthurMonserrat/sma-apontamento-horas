# SM&A — Apontamento de horas

Aplicação React + Supabase para apontamento do Banco 1, histórico, calendário, saldo, cargas horárias por cargo, equipes, departamentos e atividades oficiais. A sessão corporativa usa o Supabase como fonte dos registros; o modo demonstração usa os fixtures locais do frontend.

## Executar localmente

Requisitos: Node.js 24, npm ou pnpm.

```powershell
npm install
npm --prefix frontend install
npm --prefix frontend run dev
```

Para a API local, use o projeto Vercel ou execute os testes da raiz. Os nomes de variáveis são:

- `SUPABASE_URL`
- `SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY` — somente API/scripts administrativos; nunca no frontend
- `AZURE_TENANT_ID`
- `CORPORATE_AUTHORIZATION_READY`
- `ENABLE_LEGACY_MSAL`
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY`
- `VITE_SUPABASE_ALLOWED_REDIRECTS`
- `VITE_MSAL_CLIENT_ID`
- `VITE_MSAL_TENANT_ID`

## Qualidade

```powershell
npm run typecheck
npm run test:api
npm run test:frontend
npm run build
```

## Banco e deploy

As migrations ficam em `supabase/migrations`. O histórico local foi reconciliado com o histórico de produção; veja [docs/MIGRATIONS.md](docs/MIGRATIONS.md). Antes de aplicar qualquer migration, faça o backup descrito em [docs/BACKUP.md](docs/BACKUP.md). Não use `db push` nem `migration repair` neste projeto sem uma decisão operacional específica.

O deploy de preview é feito pela Vercel a partir da branch. A publicação do GitHub Pages é manual (`workflow_dispatch`) e não é disparada por push na `main`.

## Fonte oficial das atividades

`docs/Atividades_dos_Departamentos.docx` contém as 161 atividades oficiais: o grupo Campo e Automação (11), Estudos (69), Projetos (60) e Civil (21). Campo e Automação são departamentos distintos que compartilham o primeiro grupo; as duplicidades permanecem dentro de cada grupo de origem.
