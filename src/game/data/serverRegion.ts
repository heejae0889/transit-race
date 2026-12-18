// 서버(첫 화면)에서 지역 데이터로 "곧 출발하는 문제"를 만든다. 결과는 몇 시간 동안 캐시한다
import { cacheLife } from 'next/cache';
import { createClient } from '@supabase/supabase-js';
import { distanceMeters } from '../geo';
import { generateProblem } from '../problem';
import { GANGNAM_DATA } from './gangnam';
import { REGION_ID, type RegionData } from './region';

const URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
const KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '';

async function regionData(id: string): Promise<RegionData> {
  if (!URL || !KEY) return GANGNAM_DATA;
  try {
    const db = createClient(URL, KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error } = await db.rpc('game_region_data', { rid: id });
    return !error && data ? (data as RegionData) : GANGNAM_DATA;
  } catch {
    return GANGNAM_DATA;
  }
}

export type FeaturedProblem = { seed: number; from: string; to: string; km: number; minutes: number };

/** 첫 화면에 띄울 문제들과 지역 이름 */
export async function getFeatured(seeds: number[]): Promise<{ regionName: string; problems: FeaturedProblem[] }> {
  'use cache';
  cacheLife('hours');
  const data = await regionData(REGION_ID);
  const problems = seeds.map((seed) => {
    const p = generateProblem(data, data.region, seed, data.area);
    return {
      seed,
      from: p.title.split(' → ')[0],
      to: p.destinationName,
      km: distanceMeters(p.start, p.destination) / 1000,
      minutes: Math.round(p.timeLimitSec / 60),
    };
  });
  return { regionName: data.regionName, problems };
}
