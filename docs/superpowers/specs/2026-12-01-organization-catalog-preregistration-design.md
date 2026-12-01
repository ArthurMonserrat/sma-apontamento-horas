# Organização, catálogo de atividades e pré-cadastro — desenho técnico

## Intento

Adicionar ao Banco 1 uma fonte organizada de departamentos, grupos e atividades, além de pré-cadastro corporativo aplicado no primeiro login Azure, sem criar usuários falsos e sem substituir as atividades legadas já usadas por apontamentos.

## Abordagem escolhida

- **Catálogo novo separado:** `banco1_activity_groups`, `banco1_activities`, `banco1_departments` e `banco1_department_teams` não alteram o modelo legado de projetos, equipes ou apontamentos. O `activity_id` legado continua texto livre e só recebe tipo quando encontra uma atividade do novo catálogo.
- **RPCs protegidas:** leitura do catálogo ocorre por RPCs `SECURITY DEFINER` com `search_path` fixo; alterações são exclusivas da diretoria. O frontend não recebe autorização para escrever diretamente nas tabelas novas.
- **Pré-cadastro próprio:** `access_preapprovals` continua preservada como autorização legada, mas não é reutilizada porque não possui cargo, departamento, equipe nem estado de aplicação. A tabela nova mantém esses campos e o vínculo ao perfil criado pelo JIT.

## Regras

- O saldo inicia no primeiro apontamento com status diferente de `CANCELLED` e `REJECTED`; `profiles.created_at` fica apenas como origem histórica do primeiro snapshot de cargo.
- `AUSENCIA_JUSTIFICADA` (Férias e Folga de campo / não descontada) zera a carga do dia e não gera horas trabalhadas; `FOLGA_DESCONTADA` não gera horas trabalhadas e mantém o débito previsto.
- Sábado, domingo e feriado continuam permitidos; a carga esperada nesses dias é zero.
- Colaborador sem departamento pode apontar e recebe todas as atividades ativas agrupadas, com aviso discreto.
- Atividades antigas sem correspondência continuam legíveis e editáveis pelo texto/ID original.
- Pré-cadastro não cria linhas em `auth.users`; no primeiro JIT, preenche perfil, cargo, equipe e acesso ao `BANCO_1`. Para perfil existente, a importação chama a rotina que atualiza cargo/equipe e deixa o trigger preservar o histórico.

## Limitação de fonte

O arquivo `docs/Atividades_dos_Departamentos.docx` não está disponível no checkout nem nos anexos locais desta máquina. Por isso esta etapa cria os quatro grupos, o schema e a classificação por tipo, mas não inventa as 161 linhas nem decide o grupo das três atividades de ausência. A carga inicial deve ser adicionada em migration própria após o arquivo ser disponibilizado; a dúvida de “Aparência de risco NR-12” permanece aberta.

## Segurança e reversão

Todas as migrations são transacionais, idempotentes, preservam tabelas existentes e terminam com `notify pgrst, 'reload schema'`. A tabela de histórico tem somente leitura por RLS para colaborador, supervisor da equipe e diretoria; escritas ficam restritas ao trigger `SECURITY DEFINER`. Nenhuma migration do pacote altera triggers, constraints ou políticas de `banco1_time_entries`.
