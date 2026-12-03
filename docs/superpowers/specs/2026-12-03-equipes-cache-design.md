# Desenho: equipes da diretoria e atualização imediata do dashboard

## Diagnóstico

`banco1_people()` é uma RPC de perfis já criados e, para o Fernando, retorna 16
pessoas. Os pré-cadastros ficam em `banco1_collaborator_preregistrations`, mas a
tela só os consulta como colaboradores e só quando um departamento opcional é
selecionado. Com isso, os 18 supervisores pré-cadastrados nunca aparecem no
select de supervisor.

## Decisões

1. A tela passa a usar um candidato unificado: perfil ativo ou pré-cadastro
   pendente. Pré-cadastros mostram `aguardando primeiro acesso`.
2. O departamento será o primeiro campo obrigatório. A lista de colaboradores
   será filtrada pelo departamento e terá busca por nome e contagem.
3. Um único RPC de diretoria recebe departamento, perfis e pré-cadastros de
   colaboradores/supervisores. A operação fica transacional no banco e elimina
   a chamada separada de vinculação.
4. Uma tabela nova registra o papel de pré-cadastros de supervisão por equipe.
   Um trigger security definer aplica o papel e o vínculo ao primeiro login,
   sem criar usuários em `auth.users`.
5. O cache do dashboard terá uma notificação compartilhada de mutação. Criar,
   editar, duplicar ou cancelar invalida todas as faixas afetadas e o resumo
   acumulado; o dashboard mantém os dados atuais visíveis enquanto atualiza.
   O cache curto de consultas do histórico também é invalidado pelo serviço.

## Segurança do banco

A migration nova só cria estruturas e funções idempotentes; não altera
`banco1_time_entries`, seus triggers ou suas políticas. As tabelas novas terão
RLS e nenhuma escrita direta para `anon`/`authenticated`. As RPCs serão
`SECURITY DEFINER`, com `search_path` fixo e checagem explícita de diretoria.
Antes da aplicação serão feitos backup JSON, pré-checagens, autoavaliação,
verificações pós-aplicação e testes de leitura/escrita indevida com rollback.
