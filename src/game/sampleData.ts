// 게임 데이터 형식과 연습 문제
// 실제 데이터는 data/gangnam.ts (공공데이터 + OpenStreetMap). 나중에 DB(stops, routes, …)로 옮긴다.

import { offsetPoint, type LatLng } from './geo';
import type { TransitMode } from './fares';
import { GANGNAM_DATA } from './data/gangnam';

export type DataStop = {
  id: string;
  kind: 'bus_stop' | 'subway_station' | 'subway_entrance';
  name: string;
  position: LatLng;
  parentId?: string; // 출구 → 역
  exitNo?: string;
  arsId?: string; // 버스 정류장 번호
  lines?: string[]; // 역을 지나는 노선 이름
  /** 이 거리 안이면 바라보지 않아도 탈 수 있다 (기차역처럼 큰 역: 역 좌표까지 걸어갈 수 없다) */
  boardRadiusM?: number;
};

export type DataRoute = {
  id: string;
  mode: TransitMode;
  name: string;
  color: string;
  /** 정류장 순서 (direction 0 기준). direction 1은 역순 */
  stopIds: string[];
  /** stopIds[i] → stopIds[i+1] 소요 시간 (실제 분) */
  segmentMin: number[];
  /** 구간 거리 (km) */
  segmentKm: number[];
  headwayMin: number;
  /** true면 stopIds 순서로만 다닌다 (서울 버스: 기점→회차→기점이 한 줄) */
  oneWay?: boolean;
  /** stopIds[i]에서 탈 때의 방면 이름 */
  towards?: string[];
  /** 소요 시간이 추정값인지 */
  estimated?: boolean;
  /** 기차 요금 (km당, 최저) */
  fareKmWon?: number;
  minFareWon?: number;
  /** 주변만 받은 노선 조각이 전체 노선에서 몇 번째 정류장부터인지 (조각을 이어 붙일 때) */
  offset?: number;
};

export type TransitData = { stops: DataStop[]; routes: DataRoute[] };

export type Problem = {
  id: string;
  title: string;
  start: LatLng;
  destination: LatLng;
  destinationName: string;
  startMinute: number; // 자정부터 분
  budget: number;
  timeLimitSec: number;
  /** 무작위 문제의 시드 (같은 시드 = 같은 문제) */
  seed?: number;
};

const station = (name: string) => {
  const s = GANGNAM_DATA.stops.find((x) => x.kind === 'subway_station' && x.name === name);
  if (!s) throw new Error(`데이터에 ${name}역이 없어요`);
  return s.position;
};

export const SAMPLE_PROBLEM: Problem = {
  id: 'sample-gangnam-seolleung',
  title: '강남역 → 선릉역 근처 (연습)',
  start: offsetPoint(station('강남'), 250, 120),
  destination: offsetPoint(station('선릉'), 30, 150),
  destinationName: '선릉역 북쪽',
  startMinute: 8 * 60 + 10,
  budget: 10000,
  timeLimitSec: 300,
};
