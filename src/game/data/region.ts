// 지역 게임 데이터의 모양 (npm run data:build 결과 = DB의 game_region_data(id) 결과)
import type { TransitData } from '../sampleData';

export type RegionData = TransitData & {
  sources: Record<string, string>;
  generatedAt: string;
  regionId: string;
  regionName: string;
  region: { minLat: number; maxLat: number; minLng: number; maxLng: number };
  area: { name: string; polygon: [number, number][] } | null;
  fares: string;
};

/** 게임이 쓰는 지역 (서울 전체). 바꾸려면 NEXT_PUBLIC_REGION */
export const REGION_ID = process.env.NEXT_PUBLIC_REGION || 'seoul';
