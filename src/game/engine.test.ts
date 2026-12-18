import { describe, expect, it } from 'vitest';
import {
  addPin,
  approachHint,
  board,
  boardingOptions,
  chooseExit,
  createGame,
  exitsOf,
  finishSummary,
  giveUp,
  winByForfeit,
  recordSeconds,
  remainingSeconds,
  tick,
  setHeading,
  setPosition,
  transferOptions,
  turn,
} from './engine';
import { distanceMeters, offsetPoint } from './geo';
import { GANGNAM_DATA } from './data/gangnam';
import { SAMPLE_PROBLEM, type DataStop, type TransitData } from './sampleData';

const T0 = 1_000_000;

// 엔진 규칙은 실제 데이터가 바뀌어도 깨지지 않도록 작은 고정 데이터로 시험한다
const P = (lat: number, lng: number) => ({ lat, lng });
const stop = (id: string, kind: DataStop['kind'], name: string, lat: number, lng: number, extra: Partial<DataStop> = {}): DataStop => ({
  id,
  kind,
  name,
  position: P(lat, lng),
  ...extra,
});
const FIXTURE: TransitData = {
  stops: [
    stop('s-A', 'subway_station', 'A', 37.5, 127.0),
    stop('s-B', 'subway_station', 'B', 37.5, 127.01),
    stop('s-C', 'subway_station', 'C', 37.5, 127.02),
    stop('s-A-x1', 'subway_entrance', 'A역 1번 출구', 37.5005, 127.0, { parentId: 's-A', exitNo: '1' }),
    stop('s-B-x1', 'subway_entrance', 'B역 1번 출구', 37.5005, 127.01, { parentId: 's-B', exitNo: '1' }),
    stop('s-B-x2', 'subway_entrance', 'B역 2번 출구', 37.4995, 127.01, { parentId: 's-B', exitNo: '2' }),
    stop('b-1', 'bus_stop', '정류장1', 37.501, 127.0),
    stop('b-2', 'bus_stop', '정류장2', 37.501, 127.01),
    stop('b-3', 'bus_stop', '정류장3', 37.501, 127.02),
  ],
  routes: [
    { id: 'L1', mode: 'subway', name: '1호선', color: '#000', stopIds: ['s-A', 's-B', 's-C'], segmentMin: [2, 3], segmentKm: [0.9, 0.9], headwayMin: 4 },
    { id: 'L2', mode: 'subway', name: '2호선', color: '#000', stopIds: ['s-B', 's-C'], segmentMin: [2], segmentKm: [0.9], headwayMin: 4 },
    {
      id: 'BUS',
      mode: 'city_bus',
      name: '100',
      color: '#000',
      stopIds: ['b-1', 'b-2', 'b-3'],
      towards: ['C마을', 'C마을', 'C마을'],
      segmentMin: [3, 3],
      segmentKm: [0.9, 0.9],
      headwayMin: 10,
      oneWay: true,
    },
  ],
};
const PROBLEM = { ...SAMPLE_PROBLEM, start: P(37.4995, 127.0), destination: P(37.4995, 127.0101) };

describe('engine', () => {
  it('출구 옆에서만 지하철을 탈 수 있고, 양방향 노선은 두 방향 다 뜬다', () => {
    const exitA = FIXTURE.stops.find((x) => x.id === 's-A-x1')!;
    expect(boardingOptions(offsetPoint(exitA.position, 90, 35), FIXTURE)).toHaveLength(0); // 35m면 안 뜸
    const opts = boardingOptions(offsetPoint(exitA.position, 90, 8), FIXTURE);
    expect(opts.map((o) => `${o.route.id}:${o.towards}`)).toEqual(['L1:C']); // A는 종점이라 한 방향만

    const exitB = FIXTURE.stops.find((x) => x.id === 's-B-x1')!;
    const atB = boardingOptions(exitB.position, FIXTURE).map((o) => `${o.route.id}:${o.towards}`);
    expect(atB.sort()).toEqual(['L1:A', 'L1:C', 'L2:C']);
  });

  it('정류장 쪽을 보는데 아직 멀면 "조금 더 가까이" 안내, 탈 거리면 안내 없음', () => {
    const b2 = FIXTURE.stops.find((x) => x.id === 'b-2')!;
    const west35 = offsetPoint(b2.position, 270, 35); // 정류장 서쪽 35m → 정류장은 동쪽(90°)
    expect(approachHint(west35, 90, FIXTURE)?.stop.id).toBe('b-2');
    expect(approachHint(west35, 120, FIXTURE)).toBeNull(); // 30° 어긋나면 (탑승 각도 밖) 없음
    expect(approachHint(west35, 270, FIXTURE)).toBeNull(); // 등지고 있으면 없음
    expect(approachHint(offsetPoint(b2.position, 270, 20), 90, FIXTURE)).toBeNull(); // 이미 탈 수 있는 거리 (25m 안)
  });

  it('한 방향 버스는 정해진 순서로만, 방면 이름이 붙는다', () => {
    const b2 = FIXTURE.stops.find((x) => x.id === 'b-2')!;
    const opts = boardingOptions(b2.position, FIXTURE);
    expect(opts).toHaveLength(1);
    expect(opts[0].towards).toBe('C마을');
    expect(opts[0].destinations.map((d) => d.stop.id)).toEqual(['b-3']);
  });

  it('타면 바로 내릴 역으로 순간이동, 걸렸을 시간만큼 벌점 → 역 안 환승 → 출구 선택', () => {
    let s = createGame(PROBLEM, T0);
    const exitA = FIXTURE.stops.find((x) => x.id === 's-A-x1')!;
    s = setPosition(s, exitA.position, T0);
    const opt = boardingOptions(s.position, FIXTURE)[0];
    const r = board(s, FIXTURE, { routeId: 'L1', direction: opt.direction, fromIndex: opt.fromIndex, toIndex: 1 }, T0);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    s = r.state;
    expect(s.money).toBe(10000 - 1550);
    // 대기 2분(배차 4분의 절반) + 이동 2분 = 4분 → 벌점 4 × 0.5 = 2초
    expect(r.ride).toMatchObject({ waitMin: 2, rideMin: 2, penaltySec: 2, fromName: 'A', toName: 'B' });
    expect(s.penaltySec).toBe(2);
    expect(recordSeconds(s, T0 + 10_000)).toBeCloseTo(12); // 실제 10초 + 벌점 2초
    expect(remainingSeconds(s, T0)).toBeCloseTo(PROBLEM.timeLimitSec - 2);
    expect(s.phase).toMatchObject({ kind: 'exit_select', stationId: 's-B', fromRouteId: 'L1' });

    // 역 안 환승: 타고 온 노선은 빼고 보여 준다
    const tr = transferOptions('s-B', FIXTURE, 'L1');
    expect(tr.map((o) => o.route.id)).toEqual(['L2']);

    const exits = exitsOf(FIXTURE, 's-B');
    expect(exits).toHaveLength(2);
    s = chooseExit(s, FIXTURE, 's-B-x2', T0 + 5000);
    expect(s.phase.kind).toBe('arrived'); // 2번 출구가 도착지 바로 옆
    expect(recordSeconds(s, T0 + 99_000)).toBeCloseTo(7); // 끝난 뒤에는 기록이 고정 (실제 5초 + 벌점 2초)
    // 걸은 거리는 출발지→A역 출구뿐 (대중교통·출구 선택은 걸은 거리가 아니다)
    expect(s.walkedM).toBeCloseTo(distanceMeters(PROBLEM.start, exitA.position), 0);
    expect(finishSummary(s)).toMatchObject({ arrived: true, gaveUp: false, rides: 1, routes: ['1호선'], fareSpent: 1550, penaltySec: 2 });
  });

  it('벌점 때문에 제한 시간을 넘으면 바로 시간 종료, 포기하면 도착 못 함', () => {
    let s = createGame({ ...PROBLEM, timeLimitSec: 3 }, T0);
    s = setPosition(s, FIXTURE.stops.find((x) => x.id === 's-A-x1')!.position, T0);
    const opt = boardingOptions(s.position, FIXTURE)[0];
    const r = board(s, FIXTURE, { routeId: 'L1', direction: opt.direction, fromIndex: opt.fromIndex, toIndex: 2 }, T0 + 1000);
    expect(r.ok && r.state.phase.kind).toBe('timeout'); // 실제 1초 + 벌점 4.5초 > 3초

    const g = giveUp(createGame(PROBLEM, T0), T0 + 2000);
    expect(g.phase).toEqual({ kind: 'gave_up', at: T0 + 2000 });

    // 멀티플레이: 상대가 모두 나가거나 포기하면 기권승. 이미 끝난 판은 그대로
    const w = winByForfeit(createGame(PROBLEM, T0), T0 + 3000);
    expect(w.phase).toEqual({ kind: 'won_by_forfeit', at: T0 + 3000 });
    expect(finishSummary(w)).toMatchObject({ wonByForfeit: true, arrived: false, gaveUp: false, realSec: 3 });
    expect(winByForfeit(g, T0 + 9000)).toBe(g);
  });

  it('도착지 근처에 와도, 도착지 쪽을 바라봐야 끝난다', () => {
    let s = createGame(PROBLEM, T0);
    s = setHeading(s, 270, T0); // 서쪽을 보고
    s = setPosition(s, offsetPoint(PROBLEM.destination, 270, 10), T0); // 도착지 서쪽 10m (도착지는 동쪽)
    expect(s.walkedM).toBeGreaterThan(800); // 출발지에서 여기까지 걸은 거리
    expect(s.phase.kind).toBe('walking');
    s = setHeading(s, 80, T0 + 100); // 동쪽(80°)으로 돌아보면
    expect(s.phase.kind).toBe('arrived');
  });

  it('돈이 부족하면 탈 수 없고 카드 상태도 그대로다', () => {
    let s = createGame({ ...PROBLEM, budget: 1000 }, T0);
    s = { ...s, position: FIXTURE.stops.find((x) => x.id === 's-A-x1')!.position };
    const opt = boardingOptions(s.position, FIXTURE)[0];
    const r = board(s, FIXTURE, { routeId: opt.route.id, direction: opt.direction, fromIndex: opt.fromIndex, toIndex: opt.fromIndex + 1 }, T0);
    expect(r.ok).toBe(false);
    expect(s.money).toBe(1000);
  });

  it('제한 시간이 지나면 종료', () => {
    const s = createGame(PROBLEM, T0);
    expect(tick(s, FIXTURE, T0 + PROBLEM.timeLimitSec * 1000).phase.kind).toBe('timeout');
  });

  it('핑은 하나만: 새로 찍으면 이전 핑을 대신한다, 방향 전환은 0~360', () => {
    let s = createGame(PROBLEM, T0);
    s = addPin(addPin(s, P(1, 1)), P(2, 2));
    expect(s.pins).toEqual([P(2, 2)]);
    expect(turn(s, -120).heading).toBe(330);
  });
});

describe('실제 강남 데이터', () => {
  const D = GANGNAM_DATA;
  const ids = new Set(D.stops.map((s) => s.id));

  it('노선의 모든 정류장이 데이터에 있고, 구간 수가 맞다', () => {
    for (const r of D.routes) {
      for (const id of r.stopIds) expect(ids.has(id), `${r.name}: ${id}`).toBe(true);
      expect(r.segmentMin.length).toBe(r.stopIds.length - 1);
      expect(r.segmentKm.length).toBe(r.stopIds.length - 1);
      expect(r.headwayMin).toBeGreaterThan(0);
      for (const m of r.segmentMin) expect(m).toBeGreaterThan(0);
    }
  });

  it('강남역 출구에서 2호선을 타고 선릉까지 갈 수 있다', () => {
    const exit = D.stops.find((s) => s.kind === 'subway_entrance' && s.parentId === 's-강남')!;
    const opts = boardingOptions(exit.position, D);
    const toSeolleung = opts.find((o) => o.route.name === '2호선' && o.destinations.some((d) => d.stop.name === '선릉'));
    expect(toSeolleung).toBeDefined();
    expect(exitsOf(D, 's-선릉').length).toBeGreaterThanOrEqual(8);
  });

  it('강남대로 버스 정류장에서 버스를 탈 수 있다', () => {
    const R = (D as unknown as { region: { minLat: number; maxLat: number; minLng: number; maxLng: number } }).region;
    const inRegion = (p: { lat: number; lng: number }) => p.lat >= R.minLat && p.lat <= R.maxLat && p.lng >= R.minLng && p.lng <= R.maxLng;
    // 게임 지역 안 정류장은 거의 모두 탈 버스가 있어야 한다.
    // 예외: 그 정류장을 지나는 노선이 모두 다음에 게임 범위 밖으로 멀리 나가는 곳 (광역버스 정류장 등)
    const busStops = D.stops.filter((s) => s.kind === 'bus_stop' && inRegion(s.position));
    expect(busStops.length).toBeGreaterThan(200);
    const noBus = busStops.filter((s) => !boardingOptions(s.position, D).some((o) => o.route.mode !== 'subway'));
    expect(noBus.length / busStops.length, noBus.map((s) => s.name).join(', ')).toBeLessThan(0.01);
    expect(distanceMeters(SAMPLE_PROBLEM.start, SAMPLE_PROBLEM.destination)).toBeGreaterThan(1000);
  });
});

describe('기차', () => {
  // 지하철 B역 옆(100m)에 같은 이름의 기차역, 멀리 떨어진 기차역 Z(출구 없음)
  const RAIL: TransitData = {
    stops: [
      ...FIXTURE.stops,
      stop('기차:B', 'subway_station', 'B', 37.5009, 127.01, { boardRadiusM: 150 }),
      stop('기차:Z', 'subway_station', 'Z', 35.1, 129.04, { boardRadiusM: 150 }),
    ],
    routes: [
      ...FIXTURE.routes,
      { id: 'KTX', mode: 'train', name: 'KTX', color: '#000', stopIds: ['기차:B', '기차:Z'], segmentMin: [150], segmentKm: [400], headwayMin: 30, oneWay: true, fareKmWon: 165, minFareWon: 8400 },
    ],
  };
  const near = offsetPoint(P(37.5009, 127.01), 0, 120); // 기차역에서 120m: 출구 반경(25m) 밖, 기차역 반경 안

  it('큰 기차역은 근처에서 탈 수 있고, 지하철 출구에서도 같은 이름의 기차를 탄다', () => {
    expect(boardingOptions(near, RAIL).map((o) => o.route.id)).toContain('KTX');
    const atExit = boardingOptions(P(37.5005, 127.01), RAIL).map((o) => o.route.id);
    expect(atExit).toEqual(expect.arrayContaining(['L1', 'L2', 'KTX']));
  });

  it('기차 요금은 거리 요금이고, 내린 역에 출구가 없으면 역 앞으로 나간다', () => {
    let s = createGame({ ...PROBLEM, budget: 100_000 }, T0);
    s = { ...s, position: near };
    const r = board(s, RAIL, { routeId: 'KTX', direction: 0, fromIndex: 0, toIndex: 1 }, T0 + 1000);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.ride.fare).toBe(66_000);
    expect(r.state.phase).toEqual({ kind: 'exit_select', stationId: '기차:Z', fromRouteId: 'KTX' });
    expect(exitsOf(RAIL, '기차:Z')).toEqual([]);
    const out = chooseExit(r.state, RAIL, '기차:Z', T0 + 2000);
    expect(out.phase.kind).toBe('walking');
    expect(out.position).toEqual(P(35.1, 129.04));
  });

  it('기차에서 내리면 붙어 있는 지하철역 노선으로 갈아탈 수 있고, 그 역 출구로 나갈 수 있다', () => {
    const t = transferOptions('기차:B', RAIL, 'KTX').map((o) => o.route.id);
    expect(t).toEqual(expect.arrayContaining(['L1', 'L2']));
    expect(exitsOf(RAIL, '기차:B').map((x) => x.exitNo)).toEqual(['1', '2']);
  });
});
