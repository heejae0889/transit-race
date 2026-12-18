import { describe, expect, it } from 'vitest';
import { bearingDeg, compassMarker, distanceMeters, normalizeAngle, offsetPoint } from './geo';
import { computeRatio, gameClockLabel, toGameSeconds, walkStepMeters } from './clock';
import { TransitFareCard, taxiFare } from './fares';
import { boardableStops, canStillWin, distancePointsPerSecond, hasArrived, rankPlayers, type Stop } from './rules';

const GANGNAM = { lat: 37.49795, lng: 127.02764 }; // 강남역 부근
const YEOKSAM = { lat: 37.50065, lng: 127.03643 }; // 역삼역 부근

describe('geo', () => {
  it('강남역-역삼역 직선거리는 약 800m', () => {
    const d = distanceMeters(GANGNAM, YEOKSAM);
    expect(d).toBeGreaterThan(750);
    expect(d).toBeLessThan(900);
  });
  it('동쪽에 있는 점의 방위각은 약 90도 근처', () => {
    const east = offsetPoint(GANGNAM, 90, 500);
    expect(bearingDeg(GANGNAM, east)).toBeCloseTo(90, 0);
    expect(distanceMeters(GANGNAM, east)).toBeCloseTo(500, 0);
  });
  it('각도는 -180~180으로 정리된다', () => {
    expect(normalizeAngle(270)).toBe(-90);
    expect(normalizeAngle(-190)).toBe(170);
  });
  it('나침반: 정면은 가운데, 뒤쪽은 가장자리에 붙는다', () => {
    const north = offsetPoint(GANGNAM, 0, 100);
    expect(compassMarker(GANGNAM, north, 0).x).toBeCloseTo(0.5, 2);
    const behind = compassMarker(GANGNAM, north, 180);
    expect(behind.inView).toBe(false);
    expect([0, 1]).toContain(behind.x);
    const right = compassMarker(GANGNAM, offsetPoint(GANGNAM, 30, 100), 0);
    expect(right.x).toBeGreaterThan(0.5);
  });
});

describe('clock', () => {
  it('짧은 판은 실제 1분 = 1초, 긴 판은 가장 긴 구간이 10초', () => {
    expect(computeRatio(8)).toBe(1);
    const r = computeRatio(30);
    expect(toGameSeconds(30, r)).toBeCloseTo(10);
    expect(toGameSeconds(10, r)).toBeCloseTo(3.33, 1);
  });
  it('같은 판에서는 10분 두 번 = 20분 한 번 (환승 손해 없음)', () => {
    const r = computeRatio(40);
    expect(toGameSeconds(10, r) * 2).toBeCloseTo(toGameSeconds(20, r));
  });
  it('게임 속 시각 표시', () => {
    expect(gameClockLabel(8 * 60 + 10, 22, 1)).toBe('08:32');
  });
  it('걷기 점프 거리는 비율에 맞춰 늘어난다', () => {
    expect(walkStepMeters(1)).toBeCloseTo(48);
    expect(walkStepMeters(1 / 3)).toBeCloseTo(144);
    expect(walkStepMeters(0.05)).toBe(250);
  });
  it('걷기와 탑승이 같은 비율: 400m 걷기 ≈ 실제 5분 ≈ 게임 5초 (비율 1)', () => {
    const clicks = 400 / walkStepMeters(1);
    expect(clicks * 0.6).toBeCloseTo(toGameSeconds(5, 1), 0);
  });
});

describe('fares', () => {
  it('지하철 단독 10km 이내는 1,550원', () => {
    const card = new TransitFareCard();
    expect(card.board('subway', 490)).toBe(1550);
    expect(card.alight(6, 500)).toBe(0);
  });
  it('버스 → 30분 안에 지하철 환승: 차액 50원만, 거리 합산 추가요금', () => {
    const card = new TransitFareCard();
    expect(card.board('city_bus', 490)).toBe(1500);
    expect(card.alight(4, 500)).toBe(0);
    expect(card.board('subway', 520)).toBe(50);
    expect(card.alight(9, 540)).toBe(100); // 총 13km → 10km 초과분 3km → 5km 단위 1개 → 100원
  });
  it('환승 시간 초과면 새로 낸다', () => {
    const card = new TransitFareCard();
    card.board('city_bus', 490);
    card.alight(2, 495);
    expect(card.board('city_bus', 530)).toBe(1500);
  });
  it('택시: 기본 1.6km 4,800원, 심야 23시는 6,700원부터', () => {
    expect(taxiFare(1600, 0, 14)).toBe(4800);
    expect(taxiFare(1600 + 131 * 10, 60, 14)).toBe(4800 + 12 * 100);
    expect(taxiFare(1000, 0, 23)).toBe(6700);
  });
});

describe('rules', () => {
  const stops: Stop[] = [
    { id: 'a', kind: 'bus_stop', name: '가까운 정류장', position: offsetPoint(GANGNAM, 0, 10) },
    { id: 'b', kind: 'subway_entrance', name: '먼 출구', position: offsetPoint(GANGNAM, 0, 100) },
  ];
  it('반경 안 정류장만 탑승 가능', () => {
    expect(boardableStops(GANGNAM, stops).map((s) => s.id)).toEqual(['a']);
  });
  it('도착 판정 30m', () => {
    expect(hasArrived(GANGNAM, offsetPoint(GANGNAM, 45, 10))).toBe(true);
    expect(hasArrived(GANGNAM, offsetPoint(GANGNAM, 45, 20))).toBe(false);
  });
  it('가까울수록 거리 점수가 높다', () => {
    const start = distanceMeters(GANGNAM, YEOKSAM);
    expect(distancePointsPerSecond(YEOKSAM, YEOKSAM, start)).toBe(10);
    expect(distancePointsPerSecond(GANGNAM, YEOKSAM, start)).toBe(0);
  });
  it('도착한 사람은 기록(시간+벌점) 순, 못 한 사람은 그 뒤에 남은 거리 순', () => {
    const ranked = rankPlayers([
      { playerId: 'slow', arrived: true, recordSec: 190, remainingM: 0, money: 9000 },
      { playerId: 'fast', arrived: true, recordSec: 150, remainingM: 0, money: 100 },
      { playerId: 'dnf-far', arrived: false, recordSec: 300, remainingM: 900, money: 10000 },
      { playerId: 'dnf-near', arrived: false, recordSec: 300, remainingM: 120, money: 0 },
      { playerId: 'tie-rich', arrived: true, recordSec: 150, remainingM: 0, money: 5000 },
    ]);
    expect(ranked.map((p) => p.playerId)).toEqual(['tie-rich', 'fast', 'slow', 'dnf-near', 'dnf-far']);
    // 상대가 모두 나가거나 포기해서 이긴 사람은 맨 앞
    expect(
      rankPlayers([
        { playerId: 'arrived', arrived: true, recordSec: 100, remainingM: 0, money: 0 },
        { playerId: 'forfeit', arrived: false, recordSec: 200, remainingM: 900, money: 0, wonByForfeit: true },
      ]).map((p) => p.playerId),
    ).toEqual(['forfeit', 'arrived']);
    // 항복한 사람은 도착지에 더 가까워도 시간 종료보다 뒤
    expect(
      rankPlayers([
        { playerId: 'gave-up-near', arrived: false, recordSec: 50, remainingM: 10, money: 0, gaveUp: true },
        { playerId: 'timeout-far', arrived: false, recordSec: 300, remainingM: 900, money: 0 },
      ]).map((p) => p.playerId),
    ).toEqual(['timeout-far', 'gave-up-near']);
    expect(canStillWin(120, 150)).toBe(true);
    expect(canStillWin(151, 150)).toBe(false);
    expect(canStillWin(500, null)).toBe(true);
  });
});

describe('바라보는 방향', () => {
  it('정류장 쪽을 보고 있을 때만 true', async () => {
    const { isFacing } = await import('./rules');
    const { offsetPoint } = await import('./geo');
    const me = { lat: 37.5, lng: 127.03 };
    const east = offsetPoint(me, 90, 10); // 동쪽 10m
    expect(isFacing(me, 90, east)).toBe(true);
    expect(isFacing(me, 110, east)).toBe(true); // 20° 어긋남
    expect(isFacing(me, 120, east)).toBe(false); // 30° 어긋남
    expect(isFacing(me, 270, east)).toBe(false); // 등지고 있음
    expect(isFacing(me, 270, offsetPoint(me, 90, 2))).toBe(true); // 바로 옆이면 어느 쪽을 봐도
    expect(isFacing({ lat: 37.5, lng: 127.03 }, 350, offsetPoint(me, 10, 10))).toBe(true); // 0°를 넘어가는 경우 (20° 어긋남)
  });
});
