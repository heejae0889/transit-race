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
import { stats } from './lib/fetch.mjs';
import { loadRegion } from './lib/region.mjs';
import { busSource, subwaySource } from './sources/index.mjs';

const { region, paths } = loadRegion();
const env = loadEnv();
const bus = busSource(region);
const subway = subwaySource(region);
const previous = existsSync(paths.collected) ? JSON.parse(readFileSync(paths.collected, 'utf8')) : null;

const started = Date.now();
const b = region.bbox;
console.log(`데이터 수집: ${region.name} (${region.id}) ${b.minLat}~${b.maxLat}, ${b.minLng}~${b.maxLng}`);
try {
  const { busStops, busRoutes } = await bus.collect(region, env);

  console.log('4) 지하철역·출구');
  let stations = await subway.collectStations(region);
  const osmReachable = Boolean(stations);
  let stationSource = subway.name;
  if (!stations) {
    if (!previous) throw new Error('지하철역 서버에 연결하지 못했고, 예전에 받아 둔 데이터도 없어요. 잠시 뒤 다시 실행해 주세요.');
    console.log(`  서버에 연결하지 못해서, 예전에 받아 둔 역·출구(${paths.collected})를 그대로 써요.`);
    stations = { stations: previous.subwayStations, exits: previous.subwayExits };
    stationSource = previous.sources?.subway ?? subway.name;
  }

  console.log('5) 지하철 노선 순서');
  // 역 수집이 서버 문제로 실패했다면 노선도 실패할 가능성이 커서, 기다리지 않고 받아 둔 것을 쓴다
  let lines = osmReachable ? await subway.collectLines(region) : [];
  if (lines.length) {
    writeFileSync(paths.lines, JSON.stringify({ source: subway.name, fetchedAt: new Date().toISOString(), lines }));
  } else if (existsSync(paths.lines)) {
    lines = JSON.parse(readFileSync(paths.lines, 'utf8')).lines;
    console.log(`  받지 못해서, 예전에 받아 둔 노선 ${lines.length}개(${paths.lines})를 그대로 써요.`);
  } else {
    console.log('  받지 못했어요. 지하철을 탈 수 없는 데이터가 돼요. 나중에 다시 실행해 주세요.');
  }

  const out = {
    region,
    generatedAt: new Date().toISOString(),
    sources: { bus: bus.name, subway: stationSource },
    busStops,
    busRoutes,
    subwayStations: stations.stations,
    subwayExits: stations.exits,
    subwayLines: lines,
  };
  writeFileSync(paths.collected, JSON.stringify(out));
  console.log(`\n✓ 완료: ${paths.collected}`);
  console.log(`  버스정류장 ${busStops.length} · 버스노선 ${busRoutes.length} · 지하철역 ${stations.stations.length} · 출구 ${stations.exits.length} · 노선 ${lines.length}`);
  console.log(`  API 호출 ${stats.calls}번, 저장해 둔 응답 재사용 ${stats.cacheHits}번, ${((Date.now() - started) / 1000).toFixed(0)}초`);
  console.log(`\n다음: npm run data:check -- --region ${region.id}  →  npm run data:build -- --region ${region.id}`);
} catch (e) {
  console.error(`\n✗ 실패: ${e.message}`);
  console.error(`  (지금까지 API 호출 ${stats.calls}번. 받은 응답은 저장돼 있어서 다시 실행하면 이어서 진행돼요)`);
  process.exit(1);
}
