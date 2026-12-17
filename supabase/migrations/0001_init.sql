-- 대중교통 레이스 초기 스키마 (Supabase / Postgres)
--
-- 설계 원칙
-- 1. 정류장·노선은 전국 공용 테이블에 쌓는다. 지역(region)은 "문제를 내는 구역"일 뿐이라
--    강남으로 시작해도 전국으로 늘릴 때 구조를 바꿀 필요가 없다.
-- 2. 요금 체계는 fare_area(예: 수도권 통합환승)로 나눈다.
-- 3. 실시간 위치·채팅은 테이블이 아니라 Supabase Realtime 채널(broadcast/presence)로 주고받는다.
--    테이블에는 리플레이·고스트에 필요한 이벤트만 남긴다.
-- 4. 카카오 API 결과는 저장하지 않는다 (약관). 여기 쌓는 것은 공공데이터뿐이다.

-- ---------- 지역과 요금 ----------
create table fare_areas (
  id text primary key,                 -- 'capital' (수도권 통합환승) 등
  name text not null,
  fare_table jsonb not null            -- src/game/fares.ts 의 FareTable 형식
);

create table regions (
  id text primary key,                 -- 'seoul-gangnam'
  name text not null,                  -- '서울 강남'
  fare_area_id text not null references fare_areas(id),
  min_lat double precision not null,
  min_lng double precision not null,
  max_lat double precision not null,
  max_lng double precision not null,
  is_active boolean not null default false
);

-- ---------- 정류장·역 (전국 공용) ----------
create type stop_kind as enum ('bus_stop', 'subway_station', 'subway_entrance', 'train_station', 'airport', 'ferry_terminal');

create table stops (
  id text primary key,                 -- 출처 접두어 + 원본 ID, 예: 'seoulbus:23285', 'subway:0222'
  kind stop_kind not null,
  name text not null,
  lat double precision not null,
  lng double precision not null,
  parent_id text references stops(id), -- 출구 → 역
  exit_no text,                        -- 지하철 출구 번호 ('1', '10-1')
  fare_area_id text references fare_areas(id),
  source text not null,                -- 데이터 출처 (공공데이터 API 이름)
  updated_at timestamptz not null default now()
);
create index stops_lat_lng on stops (lat, lng);
create index stops_parent on stops (parent_id);

-- ---------- 노선 ----------
create type route_mode as enum ('subway', 'city_bus', 'village_bus', 'intercity_bus', 'express_bus', 'train', 'flight', 'ferry');

create table routes (
  id text primary key,                 -- 'seoulbus:100100118', 'subway:2'
  mode route_mode not null,
  name text not null,                  -- '472', '2호선'
  color text,
  capacity int,                        -- 마라톤 대회 모드의 버스 정원 (null = 제한 없음)
  fare_area_id text references fare_areas(id),
  source text not null
);

-- 노선별 정류장 순서
create table route_stops (
  route_id text not null references routes(id) on delete cascade,
  direction smallint not null default 0,  -- 0 = 상행/기점→종점, 1 = 반대
  seq int not null,
  stop_id text not null references stops(id),
  cum_distance_km double precision,       -- 기점부터 누적 거리 (거리 추가요금 계산)
  primary key (route_id, direction, seq)
);
create index route_stops_stop on route_stops (stop_id);

-- 시간대 구분: 'weekday_early'(05-07), 'weekday_peak_am'(07-09), 'weekday_day', 'weekday_peak_pm'(18-20),
--               'weekday_night'(20-24), 'late_night'(00-05), 'weekend_day', 'weekend_night'
create table segment_times (
  route_id text not null,
  direction smallint not null,
  seq int not null,                       -- seq → seq+1 구간
  time_band text not null,
  travel_min real not null,
  primary key (route_id, direction, seq, time_band),
  foreign key (route_id, direction, seq) references route_stops(route_id, direction, seq) on delete cascade
);

create table headways (
  route_id text not null references routes(id) on delete cascade,
  direction smallint not null,
  time_band text not null,
  headway_min real not null,              -- 배차 간격
  first_min int,                          -- 첫차 (자정부터 분)
  last_min int,                           -- 막차
  primary key (route_id, direction, time_band)
);

-- 환승 (같은 역 노선 간 또는 걸어서 갈아타는 정류장 쌍)
create table transfers (
  from_stop_id text not null references stops(id),
  to_stop_id text not null references stops(id),
  walk_min real not null,
  best_car text,                          -- 빠른 환승 칸 (예: '3-2')
  primary key (from_stop_id, to_stop_id)
);

-- 실제 그 시간대 운행 기록 (2단계: 기록 데이터 재생)
create table recorded_snapshots (
  id bigserial primary key,
  region_id text not null references regions(id),
  recorded_at timestamptz not null,       -- 실제로 수집한 시각
  kind text not null,                     -- 'bus_arrivals', 'subway_arrivals', 'road_speed'
  data jsonb not null
);
create index recorded_snapshots_lookup on recorded_snapshots (region_id, kind, recorded_at);

-- ---------- 문제와 경기 ----------
create table problems (
  id uuid primary key default gen_random_uuid(),
  region_id text not null references regions(id),
  title text,                              -- '강남역 11번 출구 → 선릉역'
  start_lat double precision not null,
  start_lng double precision not null,
  dest_lat double precision not null,
  dest_lng double precision not null,
  start_minute int not null,               -- 문제 시각 (자정부터 분, 8:10 → 490)
  is_weekday boolean not null default true,
  budget int not null default 10000,
  longest_ride_min real not null,          -- 압축 비율 계산용 (clock.ts computeRatio)
  time_limit_sec int not null default 600,
  snapshot_at timestamptz,                 -- 기록 데이터를 쓸 경우 그 시각
  daily_date date unique,                  -- 오늘의 문제로 쓰는 날짜
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

create table profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  nickname text not null,
  rating int not null default 1000,
  created_at timestamptz not null default now()
);

create type match_mode as enum ('ranked', 'ai', 'friend', 'daily', 'ghost', 'marathon');
create type match_status as enum ('waiting', 'playing', 'finished', 'abandoned');

create table matches (
  id uuid primary key default gen_random_uuid(),
  problem_id uuid not null references problems(id),
  mode match_mode not null,
  status match_status not null default 'waiting',
  ratio real not null,                     -- 이 판의 압축 비율 (게임초 / 실제분)
  invite_code text unique,                 -- 친구 대결 링크
  created_at timestamptz not null default now(),
  started_at timestamptz,
  ended_at timestamptz
);

create table match_players (
  match_id uuid not null references matches(id) on delete cascade,
  player_id uuid references auth.users(id), -- AI·고스트는 null
  kind text not null default 'human',      -- 'human' | 'ai' | 'ghost' (화면에 분명히 표시)
  ghost_of uuid,                           -- 고스트면 원본 match_players 기록
  arrived_at_ms int,                       -- 출발 후 도착까지 걸린 화면 시간(ms)
  money_left int,
  score real not null default 0,
  rank int,
  primary key (match_id, player_id)
);

-- 리플레이·고스트용 이벤트 기록 (위치 동기화 자체는 Realtime 채널)
create table match_events (
  id bigserial primary key,
  match_id uuid not null references matches(id) on delete cascade,
  player_id uuid,
  t_ms int not null,                       -- 출발 후 화면 시간
  type text not null,                      -- 'walk' | 'board' | 'alight' | 'transfer' | 'taxi' | 'arrive'
  lat double precision,
  lng double precision,
  payload jsonb
);
create index match_events_match on match_events (match_id, t_ms);

-- ---------- 접근 권한 (RLS) ----------
alter table fare_areas enable row level security;
alter table regions enable row level security;
alter table stops enable row level security;
alter table routes enable row level security;
alter table route_stops enable row level security;
alter table segment_times enable row level security;
alter table headways enable row level security;
alter table transfers enable row level security;
alter table recorded_snapshots enable row level security;
alter table problems enable row level security;
alter table profiles enable row level security;
alter table matches enable row level security;
alter table match_players enable row level security;
alter table match_events enable row level security;

-- 교통 데이터와 문제는 누구나 읽기만 가능 (쓰기는 서버의 service_role 키로만)
create policy "public read" on fare_areas for select using (true);
create policy "public read" on regions for select using (true);
create policy "public read" on stops for select using (true);
create policy "public read" on routes for select using (true);
create policy "public read" on route_stops for select using (true);
create policy "public read" on segment_times for select using (true);
create policy "public read" on headways for select using (true);
create policy "public read" on transfers for select using (true);
create policy "public read" on recorded_snapshots for select using (true);
create policy "public read" on problems for select using (true);

create policy "profiles readable" on profiles for select using (true);
create policy "own profile" on profiles for all using (auth.uid() = id) with check (auth.uid() = id);

create policy "matches readable" on matches for select using (true);
create policy "match players readable" on match_players for select using (true);
create policy "match events readable" on match_events for select using (true);
-- 경기 생성·결과 기록은 서버(API 라우트)가 service_role 키로 한다.

-- ---------- 첫 지역: 서울 강남 ----------
insert into fare_areas (id, name, fare_table) values (
  'capital', '수도권 통합환승',
  '{"base":{"subway":1550,"city_bus":1500,"village_bus":1200},"baseDistanceKm":10,"extraEveryKm":5,"extraFare":100,"transferWindowMin":30,"nightTransferWindowMin":60,"maxRidesPerJourney":5}'
);

insert into regions (id, name, fare_area_id, min_lat, min_lng, max_lat, max_lng, is_active) values
  ('seoul-gangnam', '서울 강남', 'capital', 37.470, 127.000, 37.530, 127.080, true);
