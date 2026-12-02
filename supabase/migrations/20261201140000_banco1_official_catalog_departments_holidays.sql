begin;

-- Regras finais do Banco 1: departamento por pessoa, catálogo oficial, feriados
-- nacionais e contratos RPC sem feriados vindos do frontend.

do $$
begin
  if to_regclass('public.profiles') is null
     or to_regclass('public.teams') is null
     or to_regclass('public.team_members') is null
     or to_regclass('public.banco1_activity_groups') is null
     or to_regclass('public.banco1_activities') is null
     or to_regclass('public.banco1_departments') is null
     or to_regclass('public.banco1_department_teams') is null
     or to_regclass('public.banco1_time_entries') is null
     or to_regclass('public.banco1_time_off_requests') is null then
    raise exception 'Aplique antes as migrations base do Banco 1 e do catálogo organizacional.';
  end if;
end;
$$;

alter table public.profiles add column if not exists department_id uuid;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.profiles'::regclass
      and conname = 'profiles_department_id_fkey'
  ) then
    alter table public.profiles
      add constraint profiles_department_id_fkey
      foreign key (department_id) references public.banco1_departments(id) on delete restrict;
  end if;
end;
$$;

create index if not exists profiles_department_id_idx on public.profiles (department_id);

create table if not exists public.banco1_department_history (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete restrict,
  department_id uuid references public.banco1_departments(id) on delete restrict,
  effective_from date not null,
  effective_to date,
  created_at timestamptz not null default now(),
  constraint banco1_department_history_range check (effective_to is null or effective_to >= effective_from),
  constraint banco1_department_history_profile_date unique (profile_id, effective_from)
);

create index if not exists banco1_department_history_profile_effective_idx
  on public.banco1_department_history (profile_id, effective_from desc);

create or replace function private.banco1_sync_department_history()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  effective_date date;
  same_day_id uuid;
begin
  if tg_op = 'INSERT' then
    effective_date := coalesce((new.created_at at time zone 'America/Sao_Paulo')::date, private.banco1_today());
  elsif new.department_id is not distinct from old.department_id then
    return new;
  else
    effective_date := private.banco1_today();
  end if;

  select h.id into same_day_id
  from public.banco1_department_history as h
  where h.profile_id = new.id and h.effective_from = effective_date
  limit 1;

  update public.banco1_department_history
  set effective_to = effective_date - 1
  where profile_id = new.id
    and effective_from < effective_date
    and effective_to is null;

  if same_day_id is not null then
    update public.banco1_department_history
    set department_id = new.department_id, created_at = now(), effective_to = null
    where id = same_day_id;
  else
    insert into public.banco1_department_history (profile_id, department_id, effective_from)
    values (new.id, new.department_id, effective_date);
  end if;

  update public.team_members as tm
  set active = false
  where tm.profile_id = new.id
    and tm.module = 'BANCO_1'
    and tm.active
    and (
      new.department_id is null
      or not exists (
        select 1
        from public.banco1_department_teams as dt
        where dt.team_id = tm.team_id
          and dt.department_id = new.department_id
      )
    );

  return new;
end;
$$;

revoke all privileges on function private.banco1_sync_department_history() from public, anon, authenticated;

drop trigger if exists banco1_department_history_sync on public.profiles;
create trigger banco1_department_history_sync
after insert or update of department_id on public.profiles
for each row execute function private.banco1_sync_department_history();

alter table public.banco1_department_history enable row level security;
revoke all privileges on table public.banco1_department_history from public, anon, authenticated;
grant select on public.banco1_department_history to authenticated;
grant all privileges on public.banco1_department_history to service_role;

drop policy if exists banco1_department_history_select_own on public.banco1_department_history;
create policy banco1_department_history_select_own on public.banco1_department_history
for select to authenticated using (profile_id = auth.uid());

drop policy if exists banco1_department_history_select_supervisor on public.banco1_department_history;
create policy banco1_department_history_select_supervisor on public.banco1_department_history
for select to authenticated
using (private.module_role('BANCO_1') = 'supervisor' and private.supervises(profile_id, 'BANCO_1'));

drop policy if exists banco1_department_history_select_director on public.banco1_department_history;
create policy banco1_department_history_select_director on public.banco1_department_history
for select to authenticated using (private.module_role('BANCO_1') = 'diretor');

create or replace function private.banco1_team_department_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  person_department uuid;
  team_department uuid;
begin
  if new.module = 'BANCO_1' and new.active then
    select p.department_id into person_department
    from public.profiles as p
    where p.id = new.profile_id;

    select dt.department_id into team_department
    from public.banco1_department_teams as dt
    where dt.team_id = new.team_id;

    if person_department is not null
       and team_department is not null
       and person_department <> team_department then
      raise exception 'O colaborador pertence a outro departamento.' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

revoke all privileges on function private.banco1_team_department_guard() from public, anon, authenticated;

drop trigger if exists banco1_team_department_guard on public.team_members;
create trigger banco1_team_department_guard
before insert or update of team_id, profile_id, module, active on public.team_members
for each row execute function private.banco1_team_department_guard();

create or replace function private.banco1_department_team_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1
    from public.team_members as tm
    join public.profiles as p on p.id = tm.profile_id
    where tm.team_id = new.team_id
      and tm.module = 'BANCO_1'
      and tm.active
      and p.department_id is not null
      and p.department_id <> new.department_id
  ) then
    raise exception 'A equipe já possui membro de outro departamento.' using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all privileges on function private.banco1_department_team_guard() from public, anon, authenticated;

drop trigger if exists banco1_department_team_guard on public.banco1_department_teams;
create trigger banco1_department_team_guard
before insert or update of team_id, department_id on public.banco1_department_teams
for each row execute function private.banco1_department_team_guard();

create or replace function public.banco1_set_department(p_profile_id uuid, p_department_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or private.module_role('BANCO_1') <> 'diretor' then
    raise exception 'Somente a diretoria pode alterar departamentos.' using errcode = '42501';
  end if;
  if p_department_id is not null and not exists (
    select 1 from public.banco1_departments where id = p_department_id and active
  ) then
    raise exception 'Departamento não encontrado ou inativo.' using errcode = '22023';
  end if;
  update public.profiles
  set department_id = p_department_id, updated_at = now()
  where id = p_profile_id and active;
  if not found then
    raise exception 'Perfil não encontrado.' using errcode = '22023';
  end if;
end;
$$;

revoke all privileges on function public.banco1_set_department(uuid, uuid) from public, anon;
grant execute on function public.banco1_set_department(uuid, uuid) to authenticated;

-- Departamentos são distintos mesmo quando compartilham o mesmo grupo de atividades.
insert into public.banco1_departments (name, activity_group_id, active)
select requested.department_name, groups.id, true
from (
  values
    ('Campo', 'Campo e Automação'),
    ('Automação', 'Campo e Automação'),
    ('Estudos', 'Estudos'),
    ('Projetos', 'Projetos'),
    ('Civil', 'Civil')
) as requested(department_name, group_name)
join public.banco1_activity_groups as groups on groups.name = requested.group_name
where not exists (
  select 1 from public.banco1_departments as existing
  where existing.name = requested.department_name
);

-- Catálogo oficial extraído do DOCX. Campo e Automação é um grupo único,
-- consumido pelos departamentos distintos Campo e Automação.
with official(activity_id, group_name, activity_name, activity_sort_order, activity_type) as (
  values
  ('fa-001', 'Campo e Automação', 'Viagem (Mobilização ou Desmobilização)', 1, 'TRABALHO'),
  ('fa-002', 'Campo e Automação', 'Serviços em campo – Levantamento de campo', 2, 'TRABALHO'),
  ('fa-003', 'Campo e Automação', 'Serviços em campo – Comissionamento/Start up/Treinamento do cliente/Operação Assistida', 3, 'TRABALHO'),
  ('fa-004', 'Campo e Automação', 'Serviços em escritório – Preparação para obra', 4, 'TRABALHO'),
  ('fa-005', 'Campo e Automação', 'Serviços em escritório – Treinamento / Integração', 5, 'TRABALHO'),
  ('fa-006', 'Campo e Automação', 'Serviços em escritório – Relatório', 6, 'TRABALHO'),
  ('fa-007', 'Campo e Automação', 'Férias', 7, 'AUSENCIA_JUSTIFICADA'),
  ('fa-008', 'Campo e Automação', 'Folga de campo / não descontada', 8, 'AUSENCIA_JUSTIFICADA'),
  ('fa-009', 'Campo e Automação', 'Folga descontada', 9, 'FOLGA_DESCONTADA'),
  ('fa-010', 'Campo e Automação', 'ASO / Treinamento interno / evento corporativo', 10, 'TRABALHO'),
  ('fa-011', 'Campo e Automação', 'Atividades gerenciais de escritório (back-office – sem projeto)', 11, 'TRABALHO'),
  ('est-001', 'Estudos', 'Acerto de contas/valor', 1, 'TRABALHO'),
  ('est-002', 'Estudos', 'Ajustes de proteção', 2, 'TRABALHO'),
  ('est-003', 'Estudos', 'Análise', 3, 'TRABALHO'),
  ('est-004', 'Estudos', 'Análise de risco EI', 4, 'TRABALHO'),
  ('est-005', 'Estudos', 'Apoio', 5, 'TRABALHO'),
  ('est-006', 'Estudos', 'Apresentação', 6, 'TRABALHO'),
  ('est-007', 'Estudos', 'Aprovação concessionária', 7, 'TRABALHO'),
  ('est-008', 'Estudos', 'Arquivo COMTRADE', 8, 'TRABALHO'),
  ('est-009', 'Estudos', 'Arquivo de param./testes', 9, 'TRABALHO'),
  ('est-010', 'Estudos', 'Assim. correntes de curto-circuito', 10, 'TRABALHO'),
  ('est-011', 'Estudos', 'Atividades em campo', 11, 'TRABALHO'),
  ('est-012', 'Estudos', 'Autodiagnóstico PNRs', 12, 'TRABALHO'),
  ('est-013', 'Estudos', 'Avaliação TPs', 13, 'TRABALHO'),
  ('est-014', 'Estudos', 'Base de Dados', 14, 'TRABALHO'),
  ('est-015', 'Estudos', 'Cálculo suportabilidade CC', 15, 'TRABALHO'),
  ('est-016', 'Estudos', 'Chav. Banco Capacitores', 16, 'TRABALHO'),
  ('est-017', 'Estudos', 'Coord. Isolamento', 17, 'TRABALHO'),
  ('est-018', 'Estudos', 'Curto-circuito', 18, 'TRABALHO'),
  ('est-019', 'Estudos', 'Curto-circuito e Seletividade/Proteção', 19, 'TRABALHO'),
  ('est-020', 'Estudos', 'Diagramas Unifilares', 20, 'TRABALHO'),
  ('est-021', 'Estudos', 'EMCG', 21, 'TRABALHO'),
  ('est-022', 'Estudos', 'Energ. Linha de Transmissão', 22, 'TRABALHO'),
  ('est-023', 'Estudos', 'Energ. Transformadores', 23, 'TRABALHO'),
  ('est-024', 'Estudos', 'Energia Incidente', 24, 'TRABALHO'),
  ('est-025', 'Estudos', 'Energia Incidente e Análise de Risco', 25, 'TRABALHO'),
  ('est-026', 'Estudos', 'Eng. proprietário', 26, 'TRABALHO'),
  ('est-027', 'Estudos', 'Especificação Técnica', 27, 'TRABALHO'),
  ('est-028', 'Estudos', 'Estab. Eletromec. e Rej cargas', 28, 'TRABALHO'),
  ('est-029', 'Estudos', 'Estabilidade Eletromec.', 29, 'TRABALHO'),
  ('est-030', 'Estudos', 'Estudo de demanda', 30, 'TRABALHO'),
  ('est-031', 'Estudos', 'Estudo Viabilidade', 31, 'TRABALHO'),
  ('est-032', 'Estudos', 'Etiquetas EI', 32, 'TRABALHO'),
  ('est-033', 'Estudos', 'Ferroressonância', 33, 'TRABALHO'),
  ('est-034', 'Estudos', 'Flicker', 34, 'TRABALHO'),
  ('est-035', 'Estudos', 'Fluxo de Potência', 35, 'TRABALHO'),
  ('est-036', 'Estudos', 'Fluxo de Potência de Barramentos', 36, 'TRABALHO'),
  ('est-037', 'Estudos', 'Fluxo de Potência e Harmônicos', 37, 'TRABALHO'),
  ('est-038', 'Estudos', 'Folha de Dados', 38, 'TRABALHO'),
  ('est-039', 'Estudos', 'Gestão', 39, 'TRABALHO'),
  ('est-040', 'Estudos', 'Harmônicos', 40, 'TRABALHO'),
  ('est-041', 'Estudos', 'Lev. Campo', 41, 'TRABALHO'),
  ('est-042', 'Estudos', 'Lista de documentos', 42, 'TRABALHO'),
  ('est-043', 'Estudos', 'MC correntes capacitivas', 43, 'TRABALHO'),
  ('est-044', 'Estudos', 'MC Dimensionamento cabos', 44, 'TRABALHO'),
  ('est-045', 'Estudos', 'Medição energia', 45, 'TRABALHO'),
  ('est-046', 'Estudos', 'Modelagem da Rede', 46, 'TRABALHO'),
  ('est-047', 'Estudos', 'Modelamento', 47, 'TRABALHO'),
  ('est-048', 'Estudos', 'Param. e testes em campo', 48, 'TRABALHO'),
  ('est-049', 'Estudos', 'Partida de Motores', 49, 'TRABALHO'),
  ('est-050', 'Estudos', 'Planej. e Coordenação', 50, 'TRABALHO'),
  ('est-051', 'Estudos', 'Preparação', 51, 'TRABALHO'),
  ('est-052', 'Estudos', 'Procedimentos', 52, 'TRABALHO'),
  ('est-053', 'Estudos', 'Qualidade de Energia', 53, 'TRABALHO'),
  ('est-054', 'Estudos', 'Rejeição de cargas', 54, 'TRABALHO'),
  ('est-055', 'Estudos', 'Rejeição de cargas da LT', 55, 'TRABALHO'),
  ('est-056', 'Estudos', 'Relatório', 56, 'TRABALHO'),
  ('est-057', 'Estudos', 'Religamento Monopolar de LTs', 57, 'TRABALHO'),
  ('est-058', 'Estudos', 'Religamento Tripolar de LTs', 58, 'TRABALHO'),
  ('est-059', 'Estudos', 'Retrabalho/atend. comentários/atividade adicional não prevista', 59, 'TRABALHO'),
  ('est-060', 'Estudos', 'Reuniões', 60, 'TRABALHO'),
  ('est-061', 'Estudos', 'Saturação TCs', 61, 'TRABALHO'),
  ('est-062', 'Estudos', 'Saturação TCs e Dimens. TPs', 62, 'TRABALHO'),
  ('est-063', 'Estudos', 'Seletividade/Proteção', 63, 'TRABALHO'),
  ('est-064', 'Estudos', 'Seletividade/Proteção e Energia Incidente', 64, 'TRABALHO'),
  ('est-065', 'Estudos', 'Seletividade/Proteção e Saturação TCs', 65, 'TRABALHO'),
  ('est-066', 'Estudos', 'Tensões e Correntes Induzidas Lâminas Terra Seccionadoras', 66, 'TRABALHO'),
  ('est-067', 'Estudos', 'Transitórios Eletromecânicos', 67, 'TRABALHO'),
  ('est-068', 'Estudos', 'Treinamento', 68, 'TRABALHO'),
  ('est-069', 'Estudos', 'TRT', 69, 'TRABALHO'),
  ('proj-001', 'Projetos', 'Análise de risco SPDA', 1, 'TRABALHO'),
  ('proj-002', 'Projetos', 'Apreciação de risco NR-12', 2, 'TRABALHO'),
  ('proj-003', 'Projetos', 'Arranjo Aterramento e SPDA', 3, 'TRABALHO'),
  ('proj-004', 'Projetos', 'Arranjo de equipamentos e painéis', 4, 'TRABALHO'),
  ('proj-005', 'Projetos', 'Arranjo de Rede Aérea', 5, 'TRABALHO'),
  ('proj-006', 'Projetos', 'Arranjo Força e controle', 6, 'TRABALHO'),
  ('proj-007', 'Projetos', 'Arranjo Iluminação e tomadas', 7, 'TRABALHO'),
  ('proj-008', 'Projetos', 'Arquitetura de rede', 8, 'TRABALHO'),
  ('proj-009', 'Projetos', 'Aspectos geográficos e climáticos – LT', 9, 'TRABALHO'),
  ('proj-010', 'Projetos', 'Autodiagnóstico PNRs', 10, 'TRABALHO'),
  ('proj-011', 'Projetos', 'CAPEX', 11, 'TRABALHO'),
  ('proj-012', 'Projetos', 'Características Elétricas - LT', 12, 'TRABALHO'),
  ('proj-013', 'Projetos', 'Critérios e premissas de projetos', 13, 'TRABALHO'),
  ('proj-014', 'Projetos', 'Coordenação de isolamento – LT', 14, 'TRABALHO'),
  ('proj-015', 'Projetos', 'Detalhe de Engastamento dos Postes', 15, 'TRABALHO'),
  ('proj-016', 'Projetos', 'Detalhe de Estruturas', 16, 'TRABALHO'),
  ('proj-017', 'Projetos', 'Diagrama de Bloco de Rede Aérea', 17, 'TRABALHO'),
  ('proj-018', 'Projetos', 'Diagramas construtivos', 18, 'TRABALHO'),
  ('proj-019', 'Projetos', 'Diagramas de interligação', 19, 'TRABALHO'),
  ('proj-020', 'Projetos', 'Diagramas funcionais', 20, 'TRABALHO'),
  ('proj-021', 'Projetos', 'Diagramas unifilares e trifilares', 21, 'TRABALHO'),
  ('proj-022', 'Projetos', 'Engenharia do proprietário', 22, 'TRABALHO'),
  ('proj-023', 'Projetos', 'Esquemas de faseamento e sinalização – LT', 23, 'TRABALHO'),
  ('proj-024', 'Projetos', 'Especificação técnica', 24, 'TRABALHO'),
  ('proj-025', 'Projetos', 'Estudos mecânicos – LT', 25, 'TRABALHO'),
  ('proj-026', 'Projetos', 'Folha de dados', 26, 'TRABALHO'),
  ('proj-027', 'Projetos', 'Fluxograma (P&ID)', 27, 'TRABALHO'),
  ('proj-028', 'Projetos', 'Levantamento de campo', 28, 'TRABALHO'),
  ('proj-029', 'Projetos', 'Lista de cabos', 29, 'TRABALHO'),
  ('proj-030', 'Projetos', 'Lista de cargas', 30, 'TRABALHO'),
  ('proj-031', 'Projetos', 'Lista de instrumentos', 31, 'TRABALHO'),
  ('proj-032', 'Projetos', 'Lista de I/O', 32, 'TRABALHO'),
  ('proj-033', 'Projetos', 'Lista de materiais', 33, 'TRABALHO'),
  ('proj-034', 'Projetos', 'Lista de Materiais de Rede Aérea', 34, 'TRABALHO'),
  ('proj-035', 'Projetos', 'Lista de materiais e equipamentos', 35, 'TRABALHO'),
  ('proj-036', 'Projetos', 'Matriz de Segurança', 36, 'TRABALHO'),
  ('proj-037', 'Projetos', 'Memorial descritivo', 37, 'TRABALHO'),
  ('proj-038', 'Projetos', 'Memória de cálculo', 38, 'TRABALHO'),
  ('proj-039', 'Projetos', 'Memória de Cálculo dos Postes', 39, 'TRABALHO'),
  ('proj-040', 'Projetos', 'Modelo 3D', 40, 'TRABALHO'),
  ('proj-041', 'Projetos', 'Parecer técnico', 41, 'TRABALHO'),
  ('proj-042', 'Projetos', 'Perfil e Planta – LT', 42, 'TRABALHO'),
  ('proj-043', 'Projetos', 'Planilha de Quantidade', 43, 'TRABALHO'),
  ('proj-044', 'Projetos', 'Planta de Supressão Vegetal', 44, 'TRABALHO'),
  ('proj-045', 'Projetos', 'Planta do Traçado – LT', 45, 'TRABALHO'),
  ('proj-046', 'Projetos', 'Planta Perfil de Rede Aérea', 46, 'TRABALHO'),
  ('proj-047', 'Projetos', 'Plano de teste funcional', 47, 'TRABALHO'),
  ('proj-048', 'Projetos', 'Projeto das fundações das torres - LT', 48, 'TRABALHO'),
  ('proj-049', 'Projetos', 'Projeto de Travessia - LT', 49, 'TRABALHO'),
  ('proj-050', 'Projetos', 'Relatório de levantamento de campo', 50, 'TRABALHO'),
  ('proj-051', 'Projetos', 'Relatório de MPS', 51, 'TRABALHO'),
  ('proj-052', 'Projetos', 'Relatório de Posição das Estruturas de Rede Aérea', 52, 'TRABALHO'),
  ('proj-053', 'Projetos', 'Requisito Civil', 53, 'TRABALHO'),
  ('proj-054', 'Projetos', 'Série de estruturas - LT', 54, 'TRABALHO'),
  ('proj-055', 'Projetos', 'Sistema de aterramento – LT', 55, 'TRABALHO'),
  ('proj-056', 'Projetos', 'Tabela de Tração e Flecha de Rede Aérea', 56, 'TRABALHO'),
  ('proj-057', 'Projetos', 'Trade-Off', 57, 'TRABALHO'),
  ('proj-058', 'Projetos', 'Tratativas com concessionárias', 58, 'TRABALHO'),
  ('proj-059', 'Projetos', 'Velocidade de vento e carregamento - LT', 59, 'TRABALHO'),
  ('proj-060', 'Projetos', 'Vibrações Eólicas – LT', 60, 'TRABALHO'),
  ('civil-001', 'Civil', 'CAPEX', 1, 'TRABALHO'),
  ('civil-002', 'Civil', 'Construtibilidade', 2, 'TRABALHO'),
  ('civil-003', 'Civil', 'Critérios e premissas de projetos', 3, 'TRABALHO'),
  ('civil-004', 'Civil', 'Elaboração de desenho (Concreto)', 4, 'TRABALHO'),
  ('civil-005', 'Civil', 'Elaboração de desenho (HVAC)', 5, 'TRABALHO'),
  ('civil-006', 'Civil', 'Elaboração de desenho (Infraestrutura)', 6, 'TRABALHO'),
  ('civil-007', 'Civil', 'Elaboração de desenho (Metálica)', 7, 'TRABALHO'),
  ('civil-008', 'Civil', 'Engenharia do proprietário', 8, 'TRABALHO'),
  ('civil-009', 'Civil', 'Especificação técnica', 9, 'TRABALHO'),
  ('civil-010', 'Civil', 'Folha de dados', 10, 'TRABALHO'),
  ('civil-011', 'Civil', 'Gestão de Terceirizados', 11, 'TRABALHO'),
  ('civil-012', 'Civil', 'Levantamento de Campo', 12, 'TRABALHO'),
  ('civil-013', 'Civil', 'Memorial descritivo', 13, 'TRABALHO'),
  ('civil-014', 'Civil', 'Memória de cálculo', 14, 'TRABALHO'),
  ('civil-015', 'Civil', 'Modelo 3D', 15, 'TRABALHO'),
  ('civil-016', 'Civil', 'Parecer Técnico', 16, 'TRABALHO'),
  ('civil-017', 'Civil', 'Planilha de Quantidade', 17, 'TRABALHO'),
  ('civil-018', 'Civil', 'Projeto Arquitetônico', 18, 'TRABALHO'),
  ('civil-019', 'Civil', 'Reunião de acompanhamento', 19, 'TRABALHO'),
  ('civil-020', 'Civil', 'Relatório Técnico', 20, 'TRABALHO'),
  ('civil-021', 'Civil', 'Verificação de Documentos', 21, 'TRABALHO')
)
insert into public.banco1_activities (id, activity_group_id, name, sort_order, activity_type)
select o.activity_id, g.id, o.activity_name, o.activity_sort_order, o.activity_type
from official as o
join public.banco1_activity_groups as g on g.name = o.group_name
on conflict do nothing;

do $$
declare
  official_count integer;
begin
  select count(*) into official_count
  from public.banco1_activities
  where id like 'fa-%' or id like 'est-%' or id like 'proj-%' or id like 'civil-%';
  if official_count <> 161 then
    raise exception 'Catálogo oficial incompleto: esperado 161, encontrado %.', official_count;
  end if;
end;
$$;

-- Pré-cadastro exige departamento; equipe, quando informada, deve pertencer ao mesmo.
create or replace function public.banco1_upsert_preregistration(
  p_id uuid,
  p_email text,
  p_full_name text,
  p_job_title text,
  p_department_id uuid,
  p_team_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  result_id uuid;
  normalized_email text := lower(btrim(coalesce(p_email, '')));
begin
  if auth.uid() is null or private.module_role('BANCO_1') <> 'diretor' then
    raise exception 'Somente a diretoria pode gerenciar pré-cadastros.' using errcode = '42501';
  end if;
  if p_department_id is null then
    raise exception 'O departamento é obrigatório no pré-cadastro.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.banco1_departments where id = p_department_id and active) then
    raise exception 'Departamento não encontrado ou inativo.' using errcode = '22023';
  end if;
  if p_team_id is not null and not exists (
    select 1
    from public.banco1_department_teams as dt
    where dt.team_id = p_team_id and dt.department_id = p_department_id
  ) then
    raise exception 'A equipe não pertence ao departamento informado.' using errcode = '23514';
  end if;

  if p_id is not null then
    update public.banco1_collaborator_preregistrations
    set corporate_email = normalized_email,
        full_name = btrim(p_full_name),
        job_title = nullif(btrim(p_job_title), ''),
        department_id = p_department_id,
        team_id = p_team_id,
        updated_at = now()
    where id = p_id
    returning id into result_id;
    if result_id is null then
      raise exception 'Pré-cadastro não encontrado.' using errcode = '22023';
    end if;
  else
    insert into public.banco1_collaborator_preregistrations(corporate_email, full_name, job_title, department_id, team_id, status)
    values (normalized_email, btrim(p_full_name), nullif(btrim(p_job_title), ''), p_department_id, p_team_id, 'PENDING')
    on conflict (corporate_email) do update set
      full_name = excluded.full_name,
      job_title = excluded.job_title,
      department_id = excluded.department_id,
      team_id = excluded.team_id,
      status = case when banco1_collaborator_preregistrations.status = 'APPLIED' then banco1_collaborator_preregistrations.status else 'PENDING' end,
      updated_at = now()
    returning id into result_id;
  end if;
  return result_id;
end;
$$;

revoke all privileges on function public.banco1_upsert_preregistration(uuid, text, text, text, uuid, uuid) from public, anon;
grant execute on function public.banco1_upsert_preregistration(uuid, text, text, text, uuid, uuid) to authenticated;

-- Atividades do usuário são determinadas pelo departamento do perfil, mesmo sem equipe.
create or replace function public.banco1_get_my_activities()
returns table (
  activity_id text,
  activity_group_id uuid,
  activity_group_name text,
  activity_name text,
  activity_sort_order integer,
  activity_type text,
  department_defined boolean,
  department_name text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller_id uuid := auth.uid();
  caller_department_id uuid;
begin
  if caller_id is null then
    raise exception 'Sessão não autenticada.' using errcode = '42501';
  end if;

  select p.department_id into caller_department_id
  from public.profiles as p
  where p.id = caller_id;

  return query
    select a.id, a.activity_group_id, g.name, a.name, a.sort_order, a.activity_type,
           (caller_department_id is not null), d.name
    from public.banco1_activities as a
    join public.banco1_activity_groups as g on g.id = a.activity_group_id and g.active
    left join public.banco1_departments as d on d.id = caller_department_id and d.active
    where a.active
      and (caller_department_id is null or a.activity_group_id = d.activity_group_id)
    order by g.sort_order, a.sort_order, a.name;
end;
$$;

revoke all privileges on function public.banco1_get_my_activities() from public, anon;
grant execute on function public.banco1_get_my_activities() to authenticated;

create table if not exists public.banco1_holidays (
  id uuid primary key default gen_random_uuid(),
  holiday_date date not null,
  name text not null,
  scope text not null default 'NATIONAL',
  state_code text,
  city text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint banco1_holidays_scope_check check (scope in ('NATIONAL', 'STATE', 'MUNICIPAL')),
  constraint banco1_holidays_name_check check (length(btrim(name)) between 1 and 160),
  constraint banco1_holidays_scope_location_check check (
    (scope = 'NATIONAL' and state_code is null and city is null)
    or (scope = 'STATE' and state_code is not null)
    or (scope = 'MUNICIPAL' and state_code is not null and city is not null)
  ),
  constraint banco1_holidays_unique_key unique (holiday_date, name, scope, state_code, city)
);

create index if not exists banco1_holidays_date_idx on public.banco1_holidays (holiday_date, active);

alter table public.banco1_holidays enable row level security;
revoke all privileges on table public.banco1_holidays from public, anon, authenticated;
grant select on public.banco1_holidays to authenticated;
grant all privileges on public.banco1_holidays to service_role;

drop policy if exists banco1_holidays_select_active on public.banco1_holidays;
create policy banco1_holidays_select_active on public.banco1_holidays
for select to authenticated using (active or private.module_role('BANCO_1') = 'diretor');

create or replace function public.banco1_save_holiday(
  p_id uuid,
  p_holiday_date date,
  p_name text,
  p_scope text default 'NATIONAL',
  p_state_code text default null,
  p_city text default null,
  p_active boolean default true
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  result_id uuid;
begin
  if auth.uid() is null or private.module_role('BANCO_1') <> 'diretor' then
    raise exception 'Somente a diretoria pode gerenciar feriados.' using errcode = '42501';
  end if;
  if p_id is null then
    insert into public.banco1_holidays(holiday_date, name, scope, state_code, city, active)
    values (p_holiday_date, btrim(p_name), upper(btrim(p_scope)), nullif(upper(btrim(p_state_code)), ''), nullif(btrim(p_city), ''), coalesce(p_active, true))
    returning id into result_id;
  else
    update public.banco1_holidays
    set holiday_date = p_holiday_date,
        name = btrim(p_name),
        scope = upper(btrim(p_scope)),
        state_code = nullif(upper(btrim(p_state_code)), ''),
        city = nullif(btrim(p_city), ''),
        active = coalesce(p_active, true),
        updated_at = now()
    where id = p_id
    returning id into result_id;
  end if;
  if result_id is null then raise exception 'Feriado não encontrado.' using errcode = '22023'; end if;
  return result_id;
end;
$$;

revoke all privileges on function public.banco1_save_holiday(uuid, date, text, text, text, text, boolean) from public, anon;
grant execute on function public.banco1_save_holiday(uuid, date, text, text, text, text, boolean) to authenticated;

insert into public.banco1_holidays (holiday_date, name, scope)
values
  ('2026-01-01', 'Confraternização Universal', 'NATIONAL'),
  ('2026-04-03', 'Paixão de Cristo', 'NATIONAL'),
  ('2026-04-21', 'Tiradentes', 'NATIONAL'),
  ('2026-05-01', 'Dia Mundial do Trabalho', 'NATIONAL'),
  ('2026-09-07', 'Independência do Brasil', 'NATIONAL'),
  ('2026-10-12', 'Nossa Senhora Aparecida', 'NATIONAL'),
  ('2026-11-02', 'Finados', 'NATIONAL'),
  ('2026-11-15', 'Proclamação da República', 'NATIONAL'),
  ('2026-11-20', 'Dia da Consciência Negra', 'NATIONAL'),
  ('2026-12-25', 'Natal', 'NATIONAL'),
  ('2027-01-01', 'Confraternização Universal', 'NATIONAL'),
  ('2027-03-26', 'Paixão de Cristo', 'NATIONAL'),
  ('2027-04-21', 'Tiradentes', 'NATIONAL'),
  ('2027-05-01', 'Dia Mundial do Trabalho', 'NATIONAL'),
  ('2027-09-07', 'Independência do Brasil', 'NATIONAL'),
  ('2027-10-12', 'Nossa Senhora Aparecida', 'NATIONAL'),
  ('2027-11-02', 'Finados', 'NATIONAL'),
  ('2027-11-15', 'Proclamação da República', 'NATIONAL'),
  ('2027-11-20', 'Dia da Consciência Negra', 'NATIONAL'),
  ('2027-12-25', 'Natal', 'NATIONAL')
on conflict do nothing;

-- Fonte diária de saldo no banco, sem argumento de feriados.
drop function if exists private.banco1_balance_days(uuid, date, date, date[]);
drop function if exists private.banco1_balance_days(uuid, date, date);

create function private.banco1_balance_days(
  target_profile_id uuid,
  start_date date,
  end_date date
)
returns table (
  entry_date date,
  workload_defined boolean,
  workload_source text,
  job_title text,
  effective_from date,
  expected_minutes bigint,
  worked_minutes bigint,
  regular_minutes bigint,
  extra_minutes bigint,
  missing_minutes bigint,
  balance_minutes bigint,
  is_future boolean,
  is_holiday boolean,
  absence_type text,
  pending boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  with balance_start as (
    select private.banco1_first_valid_entry_date(target_profile_id) as first_valid_entry_date
  ),
  days as (
    select generated::date as entry_date
    from generate_series(start_date, end_date, interval '1 day') as generated
  ),
  schedules as (
    select d.entry_date, w.workload_defined, w.workload_source, w.job_title,
           w.effective_from, coalesce(w.expected_minutes, 0)::bigint as scheduled_minutes
    from days as d
    left join lateral private.banco1_effective_workload(target_profile_id, d.entry_date) as w on true
  ),
  request_absences as (
    select s.entry_date, a.absence_type
    from schedules as s
    left join lateral (
      select r.absence_type
      from public.banco1_time_off_requests as r
      where r.collaborator_id = target_profile_id
        and r.status = 'APPROVED'
        and r.start_date <= s.entry_date
        and r.end_date >= s.entry_date
      order by r.start_date, r.created_at
      limit 1
    ) as a on true
  ),
  entries as (
    select e.entry_date,
           sum(case when private.banco1_activity_type(e.activity_id) in ('AUSENCIA_JUSTIFICADA', 'FOLGA_DESCONTADA') then 0 else e.duration_minutes end)::bigint as worked_minutes,
           bool_or(private.banco1_activity_type(e.activity_id) = 'AUSENCIA_JUSTIFICADA') as justified_activity,
           bool_or(private.banco1_activity_type(e.activity_id) = 'FOLGA_DESCONTADA') as deducted_activity
    from public.banco1_time_entries as e
    where e.collaborator_id = target_profile_id
      and e.entry_date between start_date and end_date
      and e.status not in ('CANCELLED', 'REJECTED')
    group by e.entry_date
  ),
  raw as (
    select s.entry_date,
           (coalesce(s.workload_defined, false)
            and bs.first_valid_entry_date is not null
            and s.entry_date >= bs.first_valid_entry_date) as workload_defined,
           s.workload_source,
           s.job_title,
           s.effective_from,
           exists (
             select 1 from public.banco1_holidays as h
             where h.active and h.holiday_date = s.entry_date
           ) as is_holiday,
           coalesce(ra.absence_type,
                    case when e.justified_activity then 'AUSENCIA_JUSTIFICADA'
                         when e.deducted_activity then 'FOLGA_DESCONTADA'
                    end) as absence_type,
           (s.entry_date > private.banco1_today()) as is_future,
           case
             when exists (select 1 from public.banco1_holidays as h where h.active and h.holiday_date = s.entry_date) then 0
             when e.justified_activity then 0
             when ra.absence_type = 'FOLGA_DESCONTADA' then s.scheduled_minutes
             when ra.absence_type is not null then 0
             when extract(isodow from s.entry_date) > 5 then 0
             when coalesce(s.workload_defined, false)
                  and bs.first_valid_entry_date is not null
                  and s.entry_date >= bs.first_valid_entry_date then s.scheduled_minutes
             else 0
           end::bigint as expected_minutes,
           case when s.entry_date > private.banco1_today()
                     or bs.first_valid_entry_date is null
                     or s.entry_date < bs.first_valid_entry_date
                then 0 else coalesce(e.worked_minutes, 0) end::bigint as worked_minutes
    from schedules as s
    cross join balance_start as bs
    left join request_absences as ra on ra.entry_date = s.entry_date
    left join entries as e on e.entry_date = s.entry_date
  )
  select r.entry_date,
         coalesce(r.workload_defined, false),
         r.workload_source,
         r.job_title,
         r.effective_from,
         r.expected_minutes,
         r.worked_minutes,
         case when r.workload_defined then least(r.worked_minutes, r.expected_minutes) else 0 end::bigint,
         case when r.workload_defined then greatest(r.worked_minutes - r.expected_minutes, 0) else 0 end::bigint,
         case when r.workload_defined then greatest(r.expected_minutes - r.worked_minutes, 0) else 0 end::bigint,
         case when r.workload_defined and not r.is_future then r.worked_minutes - r.expected_minutes else 0 end::bigint,
         r.is_future,
         r.is_holiday,
         r.absence_type,
         (r.entry_date < private.banco1_today()
          and r.workload_defined
          and r.expected_minutes > 0
          and r.worked_minutes = 0
          and not r.is_holiday
          and r.absence_type is null) as pending
  from raw as r
  order by r.entry_date;
$$;

revoke all privileges on function private.banco1_balance_days(uuid, date, date) from public, anon, authenticated;

drop function if exists public.banco1_get_balance_days(uuid, date, date, date[]);
drop function if exists public.banco1_get_balance_days(uuid, date, date);

create function public.banco1_get_balance_days(
  p_profile_id uuid,
  p_start_date date,
  p_end_date date
)
returns table (
  entry_date date,
  workload_defined boolean,
  workload_source text,
  job_title text,
  effective_from date,
  expected_minutes bigint,
  worked_minutes bigint,
  regular_minutes bigint,
  extra_minutes bigint,
  missing_minutes bigint,
  balance_minutes bigint,
  is_future boolean,
  is_holiday boolean,
  absence_type text,
  pending boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller_role text := private.module_role('BANCO_1');
begin
  if auth.uid() is null or not (
    auth.uid() = p_profile_id
    or caller_role = 'diretor'
    or (caller_role = 'supervisor' and private.supervises(p_profile_id, 'BANCO_1'))
  ) then
    raise exception 'Você não tem permissão para consultar este saldo.' using errcode = '42501';
  end if;
  if p_start_date is null or p_end_date is null or p_start_date > p_end_date then
    raise exception 'O intervalo do saldo é inválido.' using errcode = '22023';
  end if;
  return query select * from private.banco1_balance_days(p_profile_id, p_start_date, p_end_date);
end;
$$;

revoke all privileges on function public.banco1_get_balance_days(uuid, date, date) from public, anon;
grant execute on function public.banco1_get_balance_days(uuid, date, date) to authenticated;

do $$
declare
  function_record record;
begin
  for function_record in
    select p.oid, pg_get_function_identity_arguments(p.oid) as identity_args
    from pg_proc as p
    join pg_namespace as n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = 'banco1_get_balance_summary'
      and p.prokind = 'f'
  loop
    execute format('drop function if exists public.banco1_get_balance_summary(%s)', function_record.identity_args);
  end loop;
end;
$$;

create function public.banco1_get_balance_summary(
  p_profile_id uuid,
  p_start_date date,
  p_end_date date
)
returns table (
  has_workload boolean,
  first_effective_date date,
  expected_minutes bigint,
  worked_minutes bigint,
  regular_minutes bigint,
  extra_minutes bigint,
  missing_minutes bigint,
  balance_minutes bigint,
  pending_days bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller_role text := private.module_role('BANCO_1');
begin
  if auth.uid() is null or not (
    auth.uid() = p_profile_id
    or caller_role = 'diretor'
    or (caller_role = 'supervisor' and private.supervises(p_profile_id, 'BANCO_1'))
  ) then
    raise exception 'Você não tem permissão para consultar este saldo.' using errcode = '42501';
  end if;
  if p_start_date is null or p_end_date is null or p_start_date > p_end_date then
    raise exception 'O intervalo do saldo é inválido.' using errcode = '22023';
  end if;
  return query
    with days as (
      select * from private.banco1_balance_days(p_profile_id, p_start_date, p_end_date)
    ),
    first_effective as (
      select private.banco1_first_valid_entry_date(p_profile_id) as first_effective_date
    )
    select coalesce(bool_or(d.workload_defined), false),
           f.first_effective_date,
           coalesce(sum(d.expected_minutes) filter (where d.workload_defined and d.entry_date < private.banco1_today() and f.first_effective_date is not null and d.entry_date >= f.first_effective_date), 0)::bigint,
           coalesce(sum(d.worked_minutes) filter (where d.workload_defined and d.entry_date < private.banco1_today() and f.first_effective_date is not null and d.entry_date >= f.first_effective_date), 0)::bigint,
           coalesce(sum(d.regular_minutes) filter (where d.workload_defined and d.entry_date < private.banco1_today() and f.first_effective_date is not null and d.entry_date >= f.first_effective_date), 0)::bigint,
           coalesce(sum(d.extra_minutes) filter (where d.workload_defined and d.entry_date < private.banco1_today() and f.first_effective_date is not null and d.entry_date >= f.first_effective_date), 0)::bigint,
           coalesce(sum(d.missing_minutes) filter (where d.workload_defined and d.entry_date < private.banco1_today() and f.first_effective_date is not null and d.entry_date >= f.first_effective_date), 0)::bigint,
           coalesce(sum(d.balance_minutes) filter (where d.workload_defined and d.entry_date < private.banco1_today() and f.first_effective_date is not null and d.entry_date >= f.first_effective_date), 0)::bigint,
           coalesce(count(*) filter (where d.workload_defined and d.pending and f.first_effective_date is not null and d.entry_date >= f.first_effective_date), 0)::bigint
    from days as d cross join first_effective as f;
end;
$$;

revoke all privileges on function public.banco1_get_balance_summary(uuid, date, date) from public, anon;
grant execute on function public.banco1_get_balance_summary(uuid, date, date) to authenticated;

-- Compatibilidade temporária com versões anteriores do frontend.
-- O argumento legado é deliberadamente ignorado: feriados vêm da tabela do banco.
create function public.banco1_get_balance_summary(
  p_profile_id uuid,
  p_start_date date,
  p_end_date date,
  p_legacy_holiday_dates date[]
)
returns table (
  has_workload boolean,
  first_effective_date date,
  expected_minutes bigint,
  worked_minutes bigint,
  regular_minutes bigint,
  extra_minutes bigint,
  missing_minutes bigint,
  balance_minutes bigint,
  pending_days bigint
)
language sql
stable
security definer
set search_path = ''
as $$
  select *
  from public.banco1_get_balance_summary(p_profile_id, p_start_date, p_end_date);
$$;

revoke all privileges on function public.banco1_get_balance_summary(uuid, date, date, date[]) from public, anon;
grant execute on function public.banco1_get_balance_summary(uuid, date, date, date[]) to authenticated;

drop function if exists public.banco1_get_balance_start(uuid);

create function public.banco1_get_balance_start(p_profile_id uuid)
returns date
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller_role text := private.module_role('BANCO_1');
begin
  if auth.uid() is null or not (
    auth.uid() = p_profile_id
    or caller_role = 'diretor'
    or (caller_role = 'supervisor' and private.supervises(p_profile_id, 'BANCO_1'))
  ) then
    raise exception 'Você não tem permissão para consultar o início do saldo.' using errcode = '42501';
  end if;
  return private.banco1_first_valid_entry_date(p_profile_id);
end;
$$;

revoke all privileges on function public.banco1_get_balance_start(uuid) from public, anon;
grant execute on function public.banco1_get_balance_start(uuid) to authenticated;

create or replace function public.banco1_hours_report(start_date date, end_date date)
returns table (
  collaborator_id uuid,
  collaborator_name text,
  job_title text,
  team_id uuid,
  team_name text,
  project_id uuid,
  project_code text,
  project_description text,
  project_client text,
  project_activity_id uuid,
  project_activity_name text,
  project_activity_complement text,
  entry_project_code text,
  entry_client text,
  activity_id text,
  status text,
  minutes bigint,
  entries bigint,
  days bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller_role text := private.module_role('BANCO_1');
begin
  if caller_role is null or caller_role not in ('supervisor', 'diretor') then
    raise exception 'Somente supervisão e diretoria veem os relatórios.' using errcode = '42501';
  end if;
  if start_date is null or end_date is null or end_date < start_date then
    raise exception 'Período inválido.' using errcode = '22023';
  end if;
  if end_date - start_date > 400 then
    raise exception 'Escolha um período de até 13 meses.' using errcode = '22023';
  end if;

  return query
  select
    e.collaborator_id,
    coalesce(nullif(btrim(p.full_name), ''), p.email)::text,
    p.job_title::text,
    t.id,
    t.name::text,
    e.project_id,
    pr.code::text,
    pr.description::text,
    pr.client::text,
    e.project_activity_id,
    pa.name::text,
    pa.complement::text,
    e.project_code::text,
    e.client_name::text,
    e.activity_id::text,
    e.status::text,
    sum(e.duration_minutes)::bigint,
    count(*)::bigint,
    count(distinct e.entry_date)::bigint
  from public.banco1_time_entries as e
  join public.profiles as p on p.id = e.collaborator_id
  left join public.team_members as m on m.profile_id = e.collaborator_id and m.module = 'BANCO_1' and m.active
  left join public.teams as t on t.id = m.team_id and t.active
  left join public.banco1_projects as pr on pr.id = e.project_id
  left join public.banco1_project_activities as pa on pa.id = e.project_activity_id
  where e.entry_date between start_date and end_date
    and e.status not in ('CANCELLED', 'REJECTED')
    and (caller_role = 'diretor' or private.supervises(e.collaborator_id, 'BANCO_1'))
  group by e.collaborator_id, p.full_name, p.email, p.job_title, t.id, t.name, e.project_id, pr.code, pr.description, pr.client,
           e.project_activity_id, pa.name, pa.complement, e.project_code, e.client_name, e.activity_id, e.status;
end;
$$;

revoke all privileges on function public.banco1_hours_report(date, date) from public, anon;
grant execute on function public.banco1_hours_report(date, date) to authenticated;

drop function if exists public.banco1_people();

create function public.banco1_people()
returns table (
  id uuid,
  full_name text,
  email text,
  module_role text,
  team_id uuid,
  team_name text,
  supervisor_id uuid,
  supervisor_name text,
  job_title text,
  department_id uuid,
  department_name text
)
language sql
stable
security definer
set search_path = ''
as $$
  with caller as (
    select private.module_role('BANCO_1') as role
  ),
  people as (
    select p.id, p.full_name, p.email,
           coalesce(a.role, p.role::text) as module_role,
           p.job_title, p.department_id, d.name as department_name
    from public.profiles as p
    join public.profile_module_access as a
      on a.profile_id = p.id and a.module = 'BANCO_1' and a.active
    left join public.banco1_departments as d on d.id = p.department_id
    where p.active
  )
  select pe.id, pe.full_name, pe.email, pe.module_role,
         t.id, t.name, t.supervisor_id, sp.full_name, pe.job_title,
         pe.department_id, pe.department_name
  from people as pe
  cross join caller as c
  left join public.team_members as m
    on m.profile_id = pe.id and m.module = 'BANCO_1' and m.active
  left join public.teams as t on t.id = m.team_id and t.active
  left join public.profiles as sp on sp.id = t.supervisor_id
  where c.role is not null
    and (
      pe.id = auth.uid()
      or c.role = 'diretor'
      or (c.role = 'supervisor' and t.supervisor_id = auth.uid())
    )
  order by pe.full_name nulls last, pe.email;
$$;

revoke all privileges on function public.banco1_people() from public, anon;
grant execute on function public.banco1_people() to authenticated;

create or replace function public.banco1_apply_preregistration_to_profile(p_preregistration_id uuid, p_profile_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  registration public.banco1_collaborator_preregistrations%rowtype;
begin
  if auth.uid() is null or private.module_role('BANCO_1') <> 'diretor' then
    raise exception 'Somente a diretoria pode aplicar pré-cadastros.' using errcode = '42501';
  end if;
  select * into registration
  from public.banco1_collaborator_preregistrations
  where id = p_preregistration_id;
  if not found then raise exception 'Pré-cadastro não encontrado.' using errcode = '22023'; end if;
  if registration.department_id is null then
    raise exception 'O pré-cadastro precisa de departamento.' using errcode = '22023';
  end if;
  update public.profiles
  set full_name = registration.full_name,
      job_title = registration.job_title,
      department_id = registration.department_id,
      updated_at = now()
  where id = p_profile_id;
  if not found then raise exception 'Perfil não encontrado.' using errcode = '22023'; end if;
  if registration.team_id is not null and not exists (
    select 1 from public.banco1_department_teams as dt
    where dt.team_id = registration.team_id and dt.department_id = registration.department_id
  ) then
    raise exception 'A equipe do pré-cadastro não pertence ao departamento.' using errcode = '23514';
  end if;
  if registration.team_id is not null then
    insert into public.team_members(team_id, module, profile_id, active)
    values (registration.team_id, 'BANCO_1', p_profile_id, true)
    on conflict (team_id, profile_id) do update set module = excluded.module, active = true;
  end if;
  insert into public.profile_module_access(profile_id, module, role, active, granted_by)
  values (p_profile_id, 'BANCO_1', 'colaborador', true, auth.uid()::text)
  on conflict (profile_id, module) do update set role = 'colaborador', active = true, granted_by = excluded.granted_by;
  update public.banco1_collaborator_preregistrations
  set status = 'APPLIED', applied_profile_id = p_profile_id, updated_at = now()
  where id = p_preregistration_id;
end;
$$;

revoke all privileges on function public.banco1_apply_preregistration_to_profile(uuid, uuid) from public, anon;
grant execute on function public.banco1_apply_preregistration_to_profile(uuid, uuid) to authenticated;

create or replace function private.provision_azure_collaborator(target_auth_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  auth_user auth.users%rowtype;
  normalized_email text;
  normalized_upn text;
  profile_name text;
  preregistration public.banco1_collaborator_preregistrations%rowtype;
  inserted_count integer;
  new_profile_id uuid;
begin
  select u.* into auth_user from auth.users as u where u.id = target_auth_user_id;
  if not found or lower(coalesce(auth_user.raw_app_meta_data ->> 'provider', '')) <> 'azure' then return; end if;
  normalized_email := nullif(lower(btrim(auth_user.email)), '');
  normalized_upn := nullif(lower(btrim(coalesce(
    auth_user.raw_user_meta_data ->> 'preferred_username',
    auth_user.raw_user_meta_data ->> 'upn',
    auth_user.raw_user_meta_data ->> 'userPrincipalName',
    auth_user.raw_app_meta_data ->> 'preferred_username'
  ))), '');
  if normalized_email is null or auth_user.email_confirmed_at is null then return; end if;
  select * into preregistration
  from public.banco1_collaborator_preregistrations
  where status = 'PENDING'
    and lower(corporate_email) in (normalized_email, coalesce(normalized_upn, normalized_email))
  order by case when lower(corporate_email) = normalized_email then 0 else 1 end, created_at
  limit 1;
  profile_name := coalesce(nullif(btrim(preregistration.full_name), ''), nullif(btrim(auth_user.raw_user_meta_data ->> 'full_name'), ''), nullif(btrim(auth_user.raw_user_meta_data ->> 'name'), ''), nullif(split_part(normalized_email, '@', 1), ''), 'Colaborador');
  begin
    insert into public.profiles (id, auth_user_id, email, full_name, role, active, squad_id, job_title, department_id)
    values (auth_user.id, auth_user.id, normalized_email, profile_name, 'colaborador'::public.app_role, true, null, preregistration.job_title, preregistration.department_id)
    on conflict (auth_user_id) where auth_user_id is not null do nothing;
    get diagnostics inserted_count = row_count;
    select id into new_profile_id from public.profiles where auth_user_id = auth_user.id;
  exception when unique_violation then return;
  end;
  if inserted_count = 1 and preregistration.id is not null then
    if preregistration.team_id is not null then
      insert into public.team_members(team_id, module, profile_id, active)
      values (preregistration.team_id, 'BANCO_1', new_profile_id, true)
      on conflict (team_id, profile_id) do update set module = excluded.module, active = true;
    end if;
    insert into public.profile_module_access(profile_id, module, role, active, granted_by)
    values (new_profile_id, 'BANCO_1', 'colaborador', true, 'jit-preregistration')
    on conflict (profile_id, module) do update set role = 'colaborador', active = true;
    update public.banco1_collaborator_preregistrations
    set status = 'APPLIED', applied_profile_id = new_profile_id, updated_at = now()
    where id = preregistration.id;
  end if;
end;
$$;

revoke all privileges on function private.provision_azure_collaborator(uuid) from public, anon, authenticated;

commit;
notify pgrst, 'reload schema';
