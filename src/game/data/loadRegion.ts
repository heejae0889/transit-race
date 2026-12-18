// 브라우저에서 지역 게임 데이터 받기
//   1. DB(Supabase)에서 지역의 판(generated_at)만 먼저 묻는다 (작다)
//   2. 브라우저에 같은 판이 저장돼 있으면 그것을 쓰고, 아니면 통째로 받아 저장한다
//      (서울 전체는 몇 MB라서 판마다 한 번만 받는다)
//   3. DB 설정이 없거나 DB에 그 지역이 아직 없으면 앱에 들어 있는 강남 데이터로 대신한다
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { generateProblem } from '../problem';
import { REGION_ID, type RegionData } from './region';
import type { LatLng } from '../geo';
import { fetchAround, fetchRound, type Area, type Box, type Round } from './rounds';

const URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
const KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '';
const CACHE_NAME = 'transit-race-data';

let client: SupabaseClient | null = null;
const db = () =>
  (client ??= createClient(URL, KEY, {
    auth: { persistSession: false, autoRefreshToken: false, storageKey: 'transit-race-data' },
  }));

/** 앱에 들어 있는 강남 데이터 (필요할 때만 내려받는 조각) */
const bundled = async (): Promise<RegionData> => (await import('./gangnam')).GANGNAM_DATA;

const cacheUrl = (id: string, version: string) => `/__region-data/${encodeURIComponent(id)}?v=${encodeURIComponent(version)}`;

async function fromCache(id: string, version: string): Promise<RegionData | null> {
  try {
    const res = await (await caches.open(CACHE_NAME)).match(cacheUrl(id, version));
    return res ? ((await res.json()) as RegionData) : null;
  } catch {
    return null; // 저장소를 못 쓰는 브라우저
  }
}

async function toCache(id: string, version: string, data: RegionData) {
  try {
    const cache = await caches.open(CACHE_NAME);
    // 같은 지역의 옛 판은 지운다
    for (const req of await cache.keys()) if (req.url.includes(`/__region-data/${encodeURIComponent(id)}?`)) await cache.delete(req);
    await cache.put(cacheUrl(id, version), new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json' } }));
  } catch {
    /* 저장 못 해도 게임은 된다 */
  }
}

const loading = new Map<string, Promise<RegionData>>();

export function loadRegionData(id: string = REGION_ID): Promise<RegionData> {
  let p = loading.get(id);
  if (!p) {
    p = load(id);
    loading.set(id, p);
    p.catch(() => loading.delete(id)); // 실패하면 다음에 다시 시도
  }
  return p;
}

async function load(id: string): Promise<RegionData> {
  if (!URL || !KEY) return bundled();
  const { data: row, error } = await db().from('game_regions').select('generated_at').eq('id', id).maybeSingle();
  // 표가 아직 없으면(DB 준비 전) 앱에 들어 있는 데이터로. 그 밖의 오류는 다시 시도하게 한다
  // (다른 데이터로 하면 같은 방 사람끼리 문제가 달라질 수 있어서)
  if (error && (error.code === 'PGRST205' || error.code === '42P01' || /does not exist|Could not find the table/i.test(error.message))) {
    console.warn('[transit-race] DB에 게임 데이터 표가 없어서 앱에 들어 있는 강남 데이터를 써요.');
    return bundled();
  }
  if (error) throw new Error('게임 데이터를 불러오지 못했어요. 잠시 뒤 새로고침해 주세요.');
  if (!row) {
    console.warn(`[transit-race] DB에 '${id}' 지역 데이터가 없어서 앱에 들어 있는 강남 데이터를 써요.`);
    return bundled();
  }
  const version = String(row.generated_at);
  const cached = await fromCache(id, version);
  if (cached) return cached;
  const { data, error: e2 } = await db().rpc('game_region_data', { rid: id });
  if (e2 || !data) throw new Error('게임 데이터를 불러오지 못했어요. 잠시 뒤 새로고침해 주세요.');
  const region = data as RegionData;
  await toCache(id, version, region);
  return region;
}

// ---- 한 판 (문제 + 주변 데이터) ----

const rounds = new Map<number, Promise<Round>>();

/**
 * 문제 번호의 판. 같은 번호는 한 번만 받는다 (카운트다운과 게임 화면이 같이 써도)
 *  - DB에 전국 문제용 함수·구간이 있으면: 전국에서 고르고 주변 데이터만 받는다
 *  - 아직 없으면: 예전처럼 지역 데이터를 통째로 받아 그 안에서 고른다 (DB 설정이 없으면 앱의 강남 데이터)
 */
export function loadRound(seed: number): Promise<Round> {
  let p = rounds.get(seed);
  if (!p) {
    p = (async () => {
      const fromDb = URL && KEY ? await fetchRound(db(), seed) : null;
      if (fromDb) return fromDb;
      const data = await loadRegionData();
      return { problem: generateProblem(data, data.region, seed, data.area), data };
    })();
    rounds.set(seed, p);
    p.catch(() => rounds.delete(seed));
    // 오래된 판은 잊는다 (메모리)
    if (rounds.size > 20) rounds.delete(rounds.keys().next().value as number);
  }
  return p;
}

/** 게임 중 p 둘레를 더 받는다 (DB 설정이 없으면 null: 앱에 든 데이터만 쓴다) */
export async function loadAround(p: LatLng): Promise<{ area: Area; box: Box } | null> {
  if (!URL || !KEY) return null;
  return fetchAround(db(), p);
}
