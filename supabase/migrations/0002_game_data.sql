-- 게임 데이터 (지역별 정류장·노선) 를 DB에 둔다
--
-- 게임은 시작할 때 지역 하나의 데이터를 통째로 받는다: select game_region_data('seoul')
-- 받는 모양은 src/game/data/regions/<id>.json (npm run data:build 결과) 과 같다.
-- 데이터는 npm run data:upload -- --region <id> 로 올린다 (서버 비밀 키 사용, 사용자 컴퓨터에서만).
--
-- 0001_init.sql 의 설계(전국 공용 표)와 이름이 겹치지 않게 game_ 을 붙인다.
-- 누구나 읽을 수 있고(공개 데이터), 쓰기는 비밀 키로만 한다.

create table if not exists game_regions (
  id text primary key,                -- 'seoul'
  name text not null,                 -- '서울'
  bbox jsonb not null,                -- {"minLat":..,"maxLat":..,"minLng":..,"maxLng":..}
  area jsonb,                         -- {"name":"서울","polygon":[[경도,위도],...]}
  fares text not null,                -- 요금 체계 ('capital')
  sources jsonb not null,             -- 출처 표시
  generated_at timestamptz not null,  -- 데이터를 만든 시각 = 판 (브라우저 저장본과 비교)
  uploaded_at timestamptz not null default now()
);

create table if not exists game_stops (
  region_id text not null references game_regions(id) on delete cascade,
  id text not null,
  kind text not null,                 -- bus_stop / subway_station / subway_entrance
  name text not null,
  lat double precision not null,
  lng double precision not null,
  extra jsonb not null default '{}',  -- arsId, lines, stationId, exitNo 등
  primary key (region_id, id)
);

create table if not exists game_routes (
  region_id text not null references game_regions(id) on delete cascade,
  id text not null,
  mode text not null,                 -- subway / city_bus / village_bus / express_bus / wide_bus
  name text not null,
  color text,
  stop_ids text[] not null,
  segment_min real[] not null,
  segment_km real[] not null,
  headway_min real,
  extra jsonb not null default '{}',  -- oneWay, towards, estimated 등
  primary key (region_id, id)
);

-- API로 쓰는 역할에 표 권한을 준다 (새 프로젝트는 SQL로 만든 표에 자동으로 주지 않을 수 있다)
--   anon·authenticated: 읽기만 (아래 정책으로 한 번 더 막는다) / service_role: 데이터 올리기
grant usage on schema public to anon, authenticated, service_role;
grant select on game_regions, game_stops, game_routes to anon, authenticated;
grant select, insert, update, delete on game_regions, game_stops, game_routes to service_role;

alter table game_regions enable row level security;
alter table game_stops enable row level security;
alter table game_routes enable row level security;

drop policy if exists "game_regions read" on game_regions;
drop policy if exists "game_stops read" on game_stops;
drop policy if exists "game_routes read" on game_routes;
create policy "game_regions read" on game_regions for select to anon, authenticated using (true);
create policy "game_stops read" on game_stops for select to anon, authenticated using (true);
create policy "game_routes read" on game_routes for select to anon, authenticated using (true);

-- 지역 하나의 게임 데이터를 JSON 하나로 (없는 지역이면 null)
create or replace function game_region_data(rid text)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  select jsonb_build_object(
    'regionId', r.id,
    'regionName', r.name,
    'region', r.bbox,
    'area', r.area,
    'fares', r.fares,
    'sources', r.sources,
    'generatedAt', r.generated_at,
    'stops', coalesce((
      select jsonb_agg(
        jsonb_build_object('id', s.id, 'kind', s.kind, 'name', s.name, 'position', jsonb_build_object('lat', s.lat, 'lng', s.lng)) || s.extra
        order by s.id)
      from game_stops s where s.region_id = r.id), '[]'::jsonb),
    'routes', coalesce((
      select jsonb_agg(
        jsonb_strip_nulls(jsonb_build_object(
          'id', t.id, 'mode', t.mode, 'name', t.name, 'color', t.color,
          'stopIds', to_jsonb(t.stop_ids), 'segmentMin', to_jsonb(t.segment_min), 'segmentKm', to_jsonb(t.segment_km),
          'headwayMin', t.headway_min)) || t.extra
        order by t.id)
      from game_routes t where t.region_id = r.id), '[]'::jsonb)
  )
  from game_regions r
  where r.id = rid;
$$;

grant execute on function game_region_data(text) to anon, authenticated, service_role;
