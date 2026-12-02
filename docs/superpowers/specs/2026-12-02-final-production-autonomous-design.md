# Desenho final — departamentos N:N, pré-cadastro e publicação

## Intenção

Concluir o pacote do Banco 1 para permitir múltiplos departamentos por pessoa, união de atividades por departamento, pré-cadastro corporativo e carga por cargo, preservando os dados legados e levando a branch do PR #56 até produção com rollback disponível.

## Decisões já definidas pelo Arthur

- Uma pessoa pode pertencer a mais de um departamento.
- Campo e Automação são departamentos diferentes e usam o mesmo grupo de atividades.
- Projetos é um único departamento; a unidade BH/VIX fica no vínculo pessoa–departamento.
- Equipes não serão criadas/importadas nesta etapa; as quatro existentes continuam válidas mesmo sem departamento.
- Cargo comum vale 8h, Estagiário vale 6h e Estagiário 4h vale 4h.
- Saldo começa no primeiro apontamento válido; `CANCELLED` e `REJECTED` não contam.
- Feriados, sábados e domingos não bloqueiam apontamento; atividades de ausência são classificadas pelo `activity_type`.
- Fernando Almeida permanece DIRETOR. Diretores e supervisores existentes nunca são rebaixados.

## Abordagens consideradas

1. Reutilizar `profiles.department_id` como uma lista serializada. Rejeitada: perde FKs, histórico e consultas seguras.
2. Remover imediatamente a coluna legada e reescrever todo o código. Rejeitada: aumenta risco de regressão nos consumidores e exige alteração de dados existentes.
3. Criar tabelas N:N novas, manter a coluna legada somente para compatibilidade, migrar as RPCs para a relação nova e retirar dependências do frontend. Escolhida: preserva rollback e dados atuais, permite histórico e reduz o raio de mudança.

## Arquitetura escolhida

- `banco1_profile_departments`: vínculo atual com `profile_id`, `department_id`, `unit`, `effective_from`, `effective_to`.
- `banco1_profile_department_history`: histórico append-only de entradas e saídas.
- RPCs security definer com `search_path = ''` para catálogo, pessoas, associação de departamentos, pré-cadastro e saldo.
- `profiles.department_id` permanece somente como legado; novas regras não dependem dele.
- O catálogo retorna a união dos grupos dos vínculos ativos e um marcador de departamento para agrupamento no formulário.
- A carga do pré-cadastro será calculada antes da gravação; cada linha terá resultado independente e rejeições previstas serão relatadas.

## Não objetivos

- Não criar equipes nesta etapa.
- Não apagar ou alterar apontamentos, perfis, equipes ou tabelas legadas existentes.
- Não expor valores de segredos.
- Não alterar o workflow do GitHub Pages.

## Segurança e operação

- Backup completo imediatamente antes de cada alteração no banco.
- Cada migration em uma única transação, idempotente, sem operações destrutivas em dados existentes e terminada por `notify pgrst, 'reload schema'`.
- Validar contagens e segurança das RPCs após aplicar.
- Registrar o deployment de produção anterior e fazer rollback se o deploy ou smoke test falhar.
