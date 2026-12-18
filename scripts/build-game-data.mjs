#!/usr/bin/env node
// 수집 데이터 → 게임 데이터: npm run data:build -- --region seoul-gangnam
//   읽기: data/regions/<id>/collected.json (+ subway-lines.json)
//   쓰기: src/game/data/regions/<id>.json
//
// 버스
//   - 출처 규칙(scripts/sources/<bus.source>)으로 노선을 거르고 요금 종류를 정한다
//   - 버스가 서지 않는 가상 정류장은 뺀다
//   - 노선은 기점→회차→기점 한 줄이므로 한 방향(oneWay)으로만 탄다
//   - 서울 노선 목록은 기점을 처음에만 적으므로, 끝에서 기점으로 돌아가는 구간을 붙인다
//   - 게임 범위(지역 + gamePadDeg) 밖으로 잠깐(3km 이내) 나갔다 들어오면 이어서 한 구간으로 보고,
//     더 멀리 나가면 노선을 끊는다
//   - 소요 시간은 API에 없어서 "정류장 사이 거리 × 1.25(도로 우회) ÷ 평균 속도 + 정차 시간"으로 추정한다
// 지하철
//   - OSM 노선 관계의 역 순서를 쓴다. 지역 안 구간이 같은 운행 계통(종점만 다름)은 하나로 친다
//   - 같은 이름의 역(예: 강남 2호선·신분당선)은 하나로 합치고, 출구는 이름으로 붙인다
//   - 소요 시간은 역 사이 거리 ÷ 표정속도로 추정한다

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { distM, inBox, padBox, r1, r6 } from './lib/geo.mjs';
import { loadRegion } from './lib/region.mjs';
import { busSource } from './sources/index.mjs';
import { GENERAL_TRAIN, lineInfo, normStation } from './sources/osm.mjs';
import { railRoutesFromTracks } from './lib/rail-tracks.mjs';

const { region, paths } = loadRegion();
if (!existsSync(paths.collected)) {
  console.error(`✗ ${paths.collected} 이 없어요. 먼저 npm run data:collect -- --region ${region.id}`);
  process.exit(1);
}
const data = JSON.parse(readFileSync(paths.collected, 'utf8'));
const bus = busSource(region);
const inGame = inBox(padBox(region.bbox, region.gamePadDeg));

// ---------- 버스 ----------
const BUS_KMH = { city_bus: 16, village_bus: 14, express_bus: 20, wide_bus: 22 };
const DWELL_MIN = 0.4;
const DEFAULT_HEADWAY = { city_bus: 10, village_bus: 12, express_bus: 20, wide_bus: 20 };

const stops = new Map(); // id → stop
const routes = [];
const skipped = {};

for (const r of data.busRoutes) {
  const rule = bus.normalizeRoute(r);
  if (!rule.include) {
    skipped[rule.reason] = (skipped[rule.reason] ?? 0) + 1;
    continue;
  }
  const { mode, color } = rule;
  // 끝 정류장 → 기점으로 돌아가는 구간 (기점이 2km 안에 있을 때만: 편도 노선은 그대로)
  const seq = [...r.stops];
  if (seq.length > 2 && seq[0].stationId !== seq[seq.length - 1].stationId && distM(seq[0], seq[seq.length - 1]) < 2000) seq.push(seq[0]);
  // 노선 위 누적 거리 (가상 정류장 포함)
  const cum = [0];
  for (let i = 1; i < seq.length; i++) cum.push(cum[i - 1] + distM(seq[i - 1], seq[i]));
  const MAX_OUTSIDE_M = 3000;

  let run = [];
  let part = 0;
  const flush = () => {
    if (run.length >= 2) {
      const segKm = [];
      const segMin = [];
      for (let k = 1; k < run.length; k++) {
        const km = ((cum[run[k]] - cum[run[k - 1]]) * 1.25) / 1000;
        segKm.push(r1(km));
        segMin.push(r1((km / BUS_KMH[mode]) * 60 + DWELL_MIN));
      }
      const ss = run.map((i) => seq[i]);
      routes.push({
        id: `bus-${r.id}-${part++}`,
        mode,
        name: r.name,
        color,
        stopIds: ss.map((s) => `b-${s.stationId}`),
        towards: ss.map((s) => s.direction ?? ''),
        segmentMin: segMin,
        segmentKm: segKm,
        headwayMin: r.headwayMin > 0 && r.headwayMin <= 120 ? r.headwayMin : DEFAULT_HEADWAY[mode],
        oneWay: true,
        estimated: true,
      });
    }
    run = [];
  };
  seq.forEach((s, i) => {
    if (bus.isVirtualStop(s)) return;
    if (!inGame(s)) return; // 범위 밖: 다시 들어올 때 거리로 이을지 정한다
    // 마지막으로 넣은 정류장에서 범위 밖을 너무 오래 돌아 왔으면 끊는다
    if (run.length && cum[i] - cum[run[run.length - 1]] > MAX_OUTSIDE_M && seq.slice(run[run.length - 1] + 1, i).some((x) => !inGame(x))) flush();
    const id = `b-${s.stationId}`;
    if (!stops.has(id)) stops.set(id, { id, kind: 'bus_stop', name: s.name, arsId: s.arsId, position: { lat: r6(s.lat), lng: r6(s.lng) } });
    // 같은 정류장이 연달아 나오면(회차 등) 한 번만
    if (run.length && seq[run[run.length - 1]].stationId === s.stationId) return;
    run.push(i);
  });
  flush();
}

// ---------- 지하철 ----------
const SUBWAY_KMH = 33; // 표정속도 (정차 포함 평균)
// 수도권 밖 지하철 지역은 역 이름 앞에 도시를 붙인다 (서울 시청역 ≠ 부산 시청역)
const stationId = (name) => `s-${region.subway?.idPrefix ?? ''}${name}`;
// 같은 이름이라도 3km 넘게 떨어져 있으면 다른 역이다 (5호선 양평 ≠ 경의중앙선 양평)
const SAME_STATION_M = 3000;
const stationsByName = new Map(); // 이름 → [{ id, name, lat, lng, kind }]
const stationById = new Map();
for (const s of data.subwayStations) {
  const name = normStation(s.name);
  if (!name) continue;
  const list = stationsByName.get(name) ?? [];
  stationsByName.set(name, list);
  const c = list.find((x) => distM(x, s) < SAME_STATION_M);
  if (!c) {
    const st = { id: stationId(list.length ? `${name}~${list.length + 1}` : name), name, lat: s.lat, lng: s.lng, kind: s.kind };
    list.push(st);
    stationById.set(st.id, st);
  } else if (c.kind !== 'subway' && s.kind === 'subway') Object.assign(c, { lat: s.lat, lng: s.lng, kind: s.kind }); // 지하철 태그가 있는 점을 대표 위치로
}
/** 이름으로 역 찾기. 같은 이름이 여러 곳이면 near에 가장 가까운 것 */
function findStation(rawName, near) {
  const list = stationsByName.get(normStation(rawName));
  if (!list?.length) return null;
  if (list.length === 1 || !near) return list[0];
  return list.reduce((a, b) => (distM(a, near) <= distM(b, near) ? a : b));
}

const subwayRoutes = [];
const runSeen = new Set();
function addLine(info, names, idSuffix, points) {
  let ids = [];
  const pushRun = () => {
    const list = ids;
    ids = [];
    if (list.length < 2) return;
    const sig = info.key + ':' + list.join('>');
    if (runSeen.has(sig)) return;
    runSeen.add(sig);
    const segKm = [];
    const segMin = [];
    for (let k = 1; k < list.length; k++) {
      const km = (distM(stationById.get(list[k - 1]), stationById.get(list[k])) * 1.1) / 1000;
      segKm.push(r1(km));
      segMin.push(Math.max(1, r1((km / (info.kmh ?? SUBWAY_KMH)) * 60)));
    }
    subwayRoutes.push({
      id: `subway-${info.key.replace(' ', '-')}-${idSuffix}-${subwayRoutes.length}`,
      mode: info.mode ?? 'subway',
      name: info.name,
      color: info.color,
      stopIds: list,
      segmentMin: segMin,
      segmentKm: segKm,
      headwayMin: info.headwayMin,
      oneWay: true,
      estimated: true,
      ...(info.fareKmWon ? { fareKmWon: info.fareKmWon, minFareWon: info.minFareWon } : {}),
    });
  };
  let prev = null;
  names.forEach((n, k) => {
    // 노선의 정차 지점 좌표가 있으면 그걸로, 없으면(예전에 받은 데이터) 앞 역에 가까운 것으로 고른다
    const st = findStation(n, points?.[k] ?? prev);
    if (st) prev = st;
    // 게임 범위 밖으로 나가면 끊는다
    if (!st || !inGame(st)) {
      pushRun();
      return;
    }
    if (ids[ids.length - 1] !== st.id) ids.push(st.id);
  });
  pushRun();
}

let lines = data.subwayLines?.length ? data.subwayLines : null;
if (!lines && existsSync(paths.lines)) lines = JSON.parse(readFileSync(paths.lines, 'utf8')).lines;
if (!lines?.length && region.subway) console.warn('⚠ 지하철 노선 순서 데이터가 없어요. 지하철을 탈 수 없는 게임 데이터가 돼요.');
for (const rel of lines ?? []) {
  const info = lineInfo(rel, region.subway?.city);
  if (info) addLine(info, rel.stops, rel.id, rel.points);
}

// 선로 모양으로 만든 일반열차 (운행 계통이 빠진 장항선·충북선 … 모든 역에 선다, 양방향)
const trackRoutes = data.railTracks?.length ? railRoutesFromTracks(data.railTracks, [...stationById.values()].filter(inGame)) : [];
trackRoutes.forEach((t, k) => {
  const info = GENERAL_TRAIN;
  subwayRoutes.push({
    id: `train-${t.line}-${k}`,
    mode: 'train',
    name: `무궁화호 (${t.line})`,
    color: info.color,
    stopIds: t.stops,
    segmentMin: t.km.map((km) => Math.max(1, r1((km / info.kmh) * 60))),
    segmentKm: t.km,
    headwayMin: info.headwayMin,
    estimated: true,
    fareKmWon: info.fareKmWon,
    minFareWon: info.minFareWon,
  });
});
if (trackRoutes.length) console.log(`  선로로 만든 일반열차: ${trackRoutes.length}개 (${[...new Set(trackRoutes.map((t) => t.line))].join(', ')})`);

const exitStops = [];
const exitSeen = new Set();
for (const e of data.subwayExits) {
  if (!e.exitNo || !inGame(e)) continue;
  let st = e.station ? findStation(e.station, e) : null;
  if (!st || distM(st, e) > SAME_STATION_M) {
    // 이름이 안 맞으면 350m 안의 가장 가까운 역
    st = null;
    let bd = 350;
    for (const s of stationById.values()) {
      const d = distM(s, e);
      if (d < bd) [st, bd] = [s, d];
    }
    if (!st) continue;
  }
  const { name } = st;
  const id = `${st.id}-x${e.exitNo}`;
  if (exitSeen.has(id)) continue;
  exitSeen.add(id);
  exitStops.push({
    id,
    kind: 'subway_entrance',
    name: `${name}역 ${e.exitNo}번 출구`,
    position: { lat: r6(e.lat), lng: r6(e.lng) },
    parentId: st.id,
    exitNo: e.exitNo,
  });
}

const stationStops = [];
const dropped = [];
for (const s of stationById.values()) {
  if (!inGame(s)) continue;
  const { id, name } = s;
  const lineNames = [...new Set(subwayRoutes.filter((r) => r.stopIds.includes(id)).map((r) => r.name))];
  // 노선도 출구도 없는 역(건설 중인 노선 등)은 뺀다
  // 기차처럼 통째로 받는 지역(layer)은 탈 노선이 있는 역만 (지하철역에 출구만 붙은 빨간 역이 지하철역을 덮지 않게)
  if (!lineNames.length && (region.layer || !exitStops.some((x) => x.parentId === id))) {
    dropped.push(name);
    continue;
  }
  stationStops.push({
    id,
    kind: 'subway_station',
    name,
    lines: lineNames,
    position: { lat: r6(s.lat), lng: r6(s.lng) },
    // 기차역은 건물이 커서 역 좌표(승강장 가운데쯤)까지 걸어갈 수 없다: 이 거리 안이면 역 쪽을 보지 않아도 탈 수 있다
    ...(region.subway?.boardRadiusM ? { boardRadiusM: region.subway.boardRadiusM } : {}),
  });
}

const keptStations = new Set(stationStops.map((st) => st.id));
const out = {
  generatedAt: new Date().toISOString(),
  regionId: region.id,
  regionName: region.name,
  region: region.bbox,
  area: data.area ?? (region.area?.polygon ? region.area : null),
  fares: region.fares,
  sources: { ...data.sources, times: '소요 시간은 거리 기반 추정값' },
  stops: [...stationStops, ...exitStops.filter((x) => keptStations.has(x.parentId)), ...stops.values()],
  routes: [...subwayRoutes, ...routes],
};
writeFileSync(paths.game, JSON.stringify(out));
console.log(`✓ ${paths.game} (${Math.round(JSON.stringify(out).length / 1024)}KB)`);
console.log(`  버스: 정류장 ${stops.size}, 노선 구간 ${routes.length} (제외: ${Object.entries(skipped).map(([k, v]) => `${k} ${v}`).join(', ') || '없음'})`);
console.log(`  지하철: 역 ${stationStops.length}, 출구 ${exitStops.length}, 노선 구간 ${subwayRoutes.length} (${[...new Set(subwayRoutes.map((r) => r.name))].join(', ')})`);
const few = (list) => (list.length > 40 ? `${list.slice(0, 40).join(', ')} 외 ${list.length - 40}곳` : list.join(', '));
if (dropped.length) console.log(`  뺀 역 (노선·출구 없음): ${few(dropped)}`);
const noExit = stationStops.filter((s) => !exitStops.some((e) => e.parentId === s.id)).map((s) => s.name);
if (noExit.length) console.log(`  ⚠ 출구 없는 역: ${few(noExit)}`);
