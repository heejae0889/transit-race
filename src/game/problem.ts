// 무작위 문제 만들기: 같은 seed면 언제나 같은 문제 (멀티플레이에서 두 사람에게 같은 문제를 주려고)
//
// 출발지·도착지는 "같은 버스 노선의 이웃한 두 정류장 사이"의 한 점으로 고른다.
// 이웃한 정류장은 대부분 같은 도로 위에 있어서, 건물 안이나 로드뷰가 없는 곳에 떨어질 일이 적다.
// (화면에서는 카카오 로드뷰로 한 번 더 확인하고, 사진이 없으면 다음 seed로 다시 뽑는다)

import { distanceMeters, inPolygon, type LatLng } from './geo';
import type { DataStop, Problem, TransitData } from './sampleData';

export const PROBLEM_RULES = {
  minDistanceM: 2000, // 출발-도착 직선거리 (서울 전역: 강남 때 1.5~5km보다 멀게)
  maxDistanceM: 8000,
  segmentMinM: 80, // 고를 도로 구간(정류장 사이) 길이
  segmentMaxM: 600,
  budget: 10_000,
  /** 제한 시간 = 기본 + km당, 30초 단위로 반올림해 최소~최대 */
  timeBaseSec: 150,
  timePerKmSec: 45,
  timeMinSec: 240,
  timeMaxSec: 600,
  /** 출발 시각 범위 (자정부터 분) */
  earliestStart: 7 * 60 + 30,
  latestStart: 20 * 60 + 30,
};

/** 작고 빠른 시드 난수 (mulberry32) */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const randomSeed = () => Math.floor(Math.random() * 1_000_000_000);

type Region = { minLat: number; maxLat: number; minLng: number; maxLng: number };
/** 실제 경계선 [경도, 위도] 목록. 있으면 출발지·도착지를 이 안에서만 고른다 */
type Area = { polygon: [number, number][] } | null | undefined;
type Segment = { a: LatLng; b: LatLng };

const segmentCache = new WeakMap<TransitData, Segment[]>();
/** 지역 안의 시내·마을버스 정류장 사이 구간 (도로 위라고 볼 수 있는 곳) */
function roadSegments(data: TransitData, region: Region, area: Area): Segment[] {
  let segs = segmentCache.get(data);
  if (segs) return segs;
  const stops = new Map(data.stops.map((s) => [s.id, s]));
  const inside = (p: LatLng) =>
    p.lat >= region.minLat && p.lat <= region.maxLat && p.lng >= region.minLng && p.lng <= region.maxLng && (!area || inPolygon(p, area.polygon));
  const seen = new Set<string>();
  segs = [];
  for (const r of data.routes) {
    if (r.mode !== 'city_bus' && r.mode !== 'village_bus') continue;
    for (let i = 1; i < r.stopIds.length; i++) {
      const key = r.stopIds[i - 1] + '>' + r.stopIds[i];
      if (seen.has(key)) continue;
      seen.add(key);
      const a = stops.get(r.stopIds[i - 1])?.position;
      const b = stops.get(r.stopIds[i])?.position;
      if (!a || !b || !inside(a) || !inside(b)) continue;
      const d = distanceMeters(a, b);
      if (d >= PROBLEM_RULES.segmentMinM && d <= PROBLEM_RULES.segmentMaxM) segs.push({ a, b });
    }
  }
  segmentCache.set(data, segs);
  return segs;
}

function pointOn(seg: Segment, rand: () => number): LatLng {
  const t = 0.3 + rand() * 0.4; // 정류장 바로 옆은 피한다
  return { lat: seg.a.lat + (seg.b.lat - seg.a.lat) * t, lng: seg.a.lng + (seg.b.lng - seg.a.lng) * t };
}

/** "OO 근처": 가까운 역(400m 안)이 있으면 역 이름, 아니면 가장 가까운 정류장 이름 */
export function placeName(data: TransitData, p: LatLng): string {
  let best: DataStop | null = null;
  let bd = Infinity;
  let station: DataStop | null = null;
  let sd = 400;
  for (const s of data.stops) {
    if (s.kind === 'subway_entrance') continue;
    const d = distanceMeters(p, s.position);
    if (s.kind === 'subway_station' && d < sd) [station, sd] = [s, d];
    if (s.kind === 'bus_stop' && d < bd) [best, bd] = [s, d];
  }
  if (station && (!best || sd < 150 || bd > 120)) return `${station.name}역 근처`;
  // 버스 정류장 이름은 "강남역.강남역사거리"처럼 점으로 이어진 경우가 있어 앞부분만
  return best ? `${best.name.split('.')[0]} 근처` : '도착지';
}

export function generateProblem(data: TransitData, region: Region, seed: number, area?: Area): Problem {
  const rand = rng(seed);
  const segs = roadSegments(data, region, area);
  if (segs.length < 2) throw new Error('문제를 만들 도로 구간이 부족해요');
  // 두 정류장이 경계 안이어도 그 사이 도로가 경계 밖을 지날 수 있어서, 뽑은 점도 한 번 더 확인한다
  const pickPoint = () => {
    for (let i = 0; i < 50; i++) {
      const p = pointOn(segs[Math.floor(rand() * segs.length)], rand);
      if (!area || inPolygon(p, area.polygon)) return p;
    }
    return pointOn(segs[0], rand);
  };

  const start = pickPoint();
  let destination = pickPoint();
  for (let i = 0; i < 500; i++) {
    const d = distanceMeters(start, destination);
    if (d >= PROBLEM_RULES.minDistanceM && d <= PROBLEM_RULES.maxDistanceM) break;
    destination = pickPoint();
  }
  const km = distanceMeters(start, destination) / 1000;
  const R = PROBLEM_RULES;
  const timeLimitSec = Math.min(R.timeMaxSec, Math.max(R.timeMinSec, Math.round((R.timeBaseSec + R.timePerKmSec * km) / 30) * 30));
  const startMinute = R.earliestStart + Math.floor((rand() * (R.latestStart - R.earliestStart)) / 5) * 5;
  const destinationName = placeName(data, destination);
  return {
    id: `random-${seed}`,
    title: `${placeName(data, start)} → ${destinationName}`,
    start,
    destination,
    destinationName,
    startMinute,
    budget: R.budget,
    timeLimitSec,
    seed,
  };
}
