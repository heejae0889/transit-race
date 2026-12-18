// 혼자 플레이용 게임 엔진 (순수 함수, 시간은 항상 now(ms)로 받는다)
// 화면(React)은 이 함수들을 호출하고, 결과 상태를 그리기만 한다.
//
// 대중교통은 순간이동이다: 타면 바로 내릴 곳으로 옮겨지고,
// 대신 실제로 걸렸을 시간(대기 + 이동)만큼 기록에 벌점 초가 붙는다 (rules.TRANSIT_PENALTY_SEC_PER_MIN).
// 기록 = 실제로 흐른 시간 + 벌점. 제한 시간도 이 기록으로 잰다.

import { TransitFareCard, trainFare } from './fares';
import { distanceMeters, offsetPoint, type LatLng } from './geo';
import { APPROACH_HINT_RADIUS_M, BOARDING_FACING_HALF_ANGLE_DEG, BOARDING_RADIUS_M, MAX_PINS, TRANSIT_PENALTY_SEC_PER_MIN, hasArrived, isFacing } from './rules';
import type { DataRoute, DataStop, Problem, TransitData } from './sampleData';

/** 방금 탄 대중교통 (화면 안내용) */
export type RideRecord = {
  at: number;
  routeName: string;
  fromName: string;
  toName: string;
  waitMin: number;
  rideMin: number;
  rideKm: number;
  fare: number;
  penaltySec: number;
};

export type Phase =
  | { kind: 'walking' }
  | { kind: 'exit_select'; stationId: string; fromRouteId?: string }
  | { kind: 'arrived'; at: number }
  | { kind: 'timeout'; at: number }
  | { kind: 'gave_up'; at: number }
  /** 멀티플레이: 같이 출발한 상대가 모두 나가거나 포기해서 이김 */
  | { kind: 'won_by_forfeit'; at: number };

export type EndedPhase = Extract<Phase, { at: number }>;
/** 판이 끝났는지 (도착·시간 종료·포기·상대 기권승) */
export const isOver = (phase: Phase): phase is EndedPhase =>
  phase.kind === 'arrived' || phase.kind === 'timeout' || phase.kind === 'gave_up' || phase.kind === 'won_by_forfeit';

export type LogEntry = { at: number; text: string };

export type GameState = {
  problem: Problem;
  startedAt: number;
  /** 대중교통 벌점 합 (초) */
  penaltySec: number;
  /** 대중교통으로 보낸 실제 시간 합 (분) — 게임 속 시계와 환승 시간 계산용 */
  transitMin: number;
  rides: RideRecord[];
  /** 걸은 거리 (m). 대중교통 순간이동·출구 선택은 넣지 않는다 */
  walkedM: number;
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
    startedAt: now,
    penaltySec: 0,
    walkedM: 0,
    transitMin: 0,
    rides: [],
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

/** 게임 속 시각 (자정부터 분): 걸은 시간은 그대로, 대중교통은 실제로 걸렸을 시간만큼 */
export function gameMinuteOfDay(state: GameState, now: number): number {
  return state.problem.startMinute + (now - state.startedAt) / 60_000 + state.transitMin;
}

/** 기록 (초) = 실제로 흐른 시간 + 대중교통 벌점 */
export function recordSeconds(state: GameState, now: number): number {
  const end = isOver(state.phase) ? state.phase.at : now;
  return (end - state.startedAt) / 1000 + state.penaltySec;
}

/** 제한 시간까지 남은 초 */
export function remainingSeconds(state: GameState, now: number): number {
  return state.problem.timeLimitSec - recordSeconds(state, now);
}

// ---------- 노선 탐색 ----------

// 정류장·노선이 수백 개라 ID로 바로 찾을 수 있게 색인을 만들어 둔다 (데이터 객체마다 한 번)
type Index = {
  stops: Map<string, DataStop>;
  routes: Map<string, DataRoute>;
  routesByStop: Map<string, DataRoute[]>;
  stationsByName: Map<string, DataStop[]>;
};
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
    const stationsByName = new Map<string, DataStop[]>();
    for (const s of data.stops) {
      if (s.kind !== 'subway_station') continue;
      if (!stationsByName.has(s.name)) stationsByName.set(s.name, []);
      stationsByName.get(s.name)!.push(s);
    }
    ix = {
      stops: new Map(data.stops.map((s) => [s.id, s])),
      routes: new Map(data.routes.map((r) => [r.id, r])),
      routesByStop,
      stationsByName,
    };
    indexes.set(data, ix);
  }
  return ix;
}
const stopById = (data: TransitData, id: string) => indexOf(data).stops.get(id);
const routeById = (data: TransitData, id: string) => indexOf(data).routes.get(id);

/** 같은 역으로 치는 거리: 서울역(지하철)과 서울역(기차)처럼 이름이 같고 이만큼 가까우면 안에서 갈아탈 수 있다 */
const SAME_STATION_M = 500;
/** 그 역과, 이름이 같고 가까운 다른 역(지하철·기차) */
export function linkedStations(data: TransitData, stationId: string): DataStop[] {
  const st = stopById(data, stationId);
  if (!st) return [];
  const same = indexOf(data).stationsByName.get(st.name) ?? [];
  return [st, ...same.filter((x) => x.id !== st.id && distanceMeters(x.position, st.position) <= SAME_STATION_M)];
}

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
  const near = data.stops.filter((s) => {
    const d = distanceMeters(position, s.position);
    // 역은 기차역처럼 탈 수 있는 거리가 따로 있을 때만 (지하철역은 출구로 탄다)
    return s.kind === 'subway_station' ? s.boardRadiusM !== undefined && d <= s.boardRadiusM : d <= BOARDING_RADIUS_M;
  });
  // 같은 역의 출구 여러 개가 가까이 있어도 노선은 한 번만 보여 준다
  const seenStations = new Set<string>();
  const options: BoardingOption[] = [];
  for (const entry of near) {
    if (entry.kind === 'bus_stop') {
      if (!seenStations.has(entry.id)) options.push(...optionsAt(entry, entry.id, data));
      seenStations.add(entry.id);
      continue;
    }
    // 지하철 출구·기차역 → 그 역과, 같은 이름의 붙어 있는 역(지하철↔기차)에서 타는 노선
    const stationId = entry.kind === 'subway_entrance' ? entry.parentId! : entry.id;
    for (const st of linkedStations(data, stationId)) {
      if (seenStations.has(st.id)) continue;
      seenStations.add(st.id);
      options.push(...optionsAt(entry, st.id, data));
    }
  }
  return options;
}

/**
 * 바라보는 쪽에 정류장·출구가 있는데 아직 탈 거리(BOARDING_RADIUS_M)가 아니면, 가장 가까운 것과 거리
 * (화면에 "조금 더 가까이" 안내를 띄우는 데 쓴다)
 */
export function approachHint(position: LatLng, heading: number, data: TransitData): { stop: DataStop; distanceM: number } | null {
  let best: { stop: DataStop; distanceM: number } | null = null;
  for (const s of data.stops) {
    if (s.kind === 'subway_station') continue;
    const d = distanceMeters(position, s.position);
    if (d > APPROACH_HINT_RADIUS_M || (best && d >= best.distanceM)) continue;
    if (!isFacing(position, heading, s.position, BOARDING_FACING_HALF_ANGLE_DEG)) continue;
    // 탈 노선이 있는 곳만 (출구는 역에 노선이 있어야)
    const boardId = s.kind === 'subway_entrance' ? s.parentId! : s.id;
    if (!indexOf(data).routesByStop.get(boardId)?.length) continue;
    best = { stop: s, distanceM: d };
  }
  return best && best.distanceM > BOARDING_RADIUS_M ? best : null;
}

/** 역 안에서 갈아탈 수 있는 노선 (내린 노선 제외) */
export function transferOptions(stationId: string, data: TransitData, exceptRouteId?: string): BoardingOption[] {
  return linkedStations(data, stationId)
    .flatMap((st) => optionsAt(st, st.id, data))
    .filter((o) => o.route.id !== exceptRouteId);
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

/** 화면에서 더블클릭한 지점(방위각, 거리)으로 이동 (키 없이 테스트할 때) */
export function walkToward(state: GameState, bearing: number, distanceM: number, now: number): GameState {
  if (state.phase.kind !== 'walking') return state;
  const heading = ((bearing % 360) + 360) % 360;
  const position = offsetPoint(state.position, heading, distanceM);
  return checkArrival({ ...state, heading, position, walkedM: state.walkedM + distanceM }, now);
}

/** 로드뷰가 실제로 이동한 위치를 반영 */
export function setPosition(state: GameState, position: LatLng, now: number): GameState {
  if (state.phase.kind !== 'walking') return state;
  const walkedM = state.walkedM + distanceMeters(state.position, position);
  return checkArrival({ ...state, position, walkedM }, now);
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

export type BoardResult = { ok: true; state: GameState; ride: RideRecord } | { ok: false; reason: string };

/** 타기: 바로 내릴 곳으로 순간이동하고, 걸렸을 시간만큼 벌점을 받는다 */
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
  // 대기 시간: 기록 데이터를 붙이기 전까지는 배차 간격의 절반
  const waitMin = route.headwayMin / 2;

  // 요금: 탈 때 기본요금, 내릴 때 거리 추가요금. 카드는 복사본으로 계산해서, 돈이 부족하면 원래 상태가 그대로 남게 한다
  const minute = gameMinuteOfDay(state, now);
  const card = state.card.clone();
  // 기차는 통합 환승과 따로: 거리 요금
  const fare =
    route.mode === 'train'
      ? trainFare(rideKm, route.fareKmWon ?? 100, route.minFareWon ?? 2600)
      : card.board(route.mode, minute + waitMin) + card.alight(rideKm, minute + waitMin + rideMin);
  if (fare > state.money) return { ok: false, reason: `돈이 부족해요 (요금 ${fare.toLocaleString()}원)` };

  const ids = orderedStops(route, choice.direction);
  const from = stopById(data, ids[choice.fromIndex])!;
  const dest = stopById(data, ids[choice.toIndex])!;
  const penaltySec = Math.round((waitMin + rideMin) * TRANSIT_PENALTY_SEC_PER_MIN * 10) / 10;
  const ride: RideRecord = { at: now, routeName: route.name, fromName: from.name, toName: dest.name, waitMin, rideMin, rideKm, fare, penaltySec };

  const moved: GameState = {
    ...state,
    card,
    money: state.money - fare,
    position: dest.position,
    penaltySec: Math.round((state.penaltySec + penaltySec) * 10) / 10,
    transitMin: state.transitMin + waitMin + rideMin,
    rides: [...state.rides, ride],
    phase: dest.kind === 'subway_station' ? { kind: 'exit_select', stationId: dest.id, fromRouteId: route.id } : { kind: 'walking' },
    fares: fare > 0 ? [...state.fares, { at: now, label: `${route.name} ${from.name}→${dest.name}`, amount: fare }] : state.fares,
    log: [...state.log, { at: now, text: `${route.name} ${from.name} → ${dest.name} (대기 ${waitMin}분 + 이동 ${rideMin}분, 벌점 +${penaltySec}초)` }],
  };
  return { ok: true, state: checkTimeout(checkArrival(moved, now), now), ride };
}

/** 시간 흐름 처리: 제한 시간 */
export function tick(state: GameState, _data: TransitData, now: number): GameState {
  return checkTimeout(state, now);
}

function checkTimeout(state: GameState, now: number): GameState {
  if (isOver(state.phase)) return state;
  if (remainingSeconds(state, now) > 0) return state;
  // 벌점 때문에 제한 시간을 넘긴 경우도 끝나는 시각은 '지금'
  return { ...state, phase: { kind: 'timeout', at: now }, log: [...state.log, { at: now, text: '시간 종료' }] };
}

/** 끝난 판의 지표 (결과 화면·멀티플레이 순위용) */
export function finishSummary(state: GameState) {
  const ph = state.phase;
  const at = isOver(ph) ? ph.at : Date.now();
  const r1 = (x: number) => Math.round(x * 10) / 10;
  return {
    arrived: ph.kind === 'arrived',
    gaveUp: ph.kind === 'gave_up',
    wonByForfeit: ph.kind === 'won_by_forfeit',
    recordSec: r1(recordSeconds(state, at)),
    realSec: r1((at - state.startedAt) / 1000),
    penaltySec: r1(state.penaltySec),
    remainingM: Math.round(distanceMeters(state.position, state.problem.destination)),
    money: state.money,
    fareSpent: state.problem.budget - state.money,
    rides: state.rides.length,
    routes: state.rides.map((r) => r.routeName),
    walkedM: Math.round(state.walkedM),
  };
}

/** 포기: 그 자리에서 '도착 못 함'으로 끝낸다 */
export function giveUp(state: GameState, now: number): GameState {
  if (isOver(state.phase)) return state;
  return { ...state, phase: { kind: 'gave_up', at: now }, log: [...state.log, { at: now, text: '항복' }] };
}

/** 멀티플레이: 같이 출발한 상대가 모두 나가거나 포기하면, 아직 달리는 나는 그 자리에서 이긴다 */
export function winByForfeit(state: GameState, now: number): GameState {
  if (isOver(state.phase)) return state;
  return {
    ...state,
    phase: { kind: 'won_by_forfeit', at: now },
    log: [...state.log, { at: now, text: '상대가 모두 나가거나 항복해서 승리' }],
  };
}

/** 역에서 나갈 수 있는 곳: 그 역과 같은 이름의 붙어 있는 역들의 출구 (출구가 하나도 없으면 빈 목록: 역 앞으로 나간다) */
export function exitsOf(data: TransitData, stationId: string): DataStop[] {
  const ids = new Set(linkedStations(data, stationId).map((s) => s.id));
  const seen = new Set<string>();
  // 지하철 지역과 기차 지역이 같은 출구를 따로 갖고 있을 수 있어 번호가 같으면 하나만
  return data.stops.filter((s) => s.parentId && ids.has(s.parentId) && !seen.has(s.exitNo ?? s.id) && (seen.add(s.exitNo ?? s.id), true));
}

export function chooseExit(state: GameState, data: TransitData, exitId: string, now: number): GameState {
  if (state.phase.kind !== 'exit_select') return state;
  const exit = stopById(data, exitId);
  if (!exit) return state;
  // 출구가 없는 역은 역 자체(exitId = 역 id)로 나간다
  const label = exit.kind === 'subway_station' ? `${exit.name}역 앞으로` : `${exit.name}로`;
  return checkArrival(
    {
      ...state,
      position: exit.position,
      phase: { kind: 'walking' },
      log: [...state.log, { at: now, text: `${label} 나옴` }],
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
