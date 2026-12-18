// 한 판의 문제와 그 주변 게임 데이터 (전국 어디서나)
//   1. DB가 문제 번호로 출발 구간·도착 구간을 고른다 (game_pick_problem)
//   2. 두 곳을 덮는 사각 범위의 정류장·노선만 받는다 (game_area_data)
// 브라우저와 서버(첫 화면) 둘 다 쓴다.
import type { SupabaseClient } from '@supabase/supabase-js';
import { problemFromSegments, type Segment } from '../problem';
import type { DataRoute, DataStop, Problem } from '../sampleData';
import type { RegionData } from './region';

export type Round = { problem: Problem; data: RegionData };

/** 출발·도착 둘레로 더 받는 범위 (도): 위도 0.03 ≈ 3.3km. 주변을 걸어 다니고 버스를 갈아탈 만큼 */
const PAD_LAT = 0.03;
const PAD_LNG = 0.038;

type Pick = { start: Segment; destination: Segment };
type AreaRegion = { id: string; name: string; fares: string; sources: Record<string, string>; generatedAt: string };
type Area = { stops: DataStop[]; routes: DataRoute[]; regions: AreaRegion[] };

/** DB에 전국 문제용 함수·데이터가 아직 없다는 오류인지 (그러면 예전 방식으로 대신한다) */
export function isMissingInDb(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return ['PGRST202', 'PGRST205', '42P01', '42883'].includes(error.code ?? '') || /does not exist|Could not find/i.test(error.message ?? '');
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
  const pts = [start.a, start.b, destination.a, destination.b];
  const box = {
    min_lat: Math.min(...pts.map((p) => p.lat)) - PAD_LAT,
    max_lat: Math.max(...pts.map((p) => p.lat)) + PAD_LAT,
    min_lng: Math.min(...pts.map((p) => p.lng)) - PAD_LNG,
    max_lng: Math.max(...pts.map((p) => p.lng)) + PAD_LNG,
  };
  const { data: area, error: e2 } = await db.rpc('game_area_data', box);
  if (e2 || !area) throw new Error('게임 데이터를 불러오지 못했어요. 잠시 뒤 다시 시도해 주세요.');
  const a = area as Area;
  const regions = a.regions ?? [];
  const data: RegionData = {
    // 지역이 겹치는 곳(서울 버스 + 수도권 지하철, 경기 버스의 서울 구간 등)은 같은 id가 두 번 올 수 있다
    stops: uniqueById(a.stops),
    routes: uniqueById(a.routes),
    sources: mergeSources(regions.map((r) => r.sources)),
    generatedAt: regions.map((r) => r.generatedAt).sort().at(-1) ?? '',
    regionId: regions.map((r) => r.id).join('+') || 'area',
    regionName: regions.length === 1 ? regions[0].name : '전국',
    region: { minLat: box.min_lat, maxLat: box.max_lat, minLng: box.min_lng, maxLng: box.max_lng },
    area: null,
    // 요금 체계는 출발지가 속한 지역 것 (지금은 수도권만 있다)
    fares: regions[0]?.fares ?? 'capital',
  };
  return { problem: problemFromSegments(data, seed, start, destination), data };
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
