#!/usr/bin/env node
// 수집 데이터(data/seoul/gangnam.json) → 게임 데이터(src/game/data/gangnam.generated.json)
// 실행: npm run data:build
//
// 버스
//   - 미정차(가상) 정류장, 예약·공항·심야(N)·출퇴근 전용 노선은 뺀다
//   - 노선은 기점→회차→기점 한 줄이므로 한 방향(oneWay)으로만 탄다
//   - 게임 지역(+여유) 밖으로 나가면 노선을 끊고, 다시 들어오면 새 구간으로 만든다
//   - 소요 시간은 API에 없어서 "정류장 사이 거리 × 1.25(도로 우회) ÷ 평균 속도 + 정차 시간"으로 추정한다
// 지하철
//   - 수집 데이터에 subwayLines(OSM 노선 관계)가 있으면 그 순서를 쓴다
//   - 없으면 2호선(서초~삼성)만 알려진 순서로 만든다
//   - 같은 이름의 역(예: 강남 2호선·신분당선)은 하나로 합치고, 출구는 이름으로 붙인다
//   - 소요 시간은 역 사이 거리 ÷ 표정속도로 추정한다

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const SRC = process.argv[2] ?? join('data', 'seoul', 'gangnam.json');
const OUT = join('src', 'game', 'data', 'gangnam.generated.json');
const PAD = 0.006; // 게임 지역 밖 여유 (약 600m)

const data = JSON.parse(readFileSync(SRC, 'utf8'));
const R = data.region;
const box = { minLat: R.minLat - PAD, maxLat: R.maxLat + PAD, minLng: R.minLng - PAD, maxLng: R.maxLng + PAD };
const inBox = (p) => p.lat >= box.minLat && p.lat <= box.maxLat && p.lng >= box.minLng && p.lng <= box.maxLng;

const rad = (d) => (d * Math.PI) / 180;
function distM(a, b) {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}
const r1 = (x) => Math.round(x * 10) / 10;
const r6 = (x) => Math.round(x * 1e6) / 1e6;

// ---------- 버스 ----------
const isVirtual = (s) => !s.arsId || s.arsId === '0' || /미정차|가상/.test(s.name ?? '');
const EXCLUDE_NAME = /예약|출근|퇴근|반딧불/;
// 서울 노선유형: 1 공항, 2 마을, 3 간선, 4 지선, 5 순환, 6 광역, 7 인천, 8 경기, 15 심야
function busMode(r) {
  if (r.routeType === 2) return 'village_bus';
  if (r.routeType === 6) return 'wide_bus';
  if (r.routeType === 7 || r.routeType === 8) {
    if (/^M/.test(r.name)) return 'wide_bus'; // 광역급행(M버스)
    if (/^(G\d|\d{4})/.test(r.name)) return 'express_bus'; // 경기 직행좌석 (네 자리 번호)
    return 'city_bus';
  }
  return 'city_bus';
}
const SPEED_KMH = { city_bus: 16, village_bus: 14, express_bus: 20, wide_bus: 22 };
const DWELL_MIN = 0.4;
const COLORS = { 2: '#5bb025', 3: '#3d5bab', 4: '#5bb025', 5: '#f2b70a', 6: '#e60012', 7: '#5bb025', 8: '#33a23d' };
const DEFAULT_HEADWAY = { city_bus: 10, village_bus: 12, express_bus: 20, wide_bus: 20 };

const stops = new Map(); // id → stop
const routes = [];
const skipped = { type: 0, name: 0 };

for (const r of data.busRoutes) {
  if ([1, 15].includes(r.routeType)) {
    skipped.type++;
    continue;
  }
  if (EXCLUDE_NAME.test(r.name)) {
    skipped.name++;
    continue;
  }
  const mode = busMode(r);
  // 노선 위 누적 거리 (가상 정류장 포함)
  const cum = [0];
  for (let i = 1; i < r.stops.length; i++) cum.push(cum[i - 1] + distM(r.stops[i - 1], r.stops[i]));

  let run = [];
  let part = 0;
  const flush = () => {
    if (run.length >= 2) {
      const segKm = [];
      const segMin = [];
      for (let k = 1; k < run.length; k++) {
        const km = ((cum[run[k]] - cum[run[k - 1]]) * 1.25) / 1000;
        segKm.push(r1(km));
        segMin.push(r1((km / SPEED_KMH[mode]) * 60 + DWELL_MIN));
      }
      const ss = run.map((i) => r.stops[i]);
      routes.push({
        id: `bus-${r.id}-${part++}`,
        mode,
        name: r.name,
        color: COLORS[r.routeType] ?? '#3d5bab',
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
  r.stops.forEach((s, i) => {
    if (isVirtual(s)) return;
    if (!inBox(s)) return flush();
    const id = `b-${s.stationId}`;
    if (!stops.has(id)) stops.set(id, { id, kind: 'bus_stop', name: s.name, arsId: s.arsId, position: { lat: r6(s.lat), lng: r6(s.lng) } });
    // 같은 정류장이 연달아 나오면(회차 등) 한 번만
    if (run.length && r.stops[run[run.length - 1]].stationId === s.stationId) return;
    run.push(i);
  });
  flush();
}

// ---------- 지하철 ----------
const norm = (n) =>
  (n ?? '')
    .replace(/\(.*?\)/g, '')
    .replace(/\s*\d+호선.*$/, '')
    .replace(/(신분당선|수인분당선|분당선|9호선)$/, '')
    .replace(/역$/, '')
    .trim();

const stationByName = new Map();
for (const s of data.subwayStations) {
  const name = norm(s.name);
  if (!name) continue;
  const prev = stationByName.get(name);
  // 지하철 태그가 있는 점을 대표 위치로 쓴다
  if (!prev || (prev.kind !== 'subway' && s.kind === 'subway')) stationByName.set(name, { name, lat: s.lat, lng: s.lng, kind: s.kind });
}
const stationId = (name) => `s-${name}`;

const LINE_STYLE = {
  '1': '#0052a4', '2': '#00a84d', '3': '#ef7c1c', '4': '#00a5de', '5': '#996cac', '6': '#cd7c2f', '7': '#747f00',
  '8': '#e6186c', '9': '#bdb092', 신분당: '#d4003b', 수인분당: '#f5a200',
};
// 노선별 배차(분) — 시간표 연결 전 추정값. 급행은 일반보다 드물다
const LINE_HEADWAY = { '2': 3, '3': 5, '7': 5, '9': 7, 신분당: 5, 수인분당: 7, '9 급행': 8, '수인분당 급행': 30 };
const SUBWAY_KMH = 33; // 표정속도 (정차 포함 평균)

function lineKey(rel) {
  const txt = `${rel.ref ?? ''} ${rel.name ?? ''}`;
  const express = /급행/.test(rel.name ?? '') ? ' 급행' : '';
  if (/신분당/.test(txt)) return '신분당' + express;
  if (/수인|분당/.test(txt)) return '수인분당' + express;
  const m = txt.match(/(\d)\s*호선/) ?? String(rel.ref ?? '').match(/^(\d)$/);
  return m ? m[1] + express : null;
}
const lineName = (key) => {
  const [base, express] = key.split(' ');
  return (/^\d$/.test(base) ? `${base}호선` : `${base}선`) + (express ? ' 급행' : '');
};

const subwayRoutes = [];
const usedStations = new Set();
const runSeen = new Set(); // 지역 안 구간이 같은 노선(종점만 다른 운행 계통)은 하나만
function addLine(key, names, { oneWay, idSuffix }) {
  const ids = [];
  for (const n of names) {
    const name = norm(n);
    const st = stationByName.get(name);
    if (!st || !inBox(st)) {
      // 지역 밖으로 나가면 끊는다 (지역 안 구간만 쓴다)
      if (ids.length >= 2) pushRun();
      ids.length = 0;
      continue;
    }
    if (ids[ids.length - 1] === stationId(name)) continue;
    ids.push(stationId(name));
  }
  if (ids.length >= 2) pushRun();
  function pushRun() {
    const list = [...ids];
    const sig = key + ':' + list.join('>');
    if (runSeen.has(sig)) return;
    runSeen.add(sig);
    const segKm = [];
    const segMin = [];
    for (let k = 1; k < list.length; k++) {
      const a = stationByName.get(list[k - 1].slice(2));
      const b = stationByName.get(list[k].slice(2));
      const km = (distM(a, b) * 1.1) / 1000;
      segKm.push(r1(km));
      segMin.push(Math.max(1, r1((km / SUBWAY_KMH) * 60)));
    }
    list.forEach((id) => usedStations.add(id));
    subwayRoutes.push({
      id: `subway-${key}-${idSuffix}-${subwayRoutes.length}`,
      mode: 'subway',
      name: lineName(key),
      color: LINE_STYLE[key.split(' ')[0]] ?? '#888',
      stopIds: list,
      segmentMin: segMin,
      segmentKm: segKm,
      headwayMin: LINE_HEADWAY[key] ?? 6,
      oneWay,
      estimated: true,
    });
  }
}

let subwaySource;
// 노선 순서: 수집 데이터에 있으면 그것, 없으면 따로 받아 둔 data/seoul/subway-lines.json
const LINES_FILE = join('data', 'seoul', 'subway-lines.json');
let subwayLines = Array.isArray(data.subwayLines) && data.subwayLines.length ? data.subwayLines : null;
if (!subwayLines && existsSync(LINES_FILE)) subwayLines = JSON.parse(readFileSync(LINES_FILE, 'utf8')).lines;
if (subwayLines?.length) {
  subwaySource = 'OSM 노선 관계';
  for (const rel of subwayLines) {
    const key = lineKey(rel);
    if (key) addLine(key, rel.stops, { oneWay: true, idSuffix: rel.id });
  }
} else {
  subwaySource = '2호선만 (노선 순서 데이터 없음)';
  addLine('2', ['서초', '교대', '강남', '역삼', '선릉', '삼성'], { oneWay: false, idSuffix: 'fallback' });
}

const stationStops = [];
for (const [name, s] of stationByName) {
  if (!inBox(s)) continue;
  stationStops.push({
    id: stationId(name),
    kind: 'subway_station',
    name,
    lines: subwayRoutes.filter((r) => r.stopIds.includes(stationId(name))).map((r) => r.name).filter((v, i, a) => a.indexOf(v) === i),
    position: { lat: r6(s.lat), lng: r6(s.lng) },
  });
}
const exitStops = [];
const exitSeen = new Set();
for (const e of data.subwayExits) {
  let name = norm(e.station);
  if (!stationByName.has(name)) {
    // 이름이 안 맞으면 350m 안의 가장 가까운 역
    let best = null;
    let bd = 350;
    for (const [n, s] of stationByName) {
      const d = distM(s, e);
      if (d < bd) [best, bd] = [n, d];
    }
    if (!best) continue;
    name = best;
  }
  if (!inBox(e) || !e.exitNo) continue;
  const id = `${stationId(name)}-x${e.exitNo}`;
  if (exitSeen.has(id)) continue;
  exitSeen.add(id);
  exitStops.push({
    id,
    kind: 'subway_entrance',
    name: `${name}역 ${e.exitNo}번 출구`,
    position: { lat: r6(e.lat), lng: r6(e.lng) },
    parentId: stationId(name),
    exitNo: e.exitNo,
  });
}

const out = {
  generatedAt: new Date().toISOString(),
  region: R,
  sources: { ...data.sources, subwayOrder: subwaySource, times: '소요 시간은 거리 기반 추정값' },
  stops: [...stationStops, ...exitStops, ...stops.values()],
  routes: [...subwayRoutes, ...routes],
};
writeFileSync(OUT, JSON.stringify(out));
const kb = Math.round(JSON.stringify(out).length / 1024);
console.log(`✓ ${OUT} (${kb}KB)`);
console.log(`  버스: 정류장 ${stops.size}, 노선 구간 ${routes.length} (제외: 공항·심야 ${skipped.type}, 예약·출퇴근 ${skipped.name})`);
console.log(`  지하철: 역 ${stationStops.length}, 출구 ${exitStops.length}, 노선 ${subwayRoutes.length} — ${subwaySource}`);
// 노선도 출구도 없는 역(건설 중인 노선 등)은 뺀다
for (let i = out.stops.length - 1; i >= 0; i--) {
  const st = out.stops[i];
  if (st.kind === 'subway_station' && !st.lines.length && !exitStops.some((e) => e.parentId === st.id)) {
    out.stops.splice(i, 1);
    console.log(`  뺀 역 (노선·출구 없음): ${st.name}`);
  }
}
writeFileSync(OUT, JSON.stringify(out));
const noExit = stationStops.filter((s) => !exitStops.some((e) => e.parentId === s.id)).map((s) => s.name);
if (noExit.length) console.log(`  출구 없는 역: ${noExit.join(', ')}`);
