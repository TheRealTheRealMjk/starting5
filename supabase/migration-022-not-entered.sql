-- Aggiornamento del 20/12/2026: NE (non entrato) nei quintetti quando la partita è finita e il giocatore non ha giocato. Esegui questo file nel SQL Editor.
-- cambia il tipo restituito: create or replace non basta (my_history dipende da my_lineup)
drop function public.my_history();
drop function public.my_lineup(int);
drop function public.day_lineup(int, text);

-- NE (non entrato): la partita della sua squadra nella giornata è finita e lui non ha giocato nemmeno un minuto.
-- Finché la partita non è finita (o la squadra non gioca) è false: il sito mostra il trattino.
create function public.not_entered(p_player int, p_team int, p_day int)
returns boolean
language sql stable set search_path = '' as $$
  select exists (select 1 from public.matches m where m.day = p_day and p_team in (m.home_id, m.away_id) and m.status = 2)
    and not exists (select 1 from public.matches m where m.day = p_day and p_team in (m.home_id, m.away_id) and m.status is distinct from 2)
    and not exists (select 1 from public.ratings r join public.matches m on m.id = r.match_id
                    where m.day = p_day and r.player_id = p_player and r.min is distinct from 0)
$$;

-- La formazione vale anche per le giornate successive finché non ne salvi una nuova: per la giornata N conta l'ultima salvata
-- per una giornata <= N, così come è (anche se ai prezzi di oggi sforerebbe il budget). from_day = giornata in cui è stata salvata.
create function public.my_lineup(p_day int)
returns table (id int, name text, team text, points bigint, from_day int, ne boolean)
language sql stable set search_path = '' as $$
  select p.id, p.name, t.name,
    (select sum(r.val) from public.ratings r join public.matches m on m.id = r.match_id
      where m.day = p_day and r.player_id = p.id),
    l.day,
    public.not_entered(p.id, p.team_id, p_day)
  from public.lineups l join public.players p on p.id = l.player_id
  left join public.teams t on t.id = p.team_id
  where l.user_id = auth.uid()
    and l.day = (select max(x.day) from public.lineups x where x.user_id = auth.uid() and x.day <= p_day)
  order by p.name
$$;

-- Storico per il profilo: le giornate già iniziate, con la formazione in vigore e i punti di ogni giocatore.
create function public.my_history()
returns table (day int, id int, name text, team text, points bigint, from_day int, ne boolean)
language sql stable set search_path = '' as $$
  select d.day, l.id, l.name, l.team, l.points, l.from_day, l.ne
  from public.days d cross join lateral public.my_lineup(d.day) l
  where d.starts_at <= now() order by d.day desc, l.name
$$;

-- Quintetto di un altro giocatore in una giornata: visibile a tutti solo da quando la giornata è iniziata.
create function public.day_lineup(p_day int, p_username text)
returns table (name text, team text, points bigint, cost numeric, ne boolean)
language sql stable security definer set search_path = '' as $$
  select p.name, t.name,
    (select sum(r.val) from public.ratings r join public.matches m on m.id = r.match_id
      where m.day = p_day and r.player_id = p.id),
    -- prezzo nella giornata = media fino alla precedente, come il budget di save_lineup (negativa o senza partite = 0)
    (select greatest(coalesce(round(avg(r.val) filter (where r.min > 0), 1), 0), 0)
      from public.ratings r join public.matches m on m.id = r.match_id where m.day < p_day and r.player_id = p.id),
    public.not_entered(p.id, p.team_id, p_day)
  from public.profiles u
  join public.lineups l on l.user_id = u.id
    and l.day = (select max(x.day) from public.lineups x where x.user_id = u.id and x.day <= p_day)
  join public.players p on p.id = l.player_id
  left join public.teams t on t.id = p.team_id
  where u.username = p_username
    and (select min(starts_at) from public.matches where day = p_day) <= now()
  order by 3 desc nulls last, 1
$$;

revoke execute on function public.my_lineup, public.my_history, public.day_lineup from public, anon, authenticated;
grant execute on function public.my_lineup, public.my_history to authenticated;
grant execute on function public.day_lineup to anon, authenticated;
