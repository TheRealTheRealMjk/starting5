-- Aggiornamento del 22/12/2026: nella formazione anche il costo in Ðan pagato per ogni giocatore. Esegui questo file nel SQL Editor.
drop function public.my_lineup(int); -- cambia il tipo restituito: create or replace non basta (my_history la chiama per nome, resta valida)
create function public.my_lineup(p_day int)
returns table (id int, name text, team text, points bigint, from_day int, cost numeric)
language sql stable set search_path = '' as $$
  select p.id, p.name, t.name,
    (select sum(r.val) from public.ratings r join public.matches m on m.id = r.match_id
      where m.day = p_day and r.player_id = p.id),
    l.day,
    -- prezzo pagato = media fino alla giornata prima del salvataggio, come il budget di save_lineup (negativa o senza partite = 0)
    (select greatest(coalesce(round(avg(r.val) filter (where r.min > 0), 1), 0), 0)
      from public.ratings r join public.matches m on m.id = r.match_id where m.day < l.day and r.player_id = p.id)
  from public.lineups l join public.players p on p.id = l.player_id
  left join public.teams t on t.id = p.team_id
  where l.user_id = auth.uid()
    and l.day = (select max(x.day) from public.lineups x where x.user_id = auth.uid() and x.day <= p_day)
  order by p.name
$$;
revoke execute on function public.my_lineup from public, anon, authenticated;
grant execute on function public.my_lineup to authenticated;
