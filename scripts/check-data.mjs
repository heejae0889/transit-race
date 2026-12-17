#!/usr/bin/env node
// 수집한 데이터 검사: node scripts/check-data.mjs [파일]  (기본 data/seoul/gangnam.json)
//
// 검사 항목
//   1. 좌표가 지역 범위 안인지, 0/빈 값은 없는지
//   2. 역마다 출구 번호 중복·빠진 번호 (1..최댓값 사이 구멍)
//   3. 출구가 자기 역에서 너무 먼지 (350m 초과)
//   4. 같은 정류장인데 여러 곳에 있는 경우 (같은 arsId 좌표 차이)
//   5. 노선 정류장 순서 이상: seq 중복·건너뜀, 이웃 정류장 간격이 너무 짧거나(<40m) 너무 긴(>2.5km) 구간
//   6. 노선의 배차간격이 없거나 이상한 값
//   7. 게임 코드(src/game/data/osmSubway.ts) 출구와 새 데이터 출구의 위치 차이 (>15m)
//
// 끝에 요약을 출력하고, 자세한 목록은 data/seoul/check-report.json 에 저장한다.
// 문제가 있어도 종료 코드는 0 — 무엇을 고칠지는 사람이 판단한다.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const file = process.argv[2] ?? join('data', 'seoul', 'gangnam.json');
if (!existsSync(file)) {
  console.error(`✗ ${file} 이 없어요. 먼저 node scripts/collect-seoul.mjs 를 실행해 주세요.`);
  process.exit(1);
}
const data = JSON.parse(readFileSync(file, 'utf8'));
const { region } = data;

const R = 6371000;
const rad = (d) => (d * Math.PI) / 180;
function distM(a, b) {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const PAD = 0.01;
const badCoord = (p) =>
  !Number.isFinite(p.lat) ||
  !Number.isFinite(p.lng) ||
  p.lat < region.minLat - PAD ||
  p.lat > region.maxLat + PAD ||
  p.lng < region.minLng - PAD ||
  p.lng > region.maxLng + PAD;

const issues = {};
const add = (kind, item) => (issues[kind] ??= []).push(item);

// 1. 좌표
for (const s of data.busStops) if (badCoord(s)) add('좌표 이상 (버스정류장)', s);
for (const s of data.subwayStations) if (badCoord(s)) add('좌표 이상 (역)', s);
for (const e of data.subwayExits) if (badCoord(e)) add('좌표 이상 (출구)', e);

// 2·3. 출구 번호와 거리
const subwayStations = data.subwayStations; // 수인분당선·신분당선 역은 subway 태그가 없을 수 있어 전부 본다
const stationByName = new Map();
for (const s of subwayStations) {
  const key = s.name.replace(/역$/, '');
  if (!stationByName.has(key)) stationByName.set(key, []);
  stationByName.get(key).push(s);
}
const exitsByStation = new Map();
for (const e of data.subwayExits) {
  if (!e.station) {
    add('역을 모르는 출구', e);
    continue;
  }
  const key = e.station.replace(/역$/, '');
  if (!exitsByStation.has(key)) exitsByStation.set(key, []);
  exitsByStation.get(key).push(e);
}
const exitSummary = [];
for (const [name, exits] of exitsByStation) {
  const nums = exits.map((e) => e.exitNo).filter(Boolean);
  const seen = new Map();
  for (const n of nums) seen.set(n, (seen.get(n) ?? 0) + 1);
  const dup = [...seen].filter(([, c]) => c > 1).map(([n]) => n);
  const ints = nums.map((n) => parseInt(n, 10)).filter(Number.isFinite);
  const max = ints.length ? Math.max(...ints) : 0;
  const missing = [];
  for (let i = 1; i <= max; i++) if (!ints.includes(i)) missing.push(String(i));
  const noNumber = exits.filter((e) => !e.exitNo).length;
  if (dup.length) add('출구 번호 중복', { station: name, numbers: dup });
  if (missing.length) add('출구 번호 빠짐', { station: name, missing });
  if (noNumber) add('번호 없는 출구', { station: name, count: noNumber });

  const st = stationByName.get(name);
  if (!st) add('출구는 있는데 역이 없음', { station: name });
  else {
    for (const e of exits) {
      const d = Math.min(...st.map((s) => distM(s, e)));
      if (d > 350) add('역에서 너무 먼 출구 (>350m)', { station: name, exitNo: e.exitNo, distM: Math.round(d) });
    }
  }
  exitSummary.push(`${name} ${exits.length}개${missing.length ? ` (빠짐 ${missing.join(',')})` : ''}${dup.length ? ` (중복 ${dup.join(',')})` : ''}`);
}
for (const [name] of stationByName) if (!exitsByStation.has(name)) add('출구 정보가 없는 역', { station: name });

// 미정차(가상) 정류장: 버스가 서지 않는 경로 표시용 지점 — 게임에서 뺀다
const isVirtual = (s) => !s.arsId || s.arsId === '0' || /미정차|가상/.test(s.name ?? '');
const virtualCount = data.busStops.filter(isVirtual).length;
// 서울 노선유형: 1 공항, 2 마을, 3 간선, 4 지선, 5 순환, 6 광역, 7 인천, 8 경기, 9 폐지, 0 공용
const CITY_TYPES = new Set([2, 3, 4, 5]);
const isReservation = (r) => /예약/.test(r.name ?? '');
const inRegion = (p) => p.lat >= region.minLat && p.lat <= region.maxLat && p.lng >= region.minLng && p.lng <= region.maxLng;

// 4. 같은 정류장 번호, 다른 위치
const byArs = new Map();
for (const s of data.busStops) {
  if (isVirtual(s)) continue;
  if (!byArs.has(s.arsId)) byArs.set(s.arsId, []);
  byArs.get(s.arsId).push(s);
}
for (const [arsId, list] of byArs) {
  if (list.length < 2) continue;
  const d = distM(list[0], list[1]);
  if (d > 30) add('같은 정류장 번호가 떨어진 곳에 (>30m)', { arsId, names: list.map((s) => s.name), distM: Math.round(d) });
}

// 5·6. 노선
let totalSegments = 0;
for (const r of data.busRoutes) {
  if (!r.stops.length) {
    add('정류장 순서가 비어 있는 노선', { route: r.name, id: r.id });
    continue;
  }
  if (isReservation(r)) {
    add('참고: 예약 노선 (게임에서 제외)', { route: r.name });
    continue;
  }
  if (!(r.headwayMin > 0 && r.headwayMin <= 120)) add('배차간격 없음·이상', { route: r.name, type: r.routeType, headwayMin: r.headwayMin });
  const seqs = r.stops.map((s) => s.seq);
  for (let i = 1; i < seqs.length; i++) {
    if (seqs[i] === seqs[i - 1]) add('정류장 순번 중복', { route: r.name, seq: seqs[i] });
    else if (seqs[i] !== seqs[i - 1] + 1) add('정류장 순번 건너뜀', { route: r.name, from: seqs[i - 1], to: seqs[i] });
  }
  for (let i = 1; i < r.stops.length; i++) {
    const a = r.stops[i - 1];
    const b = r.stops[i];
    const d = distM(a, b);
    totalSegments++;
    if (isVirtual(a) || isVirtual(b)) continue;
    if (d < 40 && a.stationId !== b.stationId) add('정류장 사이가 너무 짧음 (<40m)', { route: r.name, from: a.name, to: b.name, distM: Math.round(d) });
    // 시내버스(마을·간선·지선·순환)가 강남 안에서 1.5km 넘게 안 서는 건 이상하다. 광역·경기·공항 버스는 원래 멀다
    if (d > 1500 && CITY_TYPES.has(r.routeType) && (inRegion(a) || inRegion(b)))
      add('시내버스 정류장 사이가 너무 김 (강남 안, >1.5km)', { route: r.name, from: a.name, to: b.name, distM: Math.round(d) });
  }
}

// 7. 지금 게임에 들어 있는 OSM 출구와 비교
const gameFile = join(dirname(new URL(import.meta.url).pathname), '..', 'src', 'game', 'data', 'osmSubway.ts');
let compared = 0;
if (existsSync(gameFile)) {
  const src = readFileSync(gameFile, 'utf8');
  const re = /\['([^']+)',\s*'([0-9-]+)',\s*([0-9.]+),\s*([0-9.]+)\]/g;
  for (const m of src.matchAll(re)) {
    const station = m[1];
    const no = m[2];
    const fresh = (exitsByStation.get(station) ?? []).find((e) => e.exitNo === no);
    if (!fresh) continue;
    compared++;
    const d = distM({ lat: +m[3], lng: +m[4] }, fresh);
    if (d > 15) add('게임 속 출구와 새 데이터 위치 차이 (>15m)', { station, exitNo: no, distM: Math.round(d) });
  }
}

// ---------- 요약 ----------
const avgHeadway = data.busRoutes.filter((r) => r.headwayMin > 0).reduce((s, r, _, a) => s + r.headwayMin / a.length, 0);
console.log(`검사: ${file}  (만든 시각 ${data.generatedAt})`);
console.log(`  버스정류장 ${data.busStops.length} (미정차 ${virtualCount}) · 버스노선 ${data.busRoutes.length} (구간 ${totalSegments}, 평균 배차 ${avgHeadway.toFixed(1)}분)`);
console.log(`  지하철역 ${subwayStations.length} · 출구 ${data.subwayExits.length}`);
console.log(`  역별 출구: ${exitSummary.join(' / ') || '없음'}`);
if (compared) console.log(`  게임 속 출구 ${compared}개와 비교함`);
console.log('');
const kinds = Object.keys(issues);
if (!kinds.length) console.log('✓ 문제 없음');
else {
  console.log('발견한 문제 (종류별 개수, 예시 2개):');
  for (const k of kinds) {
    const list = issues[k];
    const ex = list
      .slice(0, 2)
      .map((x) => JSON.stringify(x, (key, v) => (['lat', 'lng'].includes(key) ? undefined : v)))
      .join(' ');
    console.log(`  ${k.startsWith('참고') ? '·' : '-'} ${k}: ${list.length}  ${ex}`);
  }
}
const reportFile = join(dirname(file), 'check-report.json');
writeFileSync(reportFile, JSON.stringify({ checkedAt: new Date().toISOString(), file, issues }, null, 1));
console.log(`\n자세한 목록: ${reportFile}`);
