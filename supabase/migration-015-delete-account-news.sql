-- Aggiornamento del 03/12/2026: eliminando l'account spariscono anche le news fanta che nominano l'utente. Esegui questo file nel SQL Editor.
create or replace function public.delete_account() returns void
language plpgsql security definer set search_path = '' as $$
declare u text;
begin
  if auth.uid() is null then raise exception 'Accesso richiesto'; end if;
  -- the fanta news name the winner: they go too (the sync rewrites them for the new winner while the day is recent)
  select username into u from public.profiles where id = auth.uid();
  delete from public.news where key ~ '^(fanta|fix):' and strpos(body, u) > 0;
  delete from auth.users where id = auth.uid();
end $$;
