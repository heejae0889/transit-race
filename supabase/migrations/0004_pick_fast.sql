-- 전국 데이터용: 출발 구간을 고를 때 표 전체를 정렬하지 않게
--
-- 구간마다 정해진 무작위 번호(rk)를 붙여 두고, 문제 번호로 정한 자리에서 가까운 것부터 고른다.
-- 구간이 수십만 개여도 색인 하나로 바로 찾는다. 같은 문제 번호면 언제나 같은 문제가 나온다.
-- (Supabase > SQL Editor 에서 한 번 실행. 여러 번 실행해도 괜찮다)

alter table game_segments
  add column if not exists rk integer
  generated always as ((('x' || substr(md5(region_id || ':' || id::text), 1, 8))::bit(32))::integer) stored;
create index if not exists game_segments_rk on game_segments (rk);

create or replace function game_pick_problem(p_seed bigint, min_m double precision default 3000, max_m double precision default 8000)
returns jsonb
language plpgsql
stable
security invoker
set search_path = public
as $$
declare
  s record;
  d record;
  lo double precision := min_m + 300;
  hi double precision := max_m - 300;
  dlat double precision;
  dlng double precision;
  at integer := (('x' || substr(md5(p_seed::text || ':s'), 1, 8))::bit(32))::integer;
begin
  for s in
    (select * from game_segments where rk >= at order by rk limit 20)
    union all
    (select * from game_segments where rk < at order by rk limit 20) -- 끝까지 가면 처음부터
  loop
    dlat := hi / 110540.0;
    dlng := hi / (111320.0 * cos(radians(s.a_lat)));
    select * into d from game_segments g
    where g.a_lat between s.a_lat - dlat and s.a_lat + dlat
      and g.a_lng between s.a_lng - dlng and s.a_lng + dlng
      and game_dist_m(s.a_lat, s.a_lng, g.a_lat, g.a_lng) between lo and hi
    order by md5(p_seed::text || ':d:' || g.region_id || ':' || g.id)
    limit 1;
    if found then
      return jsonb_build_object(
        'start', jsonb_build_object(
          'a', jsonb_build_object('lat', s.a_lat, 'lng', s.a_lng),
          'b', jsonb_build_object('lat', s.b_lat, 'lng', s.b_lng)),
        'destination', jsonb_build_object(
          'a', jsonb_build_object('lat', d.a_lat, 'lng', d.a_lng),
          'b', jsonb_build_object('lat', d.b_lat, 'lng', d.b_lng)));
    end if;
  end loop;
  return null;
end;
$$;

grant execute on function game_pick_problem(bigint, double precision, double precision) to anon, authenticated, service_role;
