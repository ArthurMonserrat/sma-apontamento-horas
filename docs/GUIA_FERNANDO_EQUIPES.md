# Guia rápido — equipes e pré-cadastros

Este guia é para a área da diretoria. As pessoas que ainda não fizeram o primeiro login aparecem como **aguardando primeiro acesso** e não são criadas no Microsoft/Supabase Auth por esta tela.

## Criar ou editar uma equipe

1. Acesse **Diretoria → Equipes**.
2. Clique em **Nova supervisão** ou abra uma equipe existente para editar.
3. Escolha primeiro o **departamento da supervisão** — ele é obrigatório.
4. Informe o nome da supervisão.
5. Em **Supervisor**, pesquise e selecione um diretor/supervisor ativo ou uma pessoa pré-cadastrada identificada como **aguardando primeiro acesso**. Supervisores adicionais usam a mesma lista.
6. Em **Colaboradores**, selecione as pessoas do departamento. A busca e a contagem consideram perfis que já fizeram login e pré-cadastros pendentes.
7. Salve em **Salvar no banco**. Departamento, equipe, supervisores e pré-cadastros são gravados em uma única operação.

As pessoas aguardando o primeiro acesso ficam vinculadas ao pré-cadastro. Quando fizerem o primeiro login corporativo, o sistema aplica automaticamente a equipe, o papel de supervisor/colaborador, o departamento, o cargo e o acesso ao Banco 1 definidos no pré-cadastro.

## Cuidados

- Não crie um usuário manualmente no Auth para substituir um pré-cadastro.
- Se a pessoa não aparecer, confira se o e-mail corporativo, o papel solicitado e o vínculo com o departamento estão corretos no pré-cadastro.
- Supervisões antigas sem departamento podem ser abertas em **Editar** e receber um departamento. Não existe mais uma etapa separada de “Vincular equipe”.
- Campo e Automação são departamentos diferentes; eles apenas compartilham o mesmo grupo de atividades.
- Uma pessoa sem departamento não é bloqueada no apontamento, mas verá o aviso para falar com o supervisor até o cadastro ser corrigido.
