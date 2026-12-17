// 샘플 데이터 (공공데이터를 받기 전 화면 개발용)
// 역 좌표는 실제 위치 근처의 대략값이고, 소요 시간·배차 간격·버스 노선은 임의로 만든 값이다.
// 공공데이터 수집 스크립트가 준비되면 DB(stops, routes, route_stops, segment_times, headways)로 대체한다.

import { offsetPoint, type LatLng } from './geo';
import type { TransitMode } from './fares';

export type DataStop = {
  id: string;
  kind: 'bus_stop' | 'subway_station' | 'subway_entrance';
  name: string;
  position: LatLng;
  parentId?: string; // 출구 → 역
  exitNo?: string;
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
  longestRideMin: number;
  timeLimitSec: number;
};

const station = (id: string, name: string, lat: number, lng: number): DataStop => ({
  id,
  kind: 'subway_station',
  name,
  position: { lat, lng },
});

const stations = [
  station('s-gyodae', '교대', 37.49343, 127.01412),
  station('s-gangnam', '강남', 37.49795, 127.02764),
  station('s-yeoksam', '역삼', 37.50065, 127.03643),
  station('s-seolleung', '선릉', 37.50449, 127.04898),
  station('s-samseong', '삼성', 37.50882, 127.06318),
];

// 역마다 출구 2개 (북쪽, 남쪽) — 샘플
const exits: DataStop[] = stations.flatMap((s) => [
  {
    id: `${s.id}-x1`,
    kind: 'subway_entrance' as const,
    name: `${s.name}역 1번 출구`,
    position: offsetPoint(s.position, 340, 90),
    parentId: s.id,
    exitNo: '1',
  },
  {
    id: `${s.id}-x2`,
    kind: 'subway_entrance' as const,
    name: `${s.name}역 2번 출구`,
    position: offsetPoint(s.position, 160, 90),
    parentId: s.id,
    exitNo: '2',
  },
]);

// 테헤란로 샘플 버스 정류장 (역에서 북쪽 60m)
const busStops: DataStop[] = stations.slice(1).map((s) => ({
  id: `b-${s.id.slice(2)}`,
  kind: 'bus_stop' as const,
  name: `${s.name}역 버스정류장`,
  position: offsetPoint(s.position, 20, 60),
}));

export const SAMPLE_DATA: TransitData = {
  stops: [...stations, ...exits, ...busStops],
  routes: [
    {
      id: 'subway-2',
      mode: 'subway',
      name: '2호선',
      color: '#33a23d',
      stopIds: stations.map((s) => s.id),
      segmentMin: [2, 2, 2, 2],
      segmentKm: [1.2, 0.8, 1.2, 1.3],
      headwayMin: 3,
    },
    {
      id: 'bus-sample',
      mode: 'city_bus',
      name: '샘플 테헤란로 버스',
      color: '#3d5bab',
      stopIds: busStops.map((s) => s.id),
      segmentMin: [3, 4, 4],
      segmentKm: [0.8, 1.2, 1.3],
      headwayMin: 8,
    },
  ],
};

export const SAMPLE_PROBLEM: Problem = {
  id: 'sample-gangnam-seolleung',
  title: '강남역 → 선릉역 근처 (샘플)',
  start: offsetPoint(stations[1].position, 250, 120),
  destination: offsetPoint(stations[3].position, 30, 150),
  destinationName: '선릉역 북쪽',
  startMinute: 8 * 60 + 10,
  budget: 10000,
  longestRideMin: 8,
  timeLimitSec: 300,
};
