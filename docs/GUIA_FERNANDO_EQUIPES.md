# Guia rápido — equipes e pré-cadastros

Este guia é para a área da diretoria. As pessoas que ainda não fizeram o primeiro login aparecem como **aguardando primeiro acesso** e não são criadas no Microsoft/Supabase Auth por esta tela.

## Criar ou editar uma equipe

1. Acesse **Diretoria → Equipes**.
2. Clique em **Nova equipe** ou abra uma equipe existente para editar.
3. Informe o nome da equipe e o supervisor.
4. Selecione o **departamento da supervisão**. A lista de pré-cadastrados é filtrada por esse departamento.
5. Em **Colaboradores**, selecione os perfis que já fizeram login e, quando necessário, marque também as pessoas identificadas como **aguardando primeiro acesso**.
6. Salve a equipe.

As pessoas aguardando o primeiro acesso ficam vinculadas ao pré-cadastro. Quando fizerem o primeiro login corporativo, o sistema aplica automaticamente a equipe, o departamento, o cargo e o acesso ao Banco 1 definidos no pré-cadastro.

## Cuidados

- Não crie um usuário manualmente no Auth para substituir um pré-cadastro.
- Se a pessoa não aparecer, confira se o e-mail corporativo e o departamento estão corretos no pré-cadastro.
- Campo e Automação são departamentos diferentes; eles apenas compartilham o mesmo grupo de atividades.
- Uma pessoa sem departamento não é bloqueada no apontamento, mas verá o aviso para falar com o supervisor até o cadastro ser corrigido.
