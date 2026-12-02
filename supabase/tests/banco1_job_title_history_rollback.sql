-- Executar somente depois da aplicação das migrations, em uma sessão de
-- manutenção. A transação é sempre desfeita e não altera dados permanentes.
begin;

do $$
declare
  target_profile_id uuid;
  before_count integer;
  after_count integer;
begin
  select id into target_profile_id from public.profiles order by id limit 1;
  if target_profile_id is null then
    raise exception 'Nenhum perfil disponível para o teste.';
  end if;

  select count(*) into before_count
  from public.banco1_job_title_history
  where profile_id = target_profile_id and effective_from = private.banco1_today();

  update public.profiles
  set job_title = case when job_title = 'Engenheiro' then 'Desenhista' else 'Engenheiro' end
  where id = target_profile_id;
  update public.profiles
  set job_title = case when job_title = 'Engenheiro' then 'Estagiário' else 'Engenheiro' end
  where id = target_profile_id;

  select count(*) into after_count
  from public.banco1_job_title_history
  where profile_id = target_profile_id and effective_from = private.banco1_today();

  if after_count <> 1 then
    raise exception 'Duas mudanças no mesmo dia não consolidaram uma única vigência: %', after_count;
  end if;
end;
$$;

rollback;
