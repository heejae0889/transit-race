// 서버(첫 화면)에서 "곧 출발하는 문제"를 만든다. 결과는 몇 시간 동안 캐시한다
import { cacheLife } from 'next/cache';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { distanceMeters } from '../geo';
import { generateProblem } from '../problem';
import type { Problem } from '../sampleData';
import { GANGNAM_DATA } from './gangnam';
import { REGION_ID, type RegionData } from './region';
import { fetchRound } from './rounds';

const URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
const KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '';

/** 예전 방식: 지역 데이터를 통째로 (DB에 전국 문제용 함수가 아직 없을 때) */
async function regionData(db: SupabaseClient | null): Promise<RegionData> {
  if (!db) return GANGNAM_DATA;
  const { data, error } = await db.rpc('game_region_data', { rid: REGION_ID });
  return !error && data ? (data as RegionData) : GANGNAM_DATA;
}

/** 첫 화면 문구에 쓸 이름: 데이터가 있는 지역이 하나면 그 이름, 여럿이면 '전국' */
async function serviceName(db: SupabaseClient | null, fallback: string): Promise<string> {
  if (!db) return fallback;
  const { data, error } = await db.from('game_regions').select('name');
  if (error || !data?.length) return fallback;
  return data.length === 1 ? data[0].name : '전국';
}

export type FeaturedProblem = { seed: number; from: string; to: string; km: number; minutes: number };

/** 첫 화면에 띄울 문제들과 운행 지역 이름 */
export async function getFeatured(seeds: number[]): Promise<{ regionName: string; problems: FeaturedProblem[] }> {
  'use cache';
  cacheLife('hours');
  const db = URL && KEY ? createClient(URL, KEY, { auth: { persistSession: false, autoRefreshToken: false } }) : null;
  let legacy: RegionData | null = null;
  const problems: FeaturedProblem[] = [];
  for (const seed of seeds) {
    let p: Problem | null = null;
    try {
      p = db ? ((await fetchRound(db, seed))?.problem ?? null) : null;
    } catch {
      p = null;
    }
    if (!p) {
      legacy ??= await regionData(db);
      p = generateProblem(legacy, legacy.region, seed, legacy.area);
    }
    problems.push({
      seed,
      from: p.title.split(' → ')[0],
      to: p.destinationName,
      km: distanceMeters(p.start, p.destination) / 1000,
      minutes: Math.round(p.timeLimitSec / 60),
    });
  }
  return { regionName: await serviceName(db, legacy?.regionName ?? GANGNAM_DATA.regionName), problems };
}
