# Correção em lote do Banco 1 e catálogo organizacional Implementation Plan

> **Para agentes de implementação:** usar `superpowers:executing-plans` para executar este plano tarefa a tarefa. Cada tarefa deve ser verificada antes de avançar.

**Objetivo:** concluir as regras de cargo, departamentos, atividades, pré-cadastro, feriados, segurança e operação do Banco 1 sem aplicar migrations em produção.

**Arquitetura:** migrations novas e idempotentes mantêm o histórico de cargo, departamento da pessoa, catálogo oficial, pré-cadastros e feriados; RPCs protegidas permanecem como fonte dos números. O frontend apenas consulta e apresenta dados do Supabase no modo corporativo.

**Especificação:** `docs/superpowers/specs/2026-12-01-cargo-workload-balance-batch-design.md`

## Restrições globais

- Trabalhar em `codex/cargo-workload-balance`.
- Não aplicar migration em produção nesta execução.
- Não fazer merge na `main` nem deploy de produção.
- Não remover nem alterar Banco 2.
- Não apagar dados existentes.
- `CANCELLED` e `REJECTED` ficam fora dos totais; `REJECTED` permanece visível no histórico.
- Campo e Automação são departamentos distintos que usam o mesmo grupo de atividades.
- A contagem oficial é 11/69/60/21, total 161.
- O DOCX é versionado em `docs/Atividades_dos_Departamentos.docx`.

## Tarefas

### Tarefa 1 — Reconciliação, desenho e fontes

- Conferir `origin/main` após `git fetch`.
- Renomear migrations locais para as versões efetivamente aplicadas, preservando conteúdo.
- Registrar diferenças e procedimento em `docs/MIGRATIONS.md`.
- Versionar o DOCX fornecido.
- Criar `README.md` e `docs/BACKUP.md` com nomes de variáveis, deploy, migrations e backup.

### Tarefa 2 — Contratos de cargo, departamento e atividades

- Ajustar cargo vazio para 8h e rótulos.
- Criar migration consolidada com `profiles.department_id`, histórico de departamento, catálogo, 161 atividades e vínculos de equipe.
- Classificar ausências por `activity_type`.
- Criar testes estáticos de contagem, ordem, duplicidades, normalização de texto e preservação de legado.

### Tarefa 3 — Saldo, rejeitados e feriados

- Corrigir todas as RPCs e relatórios para ignorar `CANCELLED` e `REJECTED` nos totais.
- Manter rejeitados visíveis no histórico.
- Criar tabela de feriados, carga nacional 2026/2027 e RPC sem parâmetro de feriados vindo do frontend.
- Garantir primeiro apontamento válido, hoje/futuro fora do saldo e regras de ausência.

### Tarefa 4 — Departamento da pessoa, pré-cadastro e telas administrativas

- Resolver atividades pelo `profiles.department_id`, inclusive sem equipe.
- Restringir membros de equipe ao departamento da equipe.
- Registrar mudanças de departamento e remoção de equipe sem apagar histórico.
- Corrigir pré-cadastro por e-mail/UPN case-insensitive e manter escrita via diretoria.
- Exibir departamento/equipe no perfil e na sidebar.

### Tarefa 5 — Segurança e operação

- Auditar as funções `SECURITY DEFINER` apontadas pelo advisor.
- Revisar grants/RLS e criar testes negativos com rollback.
- Confirmar que `access_preapprovals` não é usada pelo cliente.
- Inspecionar configuração de login Microsoft versus e-mail/senha sem alterar o painel.
- Tornar GitHub Pages manual apenas e documentar a despublicação.

### Tarefa 6 — Qualidade, backup e performance

- Criar script de backup fora do fluxo do app, sem exibir segredos.
- Gerar modelo `.xlsx` atualizado com departamento obrigatório e equipe opcional.
- Aplicar lazy loading para PDF, RDO, supervisor e diretoria.
- Executar auditoria de dependências, typecheck, testes e build.
- Medir consultas com dados sintéticos somente em transação com rollback.
- Gerar RDO de dados reais; verificar PDF visualmente e Word estruturalmente.

### Tarefa 7 — Pré-checagem, aprovação e entrega

- Fazer backup local das tabelas existentes afetadas.
- Registrar contagens e pré-checagens no banco de produção.
- Mostrar o SQL consolidado e autoavaliar critérios de segurança/idempotência.
- Parar aguardando aprovação antes de aplicar qualquer migration.
- Atualizar PR #56 e gerar preview sem cache, sem merge.

## Verificação final

- `npm run typecheck`
- `npm run test:api`
- `npm run test:frontend`
- `npm run build`
- testes de segurança SQL em transação com rollback, sem aplicação de migration
- inspeção do preview e roteiro de teste para colaborador, supervisor e diretoria
