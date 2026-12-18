#!/usr/bin/env node
// 대중교통 데이터 수집: npm run data:collect -- --region seoul-gangnam  (--fresh: 저장된 응답 무시)
//
// 지역 설정(regions/<id>.json)의 출처대로 받는다.
//   버스: scripts/sources/<bus.source>  (지금은 seoul)
//   지하철: scripts/sources/osm         (역·출구·노선 순서)
// 결과: data/regions/<id>/collected.json, subway-lines.json
// 원본 응답은 data/raw/cache 에 저장돼서 다시 실행하면 이어서 진행한다.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { loadEnv } from './lib/env.mjs';
import { cachedFetch, stats } from './lib/fetch.mjs';
import { loadRegion } from './lib/region.mjs';
import { busSource, subwaySource } from './sources/index.mjs';
import { QuotaError } from './sources/tago.mjs';

const { region, paths } = loadRegion();
const env = loadEnv();
const bus = busSource(region);
const subway = subwaySource(region);
const previous = existsSync(paths.collected) ? JSON.parse(readFileSync(paths.collected, 'utf8')) : null;

const started = Date.now();
const b = region.bbox;
console.log(`데이터 수집: ${region.name} (${region.id}) ${b.minLat}~${b.maxLat}, ${b.minLng}~${b.maxLng}`);
try {
  const area = await collectArea(region);
  const { busStops, busRoutes } = await bus.collect(region, env);

  if (!subway.none) console.log('4) 지하철역·출구');
  let stations = await subway.collectStations(region);
  const osmReachable = Boolean(stations);
  let stationSource = subway.name;
  if (!stations) {
    if (!previous) throw new Error('지하철역 서버에 연결하지 못했고, 예전에 받아 둔 데이터도 없어요. 잠시 뒤 다시 실행해 주세요.');
    console.log(`  서버에 연결하지 못해서, 예전에 받아 둔 역·출구(${paths.collected})를 그대로 써요.`);
    stations = { stations: previous.subwayStations, exits: previous.subwayExits };
    stationSource = previous.sources?.subway ?? subway.name;
  }

  if (!subway.none) console.log('5) 지하철 노선 순서');
  // 역 수집이 서버 문제로 실패했다면 노선도 실패할 가능성이 커서, 기다리지 않고 받아 둔 것을 쓴다
  let lines = osmReachable ? await subway.collectLines(region) : [];
  if (lines.length) {
    writeFileSync(paths.lines, JSON.stringify({ source: subway.name, fetchedAt: new Date().toISOString(), lines }));
  } else if (existsSync(paths.lines)) {
    lines = JSON.parse(readFileSync(paths.lines, 'utf8')).lines;
    console.log(`  받지 못해서, 예전에 받아 둔 노선 ${lines.length}개(${paths.lines})를 그대로 써요.`);
  } else if (!subway.none) {
    console.log('  받지 못했어요. 지하철을 탈 수 없는 데이터가 돼요. 나중에 다시 실행해 주세요.');
  }

  // 선로 모양 (기차 지역만)
  let railTracks = [];
  if (region.subway?.trackLines?.length) {
    console.log('6) 선로 모양');
    railTracks = osmReachable ? await subway.collectTracks(region) : null;
    if (!railTracks?.length) {
      railTracks = previous?.railTracks ?? [];
      console.log(`  받지 못해서, 예전에 받아 둔 선로 ${railTracks.length}개를 그대로 써요.`);
    }
  }

  const out = {
    region,
    area,
    generatedAt: new Date().toISOString(),
    sources: Object.fromEntries(Object.entries({ bus: bus.name, subway: stationSource }).filter(([, v]) => v)),
    busStops,
    busRoutes,
    subwayStations: stations.stations,
    subwayExits: stations.exits,
    subwayLines: lines,
    railTracks,
  };
  writeFileSync(paths.collected, JSON.stringify(out));
  console.log(`\n✓ 완료: ${paths.collected}`);
  console.log(`  버스정류장 ${busStops.length} · 버스노선 ${busRoutes.length} · 지하철역 ${stations.stations.length} · 출구 ${stations.exits.length} · 노선 ${lines.length}`);
  console.log(`  API 호출 ${stats.calls}번, 저장해 둔 응답 재사용 ${stats.cacheHits}번, ${((Date.now() - started) / 1000).toFixed(0)}초`);
  console.log(`\n다음: npm run data:check -- --region ${region.id}  →  npm run data:build -- --region ${region.id}`);
} catch (e) {
  console.error(`\n✗ 실패: ${e.message}`);
  console.error(`  (지금까지 API 호출 ${stats.calls}번. 받은 응답은 저장돼 있어서 다시 실행하면 이어서 진행돼요)`);
  // 3 = 오늘 호출 한도를 다 씀 (all.mjs가 남은 지역을 멈춘다)
  process.exit(e.name === 'QuotaError' || e instanceof QuotaError ? 3 : 1);
}

/**
 * 문제를 낼 실제 경계선. 지역 설정에 polygon이 있으면 그것을, osmRelation만 있으면 OpenStreetMap(Nominatim)에서 받는다
 * 결과: { name, source, polygon: [[경도, 위도], ...] } 또는 null
 */
async function collectArea(region) {
  const a = region.area;
  if (!a) return null;
  if (a.polygon) return a;
  if (!a.osmRelation) return null;
  console.log('0) 경계선');
  const t = a.simplify ?? 0.0006;
  const body = await cachedFetch(
    'nominatimArea',
    `https://nominatim.openstreetmap.org/lookup?osm_ids=R${a.osmRelation}&format=json&polygon_geojson=1&polygon_threshold=${t}`,
    { headers: { 'User-Agent': 'transit-race-data/1.0 (https://github.com/heejae0889/transit-race)' } },
  );
  const g = body?.[0]?.geojson;
  if (!g) throw new Error(`경계선(relation ${a.osmRelation})을 받지 못했어요`);
  // 섬처럼 여러 조각이면 가장 큰 조각의 바깥 선
  const rings = g.type === 'Polygon' ? [g.coordinates[0]] : g.type === 'MultiPolygon' ? g.coordinates.map((p) => p[0]) : [];
  const ring = rings.sort((x, y) => y.length - x.length)[0];
  if (!ring) throw new Error(`경계선 모양을 알 수 없어요 (${g.type})`);
  const polygon = ring.map(([lng, lat]) => [Math.round(lng * 1e6) / 1e6, Math.round(lat * 1e6) / 1e6]);
  console.log(`  ${body[0].name}: 점 ${polygon.length}개`);
  return { name: a.name, source: `© OpenStreetMap contributors (ODbL), relation ${a.osmRelation}, Nominatim 단순화(${t})`, polygon };
}
