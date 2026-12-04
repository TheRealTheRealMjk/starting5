-- Aggiornamento del 04/12/2026: cambiando nome le news fanta seguono il nuovo nome; nomi cercati come parole intere. Esegui questo file nel SQL Editor.
-- Uno username come parola intera dentro un testo (regex): «ale» non deve trovare «finale». '.' è l'unico carattere ammesso da escapare.
create or replace function public.name_re(p_name text) returns text
language sql immutable set search_path = '' as $$
  select '(?<![[:alnum:]_])' || replace(p_name, '.', '\.') || '(?![[:alnum:]_])'
$$;

create or replace function public.rename_user(p_username text) returns void
language plpgsql security definer set search_path = '' as $$
declare re text; nu text := btrim(p_username);
begin
  if auth.uid() is null then raise exception 'Accesso richiesto'; end if;
  if coalesce(nu, '') !~ '^[A-Za-z0-9_.-]{3,20}$' then
    raise exception 'Nome squadra: 3-20 caratteri tra lettere, numeri, _ . -';
  end if;
  select public.name_re(username) into re from public.profiles where id = auth.uid();
  update public.profiles set username = nu where id = auth.uid();
  -- the fanta news name the winner: they follow the new name (facts too, as the sync compares and quotes them)
  update public.news set body = regexp_replace(body, re, nu, 'g'),
    facts = case when facts ? 'vincitore' then jsonb_set(facts, '{vincitore}', to_jsonb(regexp_replace(facts ->> 'vincitore', re, nu, 'g'))) else facts end
  where key ~ '^(fanta|fix):' and body ~ re;
exception when unique_violation then raise exception 'Nome già usato da un altro giocatore';
end $$;
revoke execute on function public.name_re from public, anon, authenticated;
create or replace function public.delete_account() returns void
language plpgsql security definer set search_path = '' as $$
declare u text;
begin
  if auth.uid() is null then raise exception 'Accesso richiesto'; end if;
  -- the fanta news name the winner: they go too (the sync rewrites them for the new winner while the day is recent)
  select username into u from public.profiles where id = auth.uid();
  delete from public.news where key ~ '^(fanta|fix):' and body ~ public.name_re(u);
  delete from auth.users where id = auth.uid();
end $$;
