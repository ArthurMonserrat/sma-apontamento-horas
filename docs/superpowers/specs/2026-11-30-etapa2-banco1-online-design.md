# Design: Etapa 2 — Banco 1 online para o colaborador

## Contexto

O salvamento corporativo de `banco1_time_entries` já funciona em produção. O histórico e a Visão geral ainda passam por caminhos que dependem de `profile` profissional local, workload local, feriados de demonstração e aprovações em localStorage. A sessão corporativa precisa usar o `auth.uid()` recebido no `CorporateProfile` como único identificador do colaborador e consultar o Supabase para apontamentos.

## Abordagem escolhida

Manter os contratos de serviço existentes e tornar explícita a seleção por sessão:

- sessão corporativa: identidade/atribuição vêm do contrato corporativo, apontamentos vêm de `banco1_time_entries`, calendário usa apenas esses apontamentos e a jornada padrão centralizada;
- sessão de demonstração: os serviços locais existentes continuam disponíveis para os testes e o modo demo;
- o formulário, histórico e dashboard continuam reutilizando `timeEntryService`, mas nenhum caminho corporativo chamará `profileService`, `workloadService`, `holidayProvider`, `calendarEventService` ou `dayApprovalService` locais como fonte de dados;
- regras de autorização e concorrência continuam no Supabase/RLS e nas versões condicionais do serviço remoto.

Essa abordagem reduz a superfície de mudança e evita duplicar autenticação em uma API própria. Não será criado banco novo nem alterado o schema de produção nesta etapa.

## Jornada padrão

Enquanto não existe carga horária individual no contrato corporativo, o código usará uma constante única: 528 minutos de segunda a sexta e 0 minutos aos sábados e domingos. A constante ficará em `frontend/src/config/business.ts`, e a regra de fim de semana será aplicada no domínio do calendário. Feriados, fechamentos de competência e afastamentos corporativos continuarão explicitamente fora do caminho corporativo até existir uma fonte de dados definida; isso será registrado como dúvida de negócio na entrega.

## Perfil corporativo

O hook de perfil montará uma visão somente leitura a partir de `CorporateProfile` e `CorporatePerson`, sem `ensureCorporateProfile`, localStorage ou fixtures. A edição de identidade/equipe não será oferecida na sessão corporativa porque não há contrato de escrita para `profiles`/`teams` no frontend; assinatura continuará sendo tratada separadamente apenas se houver fonte remota, caso contrário ficará indisponível para edição no perfil corporativo.

## Detalhamento e RDO

O limite será uma constante compartilhada de 1500 caracteres, aplicada no textarea, no contador e na normalização/validação. PDF e Word continuarão sendo gerados no navegador; os testes de RDO verificarão que um texto de 1500 caracteres é preservado e que o PDF não cria uma página adicional por causa desse limite.

## Verificação

Cada item terá teste direcionado antes da implementação, seguido de typecheck/testes. A integração final será verificada com a suíte completa e build; a branch será publicada para o deploy Preview da Vercel, sem merge ou deploy de produção.
