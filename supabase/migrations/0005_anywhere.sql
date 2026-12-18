-- 전국 어디서 어디로든: 출발 구간과 도착 구간을 전국에서 따로 고른다
--
--   zone      : 땅으로 이어진 곳끼리 묶은 이름. 비행기·배가 들어오기 전까지는 같은 zone 안에서만 문제를 낸다
--               (main = 본토, jeju = 제주, ulleung = 울릉, seohae = 백령·대청·연평)
--   game_pick_problem(문제 번호) : 출발 구간 하나, 같은 zone에서 3km 넘게 떨어진 도착 구간 하나 (거리 위쪽 제한 없음)
--   game_area_data(...)          : 노선 조각마다 전체 노선에서의 시작 위치(offset)를 함께 준다
--                                  (게임 중 다른 곳을 더 받았을 때 같은 노선의 조각을 이어 붙이려고)
-- (Supabase > SQL Editor 에서 한 번 실행. 0004 다음에. 여러 번 실행해도 괜찮다)

alter table game_segments
  add column if not exists zone text
  generated always as (
    case
      when a_lat < 33.7 then 'jeju'
      when a_lng > 130.5 then 'ulleung'
      when a_lng < 125.95 and a_lat > 37.5 then 'seohae'
      else 'main'
    end
  ) stored;
create index if not exists game_segments_zone_rk on game_segments (zone, rk);

drop function if exists game_pick_problem(bigint, double precision, double precision);
create function game_pick_problem(p_seed bigint, min_m double precision default 3000, max_m double precision default null)
returns jsonb
language plpgsql
stable
security invoker
set search_path = public
as $$
declare
  s record;
  d record;
  at_s integer := (('x' || substr(md5(p_seed::text || ':s'), 1, 8))::bit(32))::integer;
  at_d integer := (('x' || substr(md5(p_seed::text || ':d'), 1, 8))::bit(32))::integer;
begin
  for s in
    (select * from game_segments where rk >= at_s order by rk limit 20)
    union all
    (select * from game_segments where rk < at_s order by rk limit 20) -- 끝까지 가면 처음부터
  loop
    for d in
      (select * from game_segments g where g.zone = s.zone and g.rk >= at_d order by g.rk limit 100)
      union all
      (select * from game_segments g where g.zone = s.zone and g.rk < at_d order by g.rk limit 100)
    loop
      if game_dist_m(s.a_lat, s.a_lng, d.a_lat, d.a_lng) between min_m and coalesce(max_m, 1e9) then
        return jsonb_build_object(
          'start', jsonb_build_object(
            'a', jsonb_build_object('lat', s.a_lat, 'lng', s.a_lng),
            'b', jsonb_build_object('lat', s.b_lat, 'lng', s.b_lng)),
          'destination', jsonb_build_object(
            'a', jsonb_build_object('lat', d.a_lat, 'lng', d.a_lng),
            'b', jsonb_build_object('lat', d.b_lat, 'lng', d.b_lng)));
      end if;
    end loop;
  end loop;
  return null;
end;
$$;
grant execute on function game_pick_problem(bigint, double precision, double precision) to anon, authenticated, service_role;

create or replace function game_area_data(min_lat double precision, max_lat double precision, min_lng double precision, max_lng double precision)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  -- (materialized: 순서대로 한 번씩만 계산하게 해서, 정류장×노선을 전부 맞춰 보는 느린 계획을 피한다)
  with inside as materialized (
    select region_id, id from game_stops
    where lat between min_lat and max_lat and lng between min_lng and max_lng
  ),
  cand as materialized (
    select t.region_id, t.id, t.stop_ids from game_routes t
    where t.stop_ids && (select coalesce(array_agg(id), '{}') from inside)
  ),
  cand_stops as materialized (
    select c.region_id, c.id, u.sid, u.o
    from cand c cross join lateral unnest(c.stop_ids) with ordinality as u(sid, o)
  ),
  win as (
    select cs.region_id, cs.id, min(cs.o)::int as lo, max(cs.o)::int as hi
    from cand_stops cs
    join inside i on i.id = cs.sid and i.region_id = cs.region_id
    group by cs.region_id, cs.id
  ),
  clipped as (
    select t.region_id, t.id, t.mode, t.name, t.color, t.headway_min, t.extra, w.lo,
      t.stop_ids[w.lo:w.hi] as stop_ids,
      t.segment_min[w.lo:w.hi - 1] as segment_min,
      t.segment_km[w.lo:w.hi - 1] as segment_km
    from game_routes t
    join win w on w.region_id = t.region_id and w.id = t.id
    where w.hi > w.lo
  ),
  used as (
    select distinct region_id, unnest(stop_ids) as id from clipped
    union
    select region_id, id from inside
  )
  select jsonb_build_object(
    'stops', coalesce((
      select jsonb_agg(
        jsonb_build_object('id', s.id, 'kind', s.kind, 'name', s.name, 'position', jsonb_build_object('lat', s.lat, 'lng', s.lng)) || s.extra)
      from game_stops s join used u on u.region_id = s.region_id and u.id = s.id), '[]'::jsonb),
    'routes', coalesce((
      select jsonb_agg(
        jsonb_strip_nulls(jsonb_build_object(
          'id', c.id, 'mode', c.mode, 'name', c.name, 'color', c.color,
          'stopIds', to_jsonb(c.stop_ids), 'segmentMin', to_jsonb(c.segment_min), 'segmentKm', to_jsonb(c.segment_km),
          'headwayMin', c.headway_min)) || (c.extra - 'towards') || jsonb_build_object('offset', c.lo - 1))
      from clipped c), '[]'::jsonb),
    'regions', coalesce((
      select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'fares', r.fares, 'sources', r.sources, 'generatedAt', r.generated_at))
      from game_regions r where r.id in (select distinct region_id from used)), '[]'::jsonb)
  );
$$;
grant execute on function game_area_data(double precision, double precision, double precision, double precision) to anon, authenticated, service_role;
