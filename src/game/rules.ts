// 판 규칙: 탑승 가능 여부, 도착 판정, 거리 점수, 상대 표시 거리

import { bearingDeg, distanceMeters, isWithin, normalizeAngle, type LatLng } from './geo';

export const BOARDING_RADIUS_M = 25; // 정류장·출구 앞 도로에서 탈 수 있게 (로드뷰 사진은 차도 한가운데라 16m도 빡빡했음)
export const ARRIVAL_RADIUS_M = 15; // 도착지에 이만큼 다가가서 바라봐야 끝난다
export const OPPONENT_VISIBLE_RADIUS_M = 50;
export const MAX_PINS = 1;
/** 대중교통은 순간이동, 대신 실제로 걸렸을 1분(대기 포함)마다 기록에 붙는 벌점 (초) */
export const TRANSIT_PENALTY_SEC_PER_MIN = 0.5;
/** 도착지를 바라본다고 치는 각도: 화면 가운데에서 좌우 이 각도 안 */
export const FACING_HALF_ANGLE_DEG = 25;
/** 탑승 카드는 정류장·출구 쪽을 거의 정면으로 바라볼 때만 뜬다 (멀리서도 탈 수 있는 대신 좁게) */
export const BOARDING_FACING_HALF_ANGLE_DEG = 25;
/** 이보다 가까우면 방향이 의미 없어서(바로 위에 서 있음) 어느 쪽을 봐도 뜬다 */
export const FACING_ANY_WITHIN_M = 3;
/** 이 거리 안의 정류장·출구를 바라보면, 탈 수 있는 거리(BOARDING_RADIUS_M)가 아니어도 "조금 더 가까이" 안내를 띄운다 */
export const APPROACH_HINT_RADIUS_M = 60;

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

/**
 * 순위
 *   0. 상대가 모두 나가거나 포기해서 이긴 사람이 맨 앞
 *   1. 도착한 사람이 먼저, 기록(실제 시간 + 대중교통 벌점)이 짧은 순 → 같으면 남은 돈이 많은 순
 *   2. 시간 안에 도착 못 한 사람은 그 뒤, 끝났을 때 도착지까지 남은 거리가 가까운 순 → 같으면 남은 돈
 *   3. 항복한 사람은 맨 뒤 (그 안에서는 남은 거리 순)
 */
export type Finish = {
  playerId: string;
  arrived: boolean;
  recordSec: number;
  remainingM: number;
  money: number;
  wonByForfeit?: boolean;
  gaveUp?: boolean;
};

export function rankPlayers(players: Finish[]): Finish[] {
  return [...players].sort((a, b) => {
    if (!!a.wonByForfeit !== !!b.wonByForfeit) return a.wonByForfeit ? -1 : 1;
    if (a.arrived !== b.arrived) return a.arrived ? -1 : 1;
    if (!!a.gaveUp !== !!b.gaveUp) return a.gaveUp ? 1 : -1;
    if (a.arrived) return a.recordSec - b.recordSec || b.money - a.money;
    return a.remainingM - b.remainingM || b.money - a.money;
  });
}

/** 멀티플레이: 아직 도착 못 한 사람이 이미 도착한 사람의 기록을 이길 수 있는지 (못 이기면 판을 끝낸다) */
export function canStillWin(myRecordSecNow: number, bestFinishedRecordSec: number | null): boolean {
  return bestFinishedRecordSec === null || myRecordSecNow < bestFinishedRecordSec;
}

/** 지금 바라보는 방향(heading, 북=0 시계방향)으로 target이 보이는지 */
export function isFacing(position: LatLng, heading: number, target: LatLng, halfAngle = FACING_HALF_ANGLE_DEG): boolean {
  if (distanceMeters(position, target) <= FACING_ANY_WITHIN_M) return true;
  return Math.abs(normalizeAngle(bearingDeg(position, target) - heading)) <= halfAngle;
}
