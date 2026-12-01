# Carga horária por colaborador e saldo acumulado

## Decisões

- `public.workloads` será mantida como a tabela de versões, preservando as colunas legadas e adicionando minutos de segunda a sexta. Sábado e domingo serão sempre zero no modelo do Banco 1.
- Cada versão terá `valid_from` e o cálculo usará a versão mais recente vigente na data. A primeira vigência do colaborador será o início do saldo.
- Colaborador sem versão vigente não terá jornada, pendência, déficit ou saldo calculado; o calendário exibirá somente apontamentos existentes.
- Supervisor principal ou adicional da equipe e diretoria poderão criar/alterar versões. O colaborador poderá apenas ler as próprias versões.
- O mês será carregado por uma consulta de apontamentos limitada ao mês. O saldo acumulado será obtido por uma RPC agregada no banco. Enquanto a migration não estiver aplicada, o frontend usará uma degradação compatível, sem voltar a consultar desde 1900.
- Fins de semana e feriados terão expectativa zero, mas continuarão aceitando apontamentos; horas registradas nesses dias serão extras somente quando houver uma carga vigente.

## Escopo

1. Modelo, serviço Supabase e tela de gestão de cargas.
2. Domínio de calendário sem fallback de jornada e com carga semanal versionada.
3. Dashboard corporativo com cargas reais, feriados e saldo acumulado agregado.
4. Migration idempotente de colunas, RLS e RPC; não aplicada neste trabalho.
5. Testes, typecheck, build e preview.

## Fora do escopo

- Aplicar qualquer migration em produção.
- Alterar dados existentes.
- Criar uma fonte oficial de feriados; o provider existente continuará sendo a fonte disponível até essa integração.
