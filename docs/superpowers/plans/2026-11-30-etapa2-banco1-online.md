# Etapa 2 — Banco 1 online para o colaborador

> **Para o executor:** use `superpowers:executing-plans` e conclua cada item com teste, verificação e um commit separado.

**Objetivo:** fazer a sessão corporativa usar o perfil real e tornar histórico, dashboard, formulário e RDO coerentes com `banco1_time_entries`, sem alterar dados ou schema de produção.

**Branch:** `codex/etapa2-banco1-online`

**Regra de commits:** exatamente um commit por item numerado do pedido. Documentação e testes de cada item entram no commit do próprio item.

## Itens

1. **Sessão corporativa e perfil real**
   - Testar que o caminho corporativo não lê nem grava `profileService`.
   - Fazer `useProfile` derivar identidade e atribuição de `CorporateProfile`/`CorporatePerson`.
   - Remover a criação de perfil corporativo em localStorage do provider.
   - Manter o caminho demo intacto.

2. **Histórico Supabase com filtros e mutações**
   - Remover a guarda que transforma o histórico corporativo em vazio.
   - Usar o id do perfil corporativo como `collaboratorId`.
   - Manter paginação e acrescentar filtros de projeto, atividade, situação e função contratual no serviço remoto.
   - Encaminhar editar, duplicar e cancelar para o serviço Supabase e evitar aprovações locais no corporativo.

3. **Visão geral/calendário online**
   - Reutilizar consultas de `timeEntryService.listByRange` para o mês/intervalo.
   - Calcular horas apontadas e saldos a partir do banco.
   - Centralizar jornada padrão de 528 min úteis e zero no fim de semana.
   - Garantir que sábado/domingo sem apontamento não sejam pendências.

4. **Remoção de código primário/secundário**
   - Remover campos do formulário, tipos de entrada, validação, normalização, payloads, filtros, cartões de histórico e RDO/exportações.
   - Preservar as colunas legadas no banco e ignorar seus valores no frontend.
   - Atualizar testes que ainda descrevem os campos removidos.

5. **Validações de data**
   - Garantir que o caminho corporativo não busque perfil, feriados, eventos ou competência em localStorage/fixtures.
   - Preservar validações técnicas de formato, futuro, intervalo e duração.
   - Não inventar regra de fechamento/feriados; documentar a dependência como pendência se não houver fonte definida.

6. **Detalhamento e RDO**
   - Criar constante de 1500 caracteres e usar no textarea, contador e validação.
   - Remover RDO de campos primário/secundário.
   - Cobrir geração PDF/Word com 1500 caracteres e registrar resultado do layout.

7. **Rodapé da sidebar**
   - Trocar o texto local-only pela mensagem de armazenamento seguro no servidor.
   - Atualizar teste de interface.

8. **Validação final**
   - Rodar typecheck, testes API, testes frontend e build com comandos disponíveis no ambiente.
   - Revisar diff/segredos, status da branch e publicar para Preview.
