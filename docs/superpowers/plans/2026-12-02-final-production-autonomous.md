# Execução autônoma final até produção — plano de implementação

> Executar com `superpowers:executing-plans`, tarefa a tarefa, sem aguardar confirmações intermediárias. Parar apenas por falha das checagens de segurança definidas pelo usuário ou por regra de negócio não definida.

**Objetivo:** atualizar o PR #56 para suportar departamentos N:N, atividades unificadas por pessoa, primeiro login por e-mail/UPN/nome, pré-cadastro da planilha e regras de cargo/saldo já aprovadas; aplicar com backup, testar, fazer merge e acompanhar produção com rollback.

**Especificação:** `docs/superpowers/specs/2026-12-02-final-production-autonomous-design.md`

## Restrições globais

- Trabalhar em `codex/cargo-workload-balance`; preservar alterações não relacionadas já existentes.
- Não expor valores de segredos.
- Backup completo com `scripts/backup-banco1.mjs` antes de cada mudança no banco.
- Migrations transacionais, idempotentes, sem apagar/alterar dados existentes e sem tocar triggers, constraints ou RLS de `banco1_time_entries`; terminar com `notify pgrst, 'reload schema'`.
- Toda carga de dados terá prévia, validação e contagem antes da gravação.
- Não criar equipes; não rebaixar diretores/supervisores existentes; não alterar o workflow do GitHub Pages.

## Tarefa 1 — baseline, ledger e contrato de dados

**Arquivos:** ledger do plano, testes de migration, scripts de importação/backup quando necessários.

- Criar/atualizar o ledger deste plano.
- Confirmar branch, PR, migrations remotas, contagens atuais e deployment de produção para rollback.
- Inspecionar a planilha com a skill de planilhas sem editá-la.
- Criar testes estáticos falhos para N:N, união de atividades e resolução de pré-cadastro.
- Commitar o contrato/testes antes da implementação.

## Tarefa 2 — migration N:N, catálogo e JIT

**Arquivos:** nova migration `supabase/migrations/20261202120000_banco1_multi_department_preregistration.sql`, testes SQL/API.

- Criar tabelas novas de vínculo atual e histórico com RLS.
- Backfill apenas por `insert ... on conflict do nothing` a partir do legado, sem alterar tabelas existentes.
- Corrigir RPCs de catálogo, pessoas, equipes e pré-cadastro para usar a relação N:N.
- Fazer a busca de primeiro login por e-mail/UPN case-insensitive; fallback por nome normalizado somente com exatamente um resultado.
- Preservar a sobrecarga legada de saldo sem default no quarto parâmetro.
- Testar autorização colaborador/supervisor/diretoria e ausência de escrita direta.
- Commitar.

## Tarefa 3 — frontend e fluxo de atividades/perfil

**Arquivos:** `frontend/src/features/time-entries/**`, `frontend/src/features/organization/**`, `frontend/src/features/corporate/**`, páginas de perfil/diretoria/supervisor e testes.

- Substituir `department_id` único por lista de departamentos/unidades no modelo corporativo.
- Agrupar a união de atividades por departamento, com busca e fallback sem departamento.
- Remover caches demonstrativos/localStorage da sessão corporativa.
- Atualizar administração de departamentos e perfil sem criar tela de equipes nova.
- Cobrir mudanças de departamento refletidas no próximo carregamento do formulário.
- Commitar.

## Tarefa 4 — importação da planilha em produção

**Arquivos:** script de validação/importação e documentação.

- Ler `PreCadastro_SMA_corrigido.xlsx`, aba `Colaboradores`, ignorar `Contratos (adiado)`.
- Validar 205 pessoas, 208 vínculos, e-mails corporativos, departamentos, unidades, cargos, carga e acesso.
- Calcular prévia sem gravar; rejeições somente das categorias previstas (duplicidade, domínio, departamento/cargo inválido).
- Fazer backup imediatamente antes da gravação.
- Gravar por linha, idempotente, sem interromper as demais; atualizar perfis existentes sem rebaixar papéis e criar workloads por cargo/histórico conforme regras já aprovadas.
- Verificar contagens finais e registrar linhas rejeitadas.
- Commitar scripts/documentação, se houver.

## Tarefa 5 — painéis e segurança operacional

- Confirmar variáveis de Preview da Vercel apenas pelos nomes e escopo; nunca imprimir valores.
- Confirmar Auth Microsoft único e Redirect URLs produção + previews; se a API não permitir, registrar instruções exatas do painel e continuar.
- Tentar despublicar GitHub Pages; se faltar permissão, registrar o passo exato sem alterar workflow.
- Auditar vulnerabilidades: corrigir somente dependências de navegador sem major; listar as demais.

## Tarefa 6 — verificação, PR e preview

- Rodar typecheck, testes API, testes frontend e build.
- Atualizar PR #56 com o resumo, limitações e evidências.
- Gerar preview sem cache e validar HTTP/configuração sem expor segredos.

## Tarefa 7 — migrations e carga em produção

- Backup imediatamente antes das migrations.
- Autoavaliar cada critério de segurança; se algum falhar, não aplicar e reportar.
- Aplicar migrations na ordem; verificar schemas, RLS, grants, RPCs, triggers legadas e contagens.
- Backup imediatamente antes da carga da planilha e executar a prévia validada.
- Testar RPCs em transação com rollback, inclusive isolamento de colaborador e supervisor.

## Tarefa 8 — merge, deploy e smoke test

- Registrar deployment de produção atual.
- Confirmar PR mergeable/checks; fazer merge commit do PR #56.
- Acompanhar Vercel até `READY` e confirmar SHA do merge.
- Executar smoke test no domínio de produção, criar/cancelar `TESTE DEPLOY`, verificar histórico/calendário/perfil.
- Se deploy ou smoke falhar, solicitar Instant Rollback ao deployment registrado e reportar o resultado.
- Verificar o workflow do GitHub Pages após o merge sem alterá-lo.

## Critério de conclusão

Só afirmar conclusão após evidência fresca: `npm run typecheck`, `npm run test:api`, `npm run test:frontend`, `npm run build`, verificações SQL pós-migration/carga, status do PR, deployment READY, smoke test e relatório final.
