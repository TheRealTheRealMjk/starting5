-- Aggiornamento del 07/12/2026: classifica di una MiniSeason (p_from/p_to = prima e ultima giornata). Esegui questo file nel SQL Editor.
drop function public.standings(int, bigint); -- new parameters: replacing would leave an ambiguous overload
create function public.standings(p_day int default null, p_league bigint default null, p_from int default null, p_to int default null)
returns table (username text, points bigint)
language sql stable security definer set search_path = '' as $$
  with src as ( -- for every user and day, the lineup in force: the last one saved for that day or an earlier one
    select u.user_id, d.day, (select max(x.day) from public.lineups x where x.user_id = u.user_id and x.day <= d.day) src
    from (select distinct user_id from public.lineups -- in a league, only its members: no need to score everyone
          where p_league is null or user_id in (select user_id from public.league_members where league_id = p_league)) u
    cross join (select distinct day from public.matches
                where (p_day is null or day = p_day) and day between coalesce(p_from, day) and coalesce(p_to, day)) d),
  pts as (
    select s.user_id, coalesce(sum(r.val), 0)::bigint points
    from src s
    join public.lineups l on l.user_id = s.user_id and l.day = s.src
    left join public.matches m on m.day = s.day
    left join public.ratings r on r.match_id = m.id and r.player_id = l.player_id
    group by s.user_id),
  who as (
    select user_id from pts where p_league is null
    union
    select user_id from public.league_members where league_id = p_league and public.is_member(p_league))
  select u.username, coalesce(p.points, 0)::bigint
  from who join public.profiles u on u.id = who.user_id left join pts p on p.user_id = who.user_id
  order by 2 desc, 1
$$;
revoke execute on function public.standings from public, anon, authenticated;
grant execute on function public.standings to anon, authenticated, service_role;
