# Correção em lote do Banco 1 e catálogo organizacional

## Objetivo

Concluir o Banco 1 na branch `codex/cargo-workload-balance`: reconciliar o histórico do repositório, calcular saldo exclusivamente no banco, associar atividades ao departamento da pessoa, carregar as 161 atividades oficiais, aplicar pré-cadastro por e-mail/UPN, registrar feriados nacionais e entregar backup, documentação, testes e preview sem aplicar migrations em produção.

## Fonte oficial das atividades

O arquivo `docs/Atividades_dos_Departamentos.docx` é a fonte oficial. A distribuição confirmada é grupo Campo e Automação 11, Estudos 69, Projetos 60 e Civil 21, totalizando 161. Os departamentos Campo e Automação compartilham um único grupo estável; as 12 duplicidades permanecem uma vez em cada grupo de origem.

## Decisões

- Cargo vazio ou nulo equivale a 8 horas de segunda a sexta e aparece como `Cargo não informado (8h)`.
- O trigger de histórico de cargo falha a alteração do perfil quando não consegue registrar o histórico.
- `profiles.department_id` é a fonte do departamento da pessoa; a equipe deve pertencer ao mesmo departamento.
- O supervisor administra somente exceções em `workloads`; cargo e histórico são da diretoria.
- `CANCELLED` e `REJECTED` não entram em totais, mas `REJECTED` continua visível no histórico do colaborador.
- Férias e folga de campo zeram a carga prevista; folga descontada mantém o débito.
- Feriados são tabelados no banco, inicialmente nacionais de 2026 e 2027, válidos para todos os colaboradores.
- Banco 2 permanece no repositório, mas nenhum fluxo do Banco 1 deve depender dele.
- Nenhuma migration será aplicada em produção nesta execução; a aprovação ficará bloqueada até a apresentação do SQL, backup, pré-checagens e autoavaliação.

## Segurança e preservação

As migrations são transacionais, idempotentes, usam RLS nas tabelas novas, fixam `search_path` nas funções `SECURITY DEFINER`, validam o chamador e terminam com `notify pgrst, 'reload schema'`. Não alteram dados existentes, não removem colunas e não modificam triggers, constraints ou políticas de `banco1_time_entries` salvo correção estritamente necessária para rejeitados.

## Fora do escopo

Não remover Banco 2, não alterar papéis, não fazer merge na `main`, não fazer deploy de produção, não criar staging e não aplicar migrations no Supabase antes da aprovação explícita.
