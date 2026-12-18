// 한 판의 문제와 그 주변 게임 데이터 (전국 어디서 어디로든)
//   1. DB가 문제 번호로 출발 구간·도착 구간을 고른다 (game_pick_problem, 같은 땅덩이 안 어디든)
//   2. 출발지 주변과 도착지 주변의 정류장·노선을 받는다 (game_area_data)
//   3. 기차처럼 어디서든 탈 수 있어야 하는 것(LAYERS)은 통째로 받는다
//   4. 게임 중 받아 둔 곳 밖으로 나가면(기차를 타고 다른 도시에 내리는 등) 그 주변을 더 받아 붙인다 (fetchAround)
// 브라우저와 서버(첫 화면) 둘 다 쓴다.
import type { SupabaseClient } from '@supabase/supabase-js';
import { distanceMeters, type LatLng } from '../geo';
import { problemFromSegments, type Segment } from '../problem';
import type { DataRoute, DataStop, Problem } from '../sampleData';
import type { RegionData } from './region';

/** 받은 조각들(parts)과 받은 범위(covered)가 있으면 게임 중에 주변을 더 받을 수 있다 */
export type Round = { problem: Problem; data: RegionData; parts?: Area[]; covered?: Box[] };

/** 한 곳의 둘레로 받는 범위 (도): 위도 0.05 ≈ 5.5km. 그 동네를 걸어 다니고 버스를 갈아탈 만큼 */
const AROUND_LAT = 0.05;
const AROUND_LNG = 0.063;
/** 출발지와 도착지가 이보다 가까우면 둘을 한 범위로 받는다 */
const ONE_BOX_M = 12_000;
/** 받은 범위의 가장자리에서 이만큼(도) 안쪽까지 오면 더 받는다 */
const EDGE = 0.02;
/** 통째로 받는 지역: 어디서 타도 끝까지 갈 수 있어야 하는 장거리 노선 */
export const LAYERS = ['rail'];

type Pick = { start: Segment; destination: Segment };
type AreaRegion = { id: string; name: string; fares: string; sources: Record<string, string>; generatedAt: string };
export type Area = { stops: DataStop[]; routes: DataRoute[]; regions: AreaRegion[] };
export type Box = { min_lat: number; max_lat: number; min_lng: number; max_lng: number };

/** DB에 전국 문제용 함수·데이터가 아직 없다는 오류인지 (그러면 예전 방식으로 대신한다) */
export function isMissingInDb(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return ['PGRST202', 'PGRST205', '42P01', '42883'].includes(error.code ?? '') || /does not exist|Could not find/i.test(error.message ?? '');
}

export function boxAround(points: LatLng[], padLat = AROUND_LAT, padLng = AROUND_LNG): Box {
  return {
    min_lat: Math.min(...points.map((p) => p.lat)) - padLat,
    max_lat: Math.max(...points.map((p) => p.lat)) + padLat,
    min_lng: Math.min(...points.map((p) => p.lng)) - padLng,
    max_lng: Math.max(...points.map((p) => p.lng)) + padLng,
  };
}

/** 받은 범위 안쪽(가장자리 EDGE 빼고)에 있는지 */
export function isCovered(p: LatLng, covered: Box[]): boolean {
  return covered.some((b) => p.lat > b.min_lat + EDGE && p.lat < b.max_lat - EDGE && p.lng > b.min_lng + EDGE && p.lng < b.max_lng - EDGE);
}

async function fetchArea(db: SupabaseClient, box: Box): Promise<Area> {
  const { data, error } = await db.rpc('game_area_data', box);
  if (error || !data) throw new Error('게임 데이터를 불러오지 못했어요. 잠시 뒤 다시 시도해 주세요.');
  return data as Area;
}

/** 통째로 받는 지역들. 아직 DB에 없으면 건너뛴다 (한 번 받으면 이 창에서는 다시 받지 않는다) */
let layerCache: Promise<Area[]> | null = null;
function fetchLayers(db: SupabaseClient): Promise<Area[]> {
  layerCache ??= Promise.all(
    LAYERS.map(async (rid): Promise<Area | null> => {
      const { data, error } = await db.rpc('game_region_data', { rid });
      if (error || !data) return null;
      const d = data as RegionData;
      return { stops: d.stops, routes: d.routes, regions: [{ id: d.regionId, name: d.regionName, fares: d.fares, sources: d.sources, generatedAt: d.generatedAt }] };
    }),
  ).then((list) => list.filter((a): a is Area => a !== null));
  layerCache.catch(() => (layerCache = null));
  return layerCache;
}

/**
 * DB에서 문제 번호의 판을 만든다. DB가 아직 준비되지 않았으면(함수·구간 없음) null
 */
export async function fetchRound(db: SupabaseClient, seed: number): Promise<Round | null> {
  const { data: pick, error } = await db.rpc('game_pick_problem', { p_seed: seed });
  if (isMissingInDb(error)) return null;
  if (error) throw new Error('문제를 고르지 못했어요. 잠시 뒤 다시 시도해 주세요.');
  if (!pick) return null;
  const { start, destination } = pick as Pick;
  // 가까우면 둘을 한 범위로, 멀면 출발지 둘레와 도착지 둘레를 따로
  const covered =
    distanceMeters(start.a, destination.a) < ONE_BOX_M
      ? [boxAround([start.a, start.b, destination.a, destination.b])]
      : [boxAround([start.a, start.b]), boxAround([destination.a, destination.b])];
  const [layers, ...areas] = await Promise.all([fetchLayers(db), ...covered.map((b) => fetchArea(db, b))]);
  const parts = [...layers, ...areas];
  const data = regionFrom(parts, covered);
  return { problem: problemFromSegments(data, seed, start, destination), data, parts, covered };
}

/** 게임 중 p 둘레를 더 받는다 */
export async function fetchAround(db: SupabaseClient, p: LatLng): Promise<{ area: Area; box: Box }> {
  const box = boxAround([p]);
  return { area: await fetchArea(db, box), box };
}

/** 받은 조각들을 한 데이터로: 같은 정류장은 한 번, 같은 노선의 조각은 겹치는 곳에서 이어 붙인다 */
export function regionFrom(parts: Area[], covered: Box[]): RegionData {
  const regions = uniqueById(parts.flatMap((a) => a.regions ?? []));
  const local = regions.filter((r) => !LAYERS.includes(r.id));
  const byRoute = new Map<string, DataRoute[]>();
  for (const r of parts.flatMap((a) => a.routes)) {
    if (!byRoute.has(r.id)) byRoute.set(r.id, []);
    byRoute.get(r.id)!.push(r);
  }
  return {
    stops: uniqueById(parts.flatMap((a) => a.stops)),
    routes: [...byRoute.values()].flatMap(joinPieces),
    sources: mergeSources(regions.map((r) => r.sources)),
    generatedAt: regions.map((r) => r.generatedAt).sort().at(-1) ?? '',
    regionId: regions.map((r) => r.id).join('+') || 'area',
    regionName: local.length === 1 ? local[0].name : '전국',
    region: {
      minLat: Math.min(...covered.map((b) => b.min_lat)),
      maxLat: Math.max(...covered.map((b) => b.max_lat)),
      minLng: Math.min(...covered.map((b) => b.min_lng)),
      maxLng: Math.max(...covered.map((b) => b.max_lng)),
    },
    area: null,
    // 요금 체계는 아직 수도권 것 하나
    fares: local[0]?.fares ?? regions[0]?.fares ?? 'capital',
  };
}

/**
 * 한 노선의 조각들 → 이어 붙인 노선. 조각마다 offset(전체 노선에서 몇 번째 정류장부터인지)이 있다.
 * 정류장이 하나라도 겹치면 잇고, 떨어져 있으면 따로 둔다(id 뒤에 @offset). offset이 없으면 통째로 받은 노선
 */
export function joinPieces(pieces: DataRoute[]): DataRoute[] {
  const whole = pieces.find((r) => r.offset === undefined);
  if (whole) return [whole];
  const sorted = [...pieces].sort((a, b) => a.offset! - b.offset!);
  const out: DataRoute[] = [];
  for (const p of sorted) {
    const last = out.at(-1);
    const lastEnd = last ? last.offset! + last.stopIds.length - 1 : -1;
    if (!last || p.offset! > lastEnd) {
      out.push(p);
      continue;
    }
    const pEnd = p.offset! + p.stopIds.length - 1;
    if (pEnd <= lastEnd) continue; // 이미 들어 있는 조각
    const k = lastEnd - p.offset!; // p 안에서 last의 끝 정류장 위치
    out[out.length - 1] = {
      ...last,
      stopIds: [...last.stopIds, ...p.stopIds.slice(k + 1)],
      segmentMin: [...last.segmentMin, ...p.segmentMin.slice(k)],
      segmentKm: [...last.segmentKm, ...p.segmentKm.slice(k)],
    };
  }
  return out.length === 1 ? out : out.map((r) => ({ ...r, id: `${r.id}@${r.offset}` }));
}

function uniqueById<T extends { id: string }>(list: T[]): T[] {
  const seen = new Set<string>();
  return list.filter((x) => !seen.has(x.id) && (seen.add(x.id), true));
}

/** 출처를 종류별로 모은다: { bus: 'A', subway: 'B' } + { bus: 'C' } → { bus: 'A, C', subway: 'B' } */
export function mergeSources(list: (Record<string, string> | undefined)[]): Record<string, string> {
  const out: Record<string, string[]> = {};
  for (const src of list) for (const [k, v] of Object.entries(src ?? {})) if (v && !(out[k] ??= []).includes(v)) out[k].push(v);
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.join(', ')]));
}
