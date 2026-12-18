-- 전국 랜덤 문제: 대중교통이 있는 곳이면 어디든 출발지·도착지가 된다
--
--   1. game_pick_problem(문제 번호) : 전국의 버스 도로 구간 중에서 출발 구간과, 3~8km 떨어진 도착 구간을 고른다
--      (같은 번호면 누구에게나 같은 결과 → 멀티플레이도 같은 문제)
--   2. game_area_data(사각 범위)    : 그 범위의 정류장·역과, 범위를 지나는 노선(범위 안 구간만)을 돌려준다
--      (전국 데이터를 통째로 받지 않고 문제 주변만 받는다)
--
-- 0002_game_data.sql 다음에 실행한다. 여러 번 실행해도 된다.
-- 구간(game_segments)은 npm run data:upload 가 노선에서 만들어 함께 올린다.

create table if not exists game_segments (
  region_id text not null references game_regions(id) on delete cascade,
  id int not null,
  a_lat double precision not null,
  a_lng double precision not null,
  b_lat double precision not null,
  b_lng double precision not null,
  primary key (region_id, id)
);

create index if not exists game_segments_a_lat on game_segments (a_lat);
create index if not exists game_stops_lat on game_stops (lat);
create index if not exists game_routes_stop_ids on game_routes using gin (stop_ids);

grant select on game_segments to anon, authenticated;
grant select, insert, update, delete on game_segments to service_role;
alter table game_segments enable row level security;
drop policy if exists "game_segments read" on game_segments;
create policy "game_segments read" on game_segments for select to anon, authenticated using (true);

-- 두 점 사이 거리 (m). 짧은 거리라 평면으로 계산해도 충분하다
create or replace function game_dist_m(lat1 double precision, lng1 double precision, lat2 double precision, lng2 double precision)
returns double precision
language sql
immutable
as $$
  select sqrt(power((lat2 - lat1) * 110540.0, 2) + power((lng2 - lng1) * 111320.0 * cos(radians((lat1 + lat2) / 2)), 2));
$$;

-- 문제 번호 → 출발 구간·도착 구간. 구간이 하나도 없으면 null
-- 출발 구간 후보를 번호로 섞은 순서대로 보며, 3~8km 안에 도착 구간이 있는 첫 후보를 쓴다
-- (구간 위의 점은 0.3~0.7 지점이라 실제 거리는 조금 달라질 수 있어 범위를 안쪽으로 300m 좁혀 고른다)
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
begin
  for s in
    select * from game_segments
    order by md5(p_seed::text || ':s:' || region_id || ':' || id)
    limit 20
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

-- 사각 범위의 게임 데이터 (모양은 지역 데이터와 같고, 지역 정보는 regions 에 모아 준다)
--   stops  : 범위 안 정류장·역·출구 + 범위를 지나는 노선이 쓰는 정류장
--   routes : 범위 안 정류장을 하나라도 지나는 노선. 범위 안 첫 정류장~마지막 정류장 사이만 잘라서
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
    select t.region_id, t.id, t.mode, t.name, t.color, t.headway_min, t.extra,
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
          'headwayMin', c.headway_min)) || c.extra)
      from clipped c), '[]'::jsonb),
    'regions', coalesce((
      select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'fares', r.fares, 'sources', r.sources, 'generatedAt', r.generated_at))
      from game_regions r where r.id in (select distinct region_id from used)), '[]'::jsonb)
  );
$$;

grant execute on function game_dist_m(double precision, double precision, double precision, double precision) to anon, authenticated, service_role;
grant execute on function game_pick_problem(bigint, double precision, double precision) to anon, authenticated, service_role;
grant execute on function game_area_data(double precision, double precision, double precision, double precision) to anon, authenticated, service_role;
