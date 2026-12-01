# Cargo, histórico de jornada e saldo por regra única — desenho técnico

## Intento

Fazer o Banco 1 calcular saldo, débitos, extras e dias pendentes com uma única regra no PostgreSQL, usando o cargo do colaborador como origem da carga horária e `public.workloads` apenas para exceções individuais cadastradas pela supervisão. O frontend exibirá os resultados da RPC e não recalculará números de saldo.

## Evidências atuais

- A `main` de produção está no merge `3bddb322534b0cbc52ec468cc5147bc1270dfc75`.
- O snapshot inicial do cargo usa o primeiro apontamento válido, com status diferente de `CANCELLED` e `REJECTED`; `public.profiles.created_at` não participa do início do saldo.
- Cargos atuais: 3 `Engenheiro`, 1 `Desenhista`, 2 `Estagiário` e 10 nulos. Não há atualmente `Estagiária`, `Estágio` ou `Estagiário 4h`.
- `public.workloads` existe, tem zero registros e já possui colunas de minutos por dia da semana da migration anterior.
- `public.banco1_time_off_requests` existe, mas está sem registros.
- A RPC `public.banco1_get_balance_summary` já existe e será substituída de forma idempotente por uma versão compatível com o novo histórico.

## Decisões

1. **Fonte numérica:** uma função SQL privada de jornada efetiva e duas RPCs públicas — uma para dias do calendário e outra para o resumo agregado — serão a fonte dos números. O frontend apenas transforma as linhas retornadas em componentes.
2. **Mapeamento cargo → carga:** cargo vazio/nulo não possui carga; textos normalizados de estagiário com `4h`, `4 horas` ou equivalente recebem 240 minutos; textos de estagiário sem 4h, incluindo formas femininas e sem acento, recebem 360; qualquer outro cargo preenchido recebe 480.
3. **Histórico de cargos:** criar `public.banco1_job_title_history`, sem expor acesso direto ao cliente. A migration insere o cargo atual de cada perfil com início no primeiro apontamento válido; perfis sem apontamento entram quando houver uma mudança de cargo. Triggers de inserção/alteração de perfil mantêm novas vigências sem apagar histórico.
4. **Exceções:** `public.workloads` continua sendo a tabela de exceções individuais. Uma exceção vigente prevalece sobre o cargo; a carga de exceção usa os minutos semanais já suportados pela tabela, com sábado e domingo sempre zero. O colaborador lê apenas suas linhas; supervisor lê/gerencia membros supervisionados; diretoria lê/gerencia todos.
5. **Saldo:** o intervalo do saldo começa no primeiro apontamento válido; o dia atual não entra no acumulado nem em dias pendentes. O cartão do dia usa o resultado diário do banco.
6. **Ausências:** solicitações `APPROVED` de `banco1_time_off_requests` neutralizam a carga nos dias do intervalo. `REJECTED` e `CANCELLED` não neutralizam nem contam como jornada.
7. **Apontamentos:** somente status diferentes de `CANCELLED` e `REJECTED` entram como horas trabalhadas. Fins de semana e feriados têm carga esperada zero, não bloqueiam gravação e horas apontadas neles aparecem como extras.
8. **Feriados:** a lista de datas continuará sendo fornecida pelo provider de feriados existente ao chamar a RPC; a soma e toda classificação numérica permanecem no PostgreSQL. A integração oficial de feriados não faz parte deste escopo.
9. **Supervisor:** a tela passa a consultar a carga derivada do cargo e permite somente registrar/alterar exceção com vigência; cadastro em lote e presets deixam de ser usados.
10. **Perfil:** adicionar card de carga efetiva com carga, segunda a sexta, origem e vigência; remover duplicidade do título e ajustar espaçamento do tutorial.

## Decisões operacionais

- Uma alteração de cargo feita pela diretoria passa a valer na data corrente de São Paulo. Duas alterações no mesmo dia mantêm apenas a última fotografia daquele dia.
- Um snapshot com cargo nulo ou vazio documenta o perfil, mas não é uma vigência de carga efetiva. O saldo só começa na primeira vigência com cargo reconhecido ou exceção cadastrada.
- A RPC diária recebe o intervalo solicitado; a RPC agregada retorna esse intervalo, e o dashboard faz uma chamada adicional para o acumulado desde a primeira vigência. Assim, os cartões de mês/intervalo e total têm contratos explícitos.
- Datas futuras podem aparecer no calendário com carga prevista, mas não geram trabalhado, déficit, saldo ou dia pendente. O dia atual também fica fora do acumulado.
- `pending_days` conta somente dia passado, com carga positiva e nenhum apontamento contável. Apontamento parcial gera déficit, mas não é contado como dia pendente.
- O saldo líquido é `worked_minutes - expected_minutes`; extras e débitos são detalhados sem impedir a compensação no saldo líquido.
- Ausência aprovada zera a carga esperada. Apontamentos contáveis no mesmo intervalo continuam sendo horas trabalhadas e, com expectativa zero, aparecem como extras.
- Exceções podem ser agendadas para uma vigência futura ou lançadas para uma data passada pelo gestor; uma data passada recalcula o saldo daquele período, sem alterar apontamentos ou registros de cargo já existentes.
- O contrato de dias retornará `date`, `workload_defined`, `workload_source`, `expected_minutes`, `worked_minutes`, `regular_minutes`, `extra_minutes`, `missing_minutes`, `balance_minutes`, `is_future`, `is_holiday` e `absence_type` para permitir calendário e cartões sem fórmula local.

## Fluxo técnico

1. O login corporativo carrega perfil, cargo e equipe.
2. O serviço de carga busca a exceção vigente e a carga derivada do histórico de cargo.
3. `banco1_get_balance_days` gera apenas o intervalo solicitado, aplica fins de semana, feriados, ausências, data atual e status de apontamentos, e retorna os valores diários.
4. `banco1_get_balance_summary` agrega a mesma fonte para o período solicitado, incluindo o acumulado desde a primeira vigência.
5. Dashboard, histórico, supervisor, diretoria e perfil consomem esses resultados sem implementar outra fórmula de saldo.

## Segurança e migration

- A migration será uma transação única, idempotente e terminará com `notify pgrst, 'reload schema'`.
- Não fará `DELETE`, `UPDATE`, `DROP TABLE`, `DROP COLUMN` nem mudança de tipo em tabelas existentes; somente criará a tabela de histórico e inserirá seus snapshots iniciais.
- Não modificará triggers, constraints ou políticas de `banco1_time_entries`.
- RPCs `SECURITY DEFINER` terão `search_path` fixo, validarão `auth.uid()` e o escopo colaborador/supervisor/diretoria dentro da função, e terão `EXECUTE` somente para `authenticated`.
- Antes de aplicar em produção serão apresentados o SQL, pré-checagens, backup local das tabelas afetadas e autoavaliação dos critérios. A aplicação ficará aguardando aprovação.

## Testes de aceite

- Carga de 8h, Estagiário 6h e Estagiário 4h 4h.
- Cargos com variações de acento/gênero e cargo sem definição.
- Débito diário sem apontamento, apontamento parcial e extra.
- Fim de semana, feriado e dia atual fora do acumulado.
- Folga, férias e afastamento aprovados sem débito; rejeitados/cancelados ignorados.
- Mudança de cargo no meio do mês mantendo a carga anterior nos dias anteriores.
- Exceção do supervisor prevalecendo sobre o cargo.
- Segurança das RPCs para colaborador, supervisor e diretoria.
- Card de carga no perfil, tela de exceção do supervisor, typecheck, testes frontend/API e build.

## Fora do escopo

- Aplicar migration em produção sem aprovação explícita.
- Alterar ou apagar linhas existentes em tabelas já existentes.
- Criar fonte oficial de feriados ou mudar papéis de usuários.
- Fazer merge na `main` ou deploy de produção.
