// 혼자 플레이용 게임 엔진 (순수 함수, 시간은 항상 now(ms)로 받는다)
// 화면(React)은 이 함수들을 호출하고, 결과 상태를 그리기만 한다.

import { computeRatio, toGameSeconds, toRealMinutes, walkStepMeters } from './clock';
import { TransitFareCard } from './fares';
import { distanceMeters, offsetPoint, type LatLng } from './geo';
import { BOARDING_RADIUS_M, MAX_PINS, hasArrived, isFacing } from './rules';
import type { DataRoute, DataStop, Problem, TransitData } from './sampleData';

export type Ride = {
  routeId: string;
  direction: 0 | 1;
  fromIndex: number; // 진행 방향 기준 정류장 순서
  toIndex: number;
  waitEndAt: number; // 대기 끝 (탑승 시작) 시각 ms
  arriveAt: number;
  waitMin: number;
  rideMin: number;
  rideKm: number;
};

export type Phase =
  | { kind: 'walking' }
  | { kind: 'riding'; ride: Ride }
  | { kind: 'exit_select'; stationId: string; fromRouteId?: string }
  | { kind: 'arrived'; at: number }
  | { kind: 'timeout'; at: number };

export type LogEntry = { at: number; text: string };

export type GameState = {
  problem: Problem;
  ratio: number; // 게임초 / 실제분
  startedAt: number;
  position: LatLng;
  heading: number; // 바라보는 방향 (도)
  money: number;
  phase: Phase;
  pins: LatLng[];
  log: LogEntry[];
  fares: { at: number; label: string; amount: number }[];
  card: TransitFareCard;
};

export function createGame(problem: Problem, now: number): GameState {
  return {
    problem,
    ratio: computeRatio(problem.longestRideMin),
    startedAt: now,
    position: problem.start,
    heading: 90,
    money: problem.budget,
    phase: { kind: 'walking' },
    pins: [],
    log: [{ at: now, text: `출발! 목표: ${problem.destinationName}` }],
    fares: [],
    card: new TransitFareCard(),
  };
}

/** 게임 속 시각 (자정부터 분) */
export function gameMinuteOfDay(state: GameState, now: number): number {
  return state.problem.startMinute + toRealMinutes((now - state.startedAt) / 1000, state.ratio);
}

export function elapsedSeconds(state: GameState, now: number): number {
  return (now - state.startedAt) / 1000;
}

// ---------- 노선 탐색 ----------

// 정류장·노선이 수백 개라 ID로 바로 찾을 수 있게 색인을 만들어 둔다 (데이터 객체마다 한 번)
type Index = { stops: Map<string, DataStop>; routes: Map<string, DataRoute>; routesByStop: Map<string, DataRoute[]> };
const indexes = new WeakMap<TransitData, Index>();
function indexOf(data: TransitData): Index {
  let ix = indexes.get(data);
  if (!ix) {
    const routesByStop = new Map<string, DataRoute[]>();
    for (const r of data.routes)
      for (const id of new Set(r.stopIds)) {
        if (!routesByStop.has(id)) routesByStop.set(id, []);
        routesByStop.get(id)!.push(r);
      }
    ix = {
      stops: new Map(data.stops.map((s) => [s.id, s])),
      routes: new Map(data.routes.map((r) => [r.id, r])),
      routesByStop,
    };
    indexes.set(data, ix);
  }
  return ix;
}
const stopById = (data: TransitData, id: string) => indexOf(data).stops.get(id);
const routeById = (data: TransitData, id: string) => indexOf(data).routes.get(id);

/** 진행 방향 기준 정류장 ID 목록 */
export function orderedStops(route: DataRoute, direction: 0 | 1): string[] {
  return direction === 0 ? route.stopIds : [...route.stopIds].reverse();
}

function segmentArrays(route: DataRoute, direction: 0 | 1) {
  return direction === 0
    ? { min: route.segmentMin, km: route.segmentKm }
    : { min: [...route.segmentMin].reverse(), km: [...route.segmentKm].reverse() };
}

export type BoardingOption = {
  stop: DataStop; // 지금 서 있는 정류장/역
  route: DataRoute;
  direction: 0 | 1;
  fromIndex: number;
  towards: string; // 방면 (종점 또는 노선이 알려준 방면 이름)
  destinations: { index: number; stop: DataStop; rideMin: number }[];
};

/** 지금 위치에서 탈 수 있는 노선과 내릴 수 있는 곳 */
export function boardingOptions(position: LatLng, data: TransitData): BoardingOption[] {
  const near = data.stops.filter(
    (s) => s.kind !== 'subway_station' && distanceMeters(position, s.position) <= BOARDING_RADIUS_M,
  );
  // 같은 역의 출구 여러 개가 가까이 있어도 노선은 한 번만 보여 준다
  const seenStations = new Set<string>();
  const options: BoardingOption[] = [];
  for (const entry of near) {
    // 지하철 출구 → 그 역에서 타는 노선
    const boardStopId = entry.kind === 'subway_entrance' ? entry.parentId! : entry.id;
    if (seenStations.has(boardStopId)) continue;
    seenStations.add(boardStopId);
    options.push(...optionsAt(entry, boardStopId, data));
  }
  return options;
}

/** 역 안에서 갈아탈 수 있는 노선 (내린 노선 제외) */
export function transferOptions(stationId: string, data: TransitData, exceptRouteId?: string): BoardingOption[] {
  const st = stopById(data, stationId);
  if (!st) return [];
  return optionsAt(st, stationId, data).filter((o) => o.route.id !== exceptRouteId);
}

function optionsAt(entry: DataStop, boardStopId: string, data: TransitData): BoardingOption[] {
  const options: BoardingOption[] = [];
  for (const route of indexOf(data).routesByStop.get(boardStopId) ?? []) {
    for (const direction of route.oneWay ? ([0] as const) : ([0, 1] as const)) {
      const ids = orderedStops(route, direction);
      const fromIndex = ids.indexOf(boardStopId);
      if (fromIndex < 0 || fromIndex === ids.length - 1) continue;
      const seg = segmentArrays(route, direction);
      let acc = 0;
      const destinations = ids.slice(fromIndex + 1).map((id, k) => {
        acc += seg.min[fromIndex + k];
        return { index: fromIndex + k + 1, stop: stopById(data, id)!, rideMin: Math.round(acc * 10) / 10 };
      });
      const named = direction === 0 ? route.towards?.[fromIndex] : undefined;
      options.push({
        stop: entry,
        route,
        direction,
        fromIndex,
        towards: named || stopById(data, ids[ids.length - 1])!.name,
        destinations,
      });
    }
  }
  return options;
}

// ---------- 행동 ----------

export function turn(state: GameState, deltaDeg: number): GameState {
  return { ...state, heading: (((state.heading + deltaDeg) % 360) + 360) % 360 };
}

/** 키 없이 테스트할 때의 걷기: 바라보는 방향으로 비율에 맞춘 거리만큼 이동 */
export function walkForward(state: GameState, now: number): GameState {
  if (state.phase.kind !== 'walking') return state;
  const next = offsetPoint(state.position, state.heading, walkStepMeters(state.ratio));
  return checkArrival({ ...state, position: next }, now);
}

/** 화면에서 더블클릭한 지점(방위각, 거리)으로 이동 (키 없이 테스트할 때) */
export function walkToward(state: GameState, bearing: number, distanceM: number, now: number): GameState {
  if (state.phase.kind !== 'walking') return state;
  const heading = ((bearing % 360) + 360) % 360;
  return checkArrival({ ...state, heading, position: offsetPoint(state.position, heading, distanceM) }, now);
}

/** 로드뷰가 실제로 이동한 위치를 반영 */
export function setPosition(state: GameState, position: LatLng, now: number): GameState {
  if (state.phase.kind !== 'walking') return state;
  return checkArrival({ ...state, position }, now);
}

export function setHeading(state: GameState, heading: number, now = Date.now()): GameState {
  return checkArrival({ ...state, heading }, now);
}

/** 도착지 근처인데 아직 바라보지 않은 상태 (화면 안내용) */
export function nearDestination(state: GameState): boolean {
  return state.phase.kind === 'walking' && hasArrived(state.position, state.problem.destination);
}

export function addPin(state: GameState, pin: LatLng): GameState {
  const pins = [...state.pins, pin].slice(-MAX_PINS);
  return { ...state, pins };
}

export function clearPins(state: GameState): GameState {
  return { ...state, pins: [] };
}

export type BoardResult = { ok: true; state: GameState } | { ok: false; reason: string };

export function board(
  state: GameState,
  data: TransitData,
  choice: { routeId: string; direction: 0 | 1; fromIndex: number; toIndex: number },
  now: number,
): BoardResult {
  if (state.phase.kind !== 'walking' && state.phase.kind !== 'exit_select')
    return { ok: false, reason: '지금은 탈 수 없어요' };
  const route = routeById(data, choice.routeId);
  if (!route) return { ok: false, reason: '노선을 찾을 수 없어요' };
  const seg = segmentArrays(route, choice.direction);
  const rideMin = Math.round(seg.min.slice(choice.fromIndex, choice.toIndex).reduce((a, b) => a + b, 0) * 10) / 10;
  const rideKm = Math.round(seg.km.slice(choice.fromIndex, choice.toIndex).reduce((a, b) => a + b, 0) * 10) / 10;

  // 대기 시간: 기록 데이터를 붙이기 전까지는 배차 간격의 절반으로 계산
  const waitMin = route.headwayMin / 2;
  const minute = gameMinuteOfDay(state, now);
  // 카드는 복사본으로 계산해서, 돈이 부족하면 원래 상태가 그대로 남게 한다
  const card = state.card.clone();
  const fare = card.board(route.mode, minute + waitMin);
  if (fare > state.money) return { ok: false, reason: `돈이 부족해요 (요금 ${fare}원)` };

  const waitEndAt = now + toGameSeconds(waitMin, state.ratio) * 1000;
  const arriveAt = waitEndAt + toGameSeconds(rideMin, state.ratio) * 1000;
  const ids = orderedStops(route, choice.direction);
  const toName = stopById(data, ids[choice.toIndex])?.name ?? '';
  return {
    ok: true,
    state: {
      ...state,
      card,
      money: state.money - fare,
      phase: {
        kind: 'riding',
        ride: { ...choice, waitEndAt, arriveAt, waitMin, rideMin, rideKm },
      },
      fares: fare > 0 ? [...state.fares, { at: now, label: `${route.name} 승차`, amount: fare }] : state.fares,
      log: [...state.log, { at: now, text: `${route.name} 탑승 → ${toName} (대기 ${waitMin}분, 이동 ${rideMin}분)` }],
    },
  };
}

/** 이동 중 지도에 그릴 현재 위치 (정류장 사이를 직선 보간) */
export function ridePosition(data: TransitData, ride: Ride, now: number): LatLng {
  const route = routeById(data, ride.routeId)!;
  const ids = orderedStops(route, ride.direction);
  const from = stopById(data, ids[ride.fromIndex])!.position;
  if (now <= ride.waitEndAt) return from;
  const t = Math.min(1, (now - ride.waitEndAt) / Math.max(1, ride.arriveAt - ride.waitEndAt));
  const seg = segmentArrays(route, ride.direction).min.slice(ride.fromIndex, ride.toIndex);
  const total = seg.reduce((a, b) => a + b, 0);
  let target = t * total;
  for (let k = 0; k < seg.length; k++) {
    if (target <= seg[k] || k === seg.length - 1) {
      const a = stopById(data, ids[ride.fromIndex + k])!.position;
      const b = stopById(data, ids[ride.fromIndex + k + 1])!.position;
      const f = Math.min(1, target / seg[k]);
      return { lat: a.lat + (b.lat - a.lat) * f, lng: a.lng + (b.lng - a.lng) * f };
    }
    target -= seg[k];
  }
  return from;
}

/** 시간 흐름 처리: 하차, 제한 시간 */
export function tick(state: GameState, data: TransitData, now: number): GameState {
  if (state.phase.kind === 'arrived' || state.phase.kind === 'timeout') return state;
  if (elapsedSeconds(state, now) >= state.problem.timeLimitSec) {
    return { ...state, phase: { kind: 'timeout', at: now }, log: [...state.log, { at: now, text: '시간 종료' }] };
  }
  if (state.phase.kind !== 'riding' || now < state.phase.ride.arriveAt) return state;

  const ride = state.phase.ride;
  const route = routeById(data, ride.routeId)!;
  const ids = orderedStops(route, ride.direction);
  const dest = stopById(data, ids[ride.toIndex])!;
  const card = state.card.clone();
  const extra = card.alight(ride.rideKm, gameMinuteOfDay(state, now));
  const base = {
    ...state,
    card,
    money: state.money - extra,
    fares: extra > 0 ? [...state.fares, { at: now, label: '거리 추가요금', amount: extra }] : state.fares,
    log: [...state.log, { at: now, text: `${dest.name} 도착` }],
  };
  if (dest.kind === 'subway_station') {
    return { ...base, position: dest.position, phase: { kind: 'exit_select', stationId: dest.id, fromRouteId: route.id } };
  }
  return checkArrival({ ...base, position: dest.position, phase: { kind: 'walking' } }, now);
}

export function exitsOf(data: TransitData, stationId: string): DataStop[] {
  return data.stops.filter((s) => s.parentId === stationId);
}

export function chooseExit(state: GameState, data: TransitData, exitId: string, now: number): GameState {
  if (state.phase.kind !== 'exit_select') return state;
  const exit = stopById(data, exitId);
  if (!exit) return state;
  return checkArrival(
    {
      ...state,
      position: exit.position,
      phase: { kind: 'walking' },
      log: [...state.log, { at: now, text: `${exit.name}로 나옴` }],
    },
    now,
  );
}

/** 도착: 도착지 근처(ARRIVAL_RADIUS_M)에서 도착지 쪽을 바라보면 끝난다 */
function checkArrival(state: GameState, now: number): GameState {
  const dest = state.problem.destination;
  if (state.phase.kind === 'walking' && hasArrived(state.position, dest) && isFacing(state.position, state.heading, dest)) {
    return { ...state, phase: { kind: 'arrived', at: now }, log: [...state.log, { at: now, text: '도착!' }] };
  }
  return state;
}
