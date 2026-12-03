# Plano: corrigir equipes e invalidação do cache

## Tarefas

1. Confirmar o diagnóstico no banco e registrar contagens, RPC, RLS e triggers.
2. Escrever testes falhando para: departamento obrigatório, filtro/contagem,
   supervisores pré-cadastrados e payload atômico.
3. Implementar o candidato unificado e a tela de equipes.
4. Criar a migration idempotente para papéis de equipe de pré-cadastros,
   salvamento atômico e aplicação no primeiro login.
5. Escrever testes falhando para invalidar dashboard, saldo e histórico nos
   quatro tipos de mutação.
6. Implementar o barramento de invalidação e conectar o serviço Supabase.
7. Atualizar `docs/GUIA_FERNANDO_EQUIPES.md`.
8. Rodar typecheck, testes e build; revisar diff e publicar a branch.
9. Registrar rollback, validar o preview e testar a migration em produção com
   backup, autoavaliação, aplicação e testes de segurança.
10. Abrir/atualizar PR, fazer merge sem squash, acompanhar produção e executar
    os testes funcionais solicitados. Fazer rollback se qualquer etapa falhar.

## Critérios de verificação

- O supervisor principal e adicionais aceitam perfis e pré-cadastros.
- Departamento é obrigatório e limita colaboradores ao departamento escolhido.
- Uma operação de salvar grava equipe, departamento e pré-cadastros via uma
  única chamada pública.
- O primeiro login aplica equipe e papel pendentes.
- Cada mutação de apontamento atualiza calendário, saldo e histórico sem reload.
- Nenhuma alteração é feita em `banco1_time_entries`.
