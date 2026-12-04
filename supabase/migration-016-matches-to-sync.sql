-- Aggiornamento del 04/12/2026: le partite senza valutazioni si riprovano per 7 giorni, poi basta. Esegui questo file nel SQL Editor.
create or replace function public.matches_to_sync() returns setof int
language sql stable set search_path = '' as $$
  select id from public.matches m where starts_at <= now()
    and (starts_at > now() - interval '48 hours'
      or starts_at > now() - interval '7 days' and not exists (select 1 from public.ratings r where r.match_id = m.id))
$$;
