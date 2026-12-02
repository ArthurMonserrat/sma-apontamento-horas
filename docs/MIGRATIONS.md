# Migrations e reconciliação

## Regra de operação

Este repositório não aplica migrations automaticamente em produção. A sequência segura é:

1. conferir a branch e o estado do banco;
2. fazer o backup JSON local das tabelas afetadas;
3. revisar o SQL consolidado e executar as pré-checagens somente leitura;
4. obter aprovação explícita;
5. colar o SQL no SQL Editor do projeto correto, dentro da transação;
6. rodar as verificações pós-aplicação e os testes de segurança com `rollback`.

Não usar `db push`, `migration repair`, `reset`, `pull`, `push` ou `merge` como substitutos dessa sequência.

## Versões reconciliadas

Os arquivos abaixo receberam o timestamp que já consta no histórico `supabase_migrations.schema_migrations` de produção. O conteúdo foi preservado; a mudança de nome evita que o Supabase tente reaplicá-los com uma versão fictícia.

| Conteúdo | Nome local reconciliado |
| --- | --- |
| Banco 2 | `20261031203544_banco2_time_entries.sql` |
| faixa de horários | `20261125055346_banco1_entry_time_range.sql` |
| catálogo de projetos | `20261127034836_banco1_project_catalog.sql` |
| agenda do catálogo | `20261127040655_banco1_project_catalog_schedule.sql` |
| horários obrigatórios | `20261127043044_banco1_entry_times_required.sql` |
| cargas individuais e saldo | `20261201122218_banco1_individual_workloads_and_balance.sql` |

O histórico também contém a migration de títulos do catálogo `20261127051937_banco1_project_catalog_titles.sql`.

## Migrations do pacote atual

- `20261201120000_banco1_role_workloads_and_balance.sql`: modelo de carga por cargo, histórico de cargos, saldo por primeiro apontamento válido e RLS/RPCs de carga.
- `20261201130000_banco1_departments_activities_preregistration.sql`: estrutura base de departamentos, grupos, atividades e pré-cadastro.
- `20261201140000_banco1_official_catalog_departments_holidays.sql`: departamentos independentes (Campo e Automação compartilham o grupo de atividades), departamento no perfil, histórico de departamento, catálogo DOCX de 161 itens, tipos de ausência, feriados, RPCs finais e filtro de `CANCELLED`/`REJECTED`.

As duas primeiras migrations novas são pré-requisitos da terceira. Nenhuma delas foi aplicada em produção nesta execução. A migration final contém `begin; ... commit; notify pgrst, 'reload schema';` e precisa ser aprovada junto com as demais.

## Compatibilidade

As tabelas e regras existentes de `banco1_time_entries` não são alteradas pelo pacote. A assinatura principal nova de saldo não recebe feriados do frontend; o frontend correspondente já foi ajustado para consultar os feriados armazenados no banco. A migration final mantém uma sobrecarga legada de quatro argumentos, que ignora o array recebido e delega ao mesmo cálculo baseado no banco, para permitir rollback seguro do frontend anterior.
