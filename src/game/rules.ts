// 판 규칙: 탑승 가능 여부, 도착 판정, 거리 점수, 상대 표시 거리

import { distanceMeters, isWithin, type LatLng } from './geo';

export const BOARDING_RADIUS_M = 12; // 정류장·출구 바로 옆 도로에서만 탈 수 있게
export const ARRIVAL_RADIUS_M = 30;
export const OPPONENT_VISIBLE_RADIUS_M = 50;
export const MAX_PINS = 1;

export type StopKind = 'bus_stop' | 'subway_entrance' | 'taxi_point';

export type Stop = { id: string; kind: StopKind; name: string; position: LatLng };

/** 반경 안의 정류장·역 입구 목록 (가까운 순) */
export function boardableStops(position: LatLng, stops: Stop[], radiusM = BOARDING_RADIUS_M): Stop[] {
  return stops
    .map((s) => ({ s, d: distanceMeters(position, s.position) }))
    .filter(({ d }) => d <= radiusM)
    .sort((a, b) => a.d - b.d)
    .map(({ s }) => s);
}

export function hasArrived(position: LatLng, destination: LatLng, radiusM = ARRIVAL_RADIUS_M): boolean {
  return isWithin(position, destination, radiusM);
}

/**
 * 거리 점수: 도착지에 가까울수록 시간당 점수를 많이 받는다.
 * 제한 시간이 끝났는데 아무도 도착하지 못했을 때 순위를 가르는 데 쓴다.
 * startDistanceM = 출발지-도착지 직선 거리. 반환 = 1초당 점수 (0~maxPerSecond)
 */
export function distancePointsPerSecond(
  position: LatLng,
  destination: LatLng,
  startDistanceM: number,
  maxPerSecond = 10,
): number {
  if (startDistanceM <= 0) return maxPerSecond;
  const closeness = 1 - distanceMeters(position, destination) / startDistanceM;
  return Math.max(0, Math.min(1, closeness)) * maxPerSecond;
}

/** 로드뷰에 상대 캐릭터를 띄울지 */
export function isOpponentVisible(me: LatLng, opponent: LatLng, underground: boolean): boolean {
  return !underground && isWithin(me, opponent, OPPONENT_VISIBLE_RADIUS_M);
}

/** 승자 판정: 먼저 도착한 사람, 동시 도착이면 남은 돈이 많은 사람 */
export type Finish = { playerId: string; arrivedAtMs: number | null; money: number; score: number };

export function rankPlayers(players: Finish[]): Finish[] {
  return [...players].sort((a, b) => {
    if (a.arrivedAtMs !== null && b.arrivedAtMs !== null) {
      return a.arrivedAtMs - b.arrivedAtMs || b.money - a.money;
    }
    if (a.arrivedAtMs !== null) return -1;
    if (b.arrivedAtMs !== null) return 1;
    return b.score - a.score;
  });
}
