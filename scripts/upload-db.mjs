#!/usr/bin/env node
// 게임 데이터 → Supabase DB: npm run data:upload -- --region seoul
//   읽기: src/game/data/regions/<id>.json (npm run data:build 결과)
//   쓰기: game_regions, game_stops, game_routes (supabase/migrations/0002_game_data.sql)
//
// 서버 비밀 키(SUPABASE_SERVICE_ROLE_KEY 또는 SUPABASE_SECRET_KEY)가 필요하다. 이 컴퓨터의 .env.local 에서만 읽고 출력하지 않는다.
// 지역 데이터는 통째로 바꾼다: 그 지역의 정류장·노선을 지우고 새로 넣은 뒤, 마지막에 판(generated_at)을 바꾼다.

import { existsSync, readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { loadEnv } from './lib/env.mjs';
import { loadRegion } from './lib/region.mjs';
import { distM } from './lib/geo.mjs';

const { region, paths } = loadRegion();
if (!existsSync(paths.game)) {
  console.error(`✗ ${paths.game} 이 없어요. 먼저 npm run data:build -- --region ${region.id}`);
  process.exit(1);
}
const env = loadEnv();
const url = env.NEXT_PUBLIC_SUPABASE_URL;
const key = env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error('✗ .env.local 에 NEXT_PUBLIC_SUPABASE_URL 과 SUPABASE_SERVICE_ROLE_KEY(서버 비밀 키)가 필요해요.');
  process.exit(1);
}
if (key.startsWith('sb_publishable_') || key === env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
  console.error('✗ SUPABASE_SERVICE_ROLE_KEY 에 공개 키가 들어 있어요. Supabase > Project Settings > API Keys 의 비밀 키(secret)를 넣어 주세요.');
  process.exit(1);
}

const game = JSON.parse(readFileSync(paths.game, 'utf8'));
const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

const fail = (what, error) => {
  console.error(`✗ ${what}: ${error.message}`);
  if (/relation .* does not exist|Could not find the table/i.test(error.message))
    console.error('  표가 아직 없어요. Supabase > SQL Editor 에서 supabase/migrations/0002_game_data.sql, 0003_nationwide.sql 을 차례로 실행해 주세요.');
  process.exit(1);
};

/** 큰 배열을 나눠서 넣는다 (한 번에 너무 많이 보내지 않게) */
async function insertAll(table, rows, size = 500) {
  for (let i = 0; i < rows.length; i += size) {
    const { error } = await db.from(table).insert(rows.slice(i, i + size));
    if (error) fail(`${table} 넣기`, error);
    process.stdout.write(`\r  ${table} ${Math.min(i + size, rows.length)}/${rows.length}`);
  }
  process.stdout.write('\n');
}

const pick = (obj, omit) => Object.fromEntries(Object.entries(obj).filter(([k]) => !omit.includes(k)));

const stops = game.stops.map((s) => ({
  region_id: game.regionId,
  id: s.id,
  kind: s.kind,
  name: s.name,
  lat: s.position.lat,
  lng: s.position.lng,
  extra: pick(s, ['id', 'kind', 'name', 'position']),
}));
const routes = game.routes.map((r) => ({
  region_id: game.regionId,
  id: r.id,
  mode: r.mode,
  name: r.name,
  color: r.color ?? null,
  stop_ids: r.stopIds,
  segment_min: r.segmentMin,
  segment_km: r.segmentKm,
  headway_min: r.headwayMin ?? null,
  extra: pick(r, ['id', 'mode', 'name', 'color', 'stopIds', 'segmentMin', 'segmentKm', 'headwayMin']),
}));

const segments = roadSegments(game);
console.log(`${game.regionName}(${game.regionId}): 정류장·역 ${stops.length}개, 노선 ${routes.length}개, 문제 구간 ${segments.length}개 올리기`);

// 1. 지역 줄 (처음이면 만든다. 판은 아직 그대로 둔다: 다 올리기 전에 브라우저가 새 판으로 착각하지 않게)
const meta = { id: game.regionId, name: game.regionName, bbox: game.region, area: game.area, fares: game.fares, sources: game.sources };
const { data: existing, error: e0 } = await db.from('game_regions').select('id').eq('id', game.regionId).maybeSingle();
if (e0) fail('지역 확인', e0);
if (!existing) {
  const { error } = await db.from('game_regions').insert({ ...meta, generated_at: '1970-01-01T00:00:00Z' });
  if (error) fail('지역 만들기', error);
}

// 2. 그 지역의 옛 데이터 지우고 새로 넣기
for (const table of ['game_segments', 'game_routes', 'game_stops']) {
  const { error } = await db.from(table).delete().eq('region_id', game.regionId);
  if (error) fail(`${table} 지우기`, error);
}
await insertAll('game_stops', stops);
await insertAll('game_routes', routes);
await insertAll('game_segments', segments, 1000);

// 3. 마지막에 지역 정보와 판을 바꾼다 → 브라우저들이 새 데이터를 받아 간다
const { error: e3 } = await db.from('game_regions').update({ ...meta, generated_at: game.generatedAt, uploaded_at: new Date().toISOString() }).eq('id', game.regionId);
if (e3) fail('지역 정보 바꾸기', e3);

// 4. 확인: 개수만 세어 비교 (경기처럼 큰 지역은 통째로 다시 읽으면 시간이 오래 걸린다)
const count = async (table) => {
  const { count: c, error } = await db.from(table).select('*', { count: 'exact', head: true }).eq('region_id', game.regionId);
  if (error) fail(`${table} 개수 세기`, error);
  return c;
};
const back = { stops: await count('game_stops'), routes: await count('game_routes'), segments: await count('game_segments') };
const ok = back.stops === stops.length && back.routes === routes.length && back.segments === segments.length;
console.log(ok ? `✓ 올리기 끝 (판 ${game.generatedAt})` : `✗ 다시 센 개수가 달라요: 정류장 ${back.stops}, 노선 ${back.routes}, 문제 구간 ${back.segments}`);
process.exit(ok ? 0 : 1);

/**
 * 문제를 낼 도로 구간: 시내·마을버스가 지나는 이웃한 두 정류장 사이 (80~600m).
 * 출발지·도착지는 이 구간 위의 점이다 (src/game/problem.ts 의 roadSegments 와 같은 기준, 지역 경계는 보지 않는다)
 */
function roadSegments(g) {
  const pos = new Map(g.stops.map((s) => [s.id, s.position]));
  const seen = new Set();
  const out = [];
  for (const r of g.routes) {
    if (r.mode !== 'city_bus' && r.mode !== 'village_bus') continue;
    for (let i = 1; i < r.stopIds.length; i++) {
      const [x, y] = [r.stopIds[i - 1], r.stopIds[i]];
      const key = x < y ? `${x}|${y}` : `${y}|${x}`; // 반대 방향은 같은 구간
      if (seen.has(key)) continue;
      seen.add(key);
      const a = pos.get(x);
      const b = pos.get(y);
      if (!a || !b) continue;
      const d = distM(a, b);
      if (d < 80 || d > 600) continue;
      out.push({ region_id: g.regionId, id: out.length + 1, a_lat: a.lat, a_lng: a.lng, b_lat: b.lat, b_lng: b.lng });
    }
  }
  return out;
}
