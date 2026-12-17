import { describe, expect, it } from 'vitest';
import {
  addPin,
  board,
  boardingOptions,
  chooseExit,
  createGame,
  exitsOf,
  ridePosition,
  tick,
  turn,
  walkForward,
} from './engine';
import { distanceMeters, bearingDeg } from './geo';
import { SAMPLE_DATA, SAMPLE_PROBLEM } from './sampleData';

const T0 = 1_000_000;

describe('engine: 샘플 문제 한 판', () => {
  it('출발 위치에서는 탈 것이 없고, 걸어가면 강남역 출구에서 2호선을 탈 수 있다', () => {
    let s = createGame(SAMPLE_PROBLEM, T0);
    expect(boardingOptions(s.position, SAMPLE_DATA)).toHaveLength(0);

    // 강남역 1번 출구 쪽으로 걸어가기
    const exit = SAMPLE_DATA.stops.find((x) => x.id === 's-gangnam-x11')!;
    let now = T0;
    for (let i = 0; i < 20 && distanceMeters(s.position, exit.position) > 20; i++) {
      s = { ...s, heading: bearingDeg(s.position, exit.position) };
      now += 600;
      s = walkForward(s, now);
    }
    const opts = boardingOptions(s.position, SAMPLE_DATA);
    const line2East = opts.find((o) => o.route.id === 'subway-2' && o.towards === '삼성');
    expect(line2East).toBeDefined();
    expect(line2East!.destinations.map((d) => d.stop.name)).toEqual(['역삼', '선릉', '삼성']);

    // 선릉까지 탑승 (2구간 = 4분, 대기 1.5분)
    const seolleung = line2East!.destinations.find((d) => d.stop.name === '선릉')!;
    const r = board(
      s,
      SAMPLE_DATA,
      { routeId: 'subway-2', direction: line2East!.direction, fromIndex: line2East!.fromIndex, toIndex: seolleung.index },
      now,
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    s = r.state;
    expect(s.money).toBe(10000 - 1550);
    expect(s.phase.kind).toBe('riding');

    // 비율 1 (가장 긴 구간 8분 → 1분 = 1초): 대기 1.5초 + 이동 4초
    if (s.phase.kind !== 'riding') return;
    expect(s.phase.ride.arriveAt - now).toBeCloseTo(5500);
    const mid = ridePosition(SAMPLE_DATA, s.phase.ride, now + 3500);
    expect(mid.lng).toBeGreaterThan(127.03);

    s = tick(s, SAMPLE_DATA, now + 5600);
    expect(s.phase.kind).toBe('exit_select');

    // 선릉역 실제 출구 10개 중 도착지에 가장 가까운 출구로 나오기
    const exits = exitsOf(SAMPLE_DATA, 's-seolleung');
    expect(exits).toHaveLength(10);
    const best = [...exits].sort(
      (a, b) => distanceMeters(a.position, SAMPLE_PROBLEM.destination) - distanceMeters(b.position, SAMPLE_PROBLEM.destination),
    )[0];
    s = chooseExit(s, SAMPLE_DATA, best.id, now + 6000);
    expect(s.phase.kind).toBe('walking');
    expect(distanceMeters(s.position, SAMPLE_PROBLEM.destination)).toBeLessThan(150);
  });

  it('돈이 부족하면 탈 수 없고 카드 상태도 그대로다', () => {
    let s = createGame({ ...SAMPLE_PROBLEM, budget: 1000 }, T0);
    const exit = SAMPLE_DATA.stops.find((x) => x.id === 's-gangnam-x11')!;
    s = { ...s, position: exit.position };
    const opt = boardingOptions(s.position, SAMPLE_DATA)[0];
    const r = board(s, SAMPLE_DATA, { routeId: opt.route.id, direction: opt.direction, fromIndex: opt.fromIndex, toIndex: opt.fromIndex + 1 }, T0);
    expect(r.ok).toBe(false);
    expect(s.money).toBe(1000);
  });

  it('제한 시간이 지나면 종료', () => {
    const s = createGame(SAMPLE_PROBLEM, T0);
    expect(tick(s, SAMPLE_DATA, T0 + SAMPLE_PROBLEM.timeLimitSec * 1000).phase.kind).toBe('timeout');
  });

  it('핑은 하나만: 새로 찍으면 이전 핑을 대신한다, 방향 전환은 0~360', () => {
    let s = createGame(SAMPLE_PROBLEM, T0);
    s = addPin(addPin(s, { lat: 1, lng: 1 }), { lat: 2, lng: 2 });
    expect(s.pins).toEqual([{ lat: 2, lng: 2 }]);
    expect(turn(s, -120).heading).toBe(330);
  });
});
