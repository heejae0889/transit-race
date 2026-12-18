'use client';

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import ChatPanel, { type ChatLine } from './ChatPanel';
import {
  addPin,
  approachHint,
  board,
  boardingOptions,
  chooseExit,
  clearPins,
  createGame,
  exitsOf,
  linkedStations,
  finishSummary,
  nearDestination,
  gameMinuteOfDay,
  giveUp,
  isOver,
  winByForfeit,
  recordSeconds,
  setHeading,
  setPosition,
  tick,
  transferOptions,
  walkToward,
  type BoardingOption,
  type GameState,
  type RideRecord,
} from '@/game/engine';
import { distanceMeters, type LatLng } from '@/game/geo';
import { BOARDING_FACING_HALF_ANGLE_DEG, isFacing } from '@/game/rules';
import type { DataStop } from '@/game/sampleData';
import type { ChatMsg, PlayerResult } from '@/multiplayer/room';
import type { RegionData } from '@/game/data/region';
import type { Round } from '@/game/data/rounds';
import { RegionDataContext, useRegionData } from './RegionDataProvider';
import { useLiveData } from './useLiveData';
import CompassBar from './CompassBar';
import MockStreetView from './MockStreetView';
import BigMap from './BigMap';
import BoardingPanel from './BoardingPanel';
import Radar from './Radar';
import type { MapMarker } from './MiniMap';
import { KAKAO_JS_KEY } from './kakao';
import MultiResult from './MultiResult';

// 브라우저 전용 라이브러리(카카오 SDK)는 서버 렌더링에서 뺀다
const KakaoRoadview = dynamic(() => import('./KakaoRoadview'), { ssr: false });

// 정류장·역·출구 마커. 정류장이 수천 개라 내 주변 것만 지도에 올린다.
function stopMarker(s: DataStop, exitKind: 'exit' | 'exitDot', data: RegionData): MapMarker {
  if (s.kind === 'subway_entrance')
    return { id: s.id, position: s.position, kind: exitKind, badge: exitKind === 'exit' ? s.exitNo : undefined, label: s.name };
  if (s.kind === 'bus_stop')
    return { id: s.id, position: s.position, kind: 'bus', label: s.arsId ? `${s.name} (${s.arsId})` : s.name };
  // 서울역처럼 지하철역과 기차역이 붙어 있으면 어느 쪽을 눌러도 모든 노선을 보여 준다
  const lines = [...new Set(linkedStations(data, s.id).flatMap((x) => x.lines ?? []))];
  const label = lines.length ? `${s.name}역 (${lines.join('·')})` : `${s.name}역`;
  // 기차역(탈 수 있는 거리가 따로 있는 역)은 빨강: KTX·SRT·ITX가 서면 크게
  if (s.boardRadiusM !== undefined) return { id: s.id, position: s.position, kind: s.lines?.some((l) => /KTX|SRT|ITX/.test(l)) ? 'express' : 'train', label };
  return { id: s.id, position: s.position, kind: 'subway', label };
}
// 지역 데이터마다 한 번만 만든다
const markerCache = new WeakMap<RegionData, { radar: MapMarker[]; big: MapMarker[] }>();
function allMarkers(data: RegionData) {
  let m = markerCache.get(data);
  if (!m) {
    m = { radar: data.stops.map((s) => stopMarker(s, 'exitDot', data)), big: data.stops.map((s) => stopMarker(s, 'exit', data)) };
    markerCache.set(data, m);
  }
  return m;
}
/** 위치를 약 50m 단위로 묶어, 조금 움직일 때마다 마커를 다시 고르지 않게 한다 */
const cellOf = (p: LatLng) => `${Math.round(p.lat * 2000)}:${Math.round(p.lng * 2000)}`;
function nearbyMarkers(all: MapMarker[], center: LatLng, radiusM: number, keep?: (m: MapMarker) => boolean) {
  return all.filter((m) => keep?.(m) || distanceMeters(center, m.position) <= radiusM);
}
/** 순위표 한 줄 (멀티플레이 결과 화면) */
export type RankRow = {
  id: string;
  name: string;
  me: boolean;
  state: 'arrived' | 'dnf' | 'running' | 'left';
  rank?: number; // 끝난 사람만 (달리는 중이면 없음)
  result?: PlayerResult;
};

/** 멀티플레이 방에서 한 판: 방장이 정한 문제와 출발 시각으로 모두 같이 시작한다 */
export type RoomProps = {
  roundNo: number;
  seed: number;
  startAt: number;
  isHost: boolean;
  rows: RankRow[];
  onFinish: (r: PlayerResult) => void;
  onNextRound: () => void;
  nextRoundBusy: boolean;
  /** 랜덤 매칭으로 모인 방 ("한 판 더"는 새로 매칭) */
  matchRoom: boolean;
  /** 같이 출발한 상대가 모두 나가거나 포기함 → 아직 달리는 나는 바로 이긴다 */
  autoWin: boolean;
  /** 아직 달리는 상대들의 실시간 위치 */
  opponents: { id: string; name: string; position: LatLng }[];
  /** 내 위치를 방에 알린다 */
  onPosition: (lat: number, lng: number) => void;
  myId: string;
  chat: ChatMsg[];
  /** 채팅 보내기 (system이면 "○○님이 …" 알림) */
  onChat: (text: string, system?: boolean) => void;
};

/**
 * 한 판의 게임 화면. 문제와 주변 데이터(round)는 바깥에서 받아 온다
 * (연습하기: PracticeGame 이 로드뷰까지 확인한 문제 / 멀티플레이: 방장이 고른 문제)
 */
export default function GameClient({ round, room, onNewGame }: { round: Round; room?: RoomProps; onNewGame?: () => void }) {
  // 이 화면이 그려질 때 출발 (멀티플레이는 방의 출발 시각)
  const [state, setState] = useState<GameState | null>(() => createGame(round.problem, room ? room.startAt : Date.now()));
  const problem = (state as GameState).problem;
  // 출발지·도착지 둘레 + 기차. 다른 곳으로 가면 그 둘레를 더 받는다
  const data = useLiveData(round, state?.position ?? problem.start);
  const useKakao = Boolean(KAKAO_JS_KEY);
  const ready = true;
  const [notice, setNotice] = useState<string | null>(null);
  const [lastRide, setLastRide] = useState<RideRecord | null>(null);
  const [mapOpen, setMapOpen] = useState(false);

  const restartNew = useCallback(() => onNewGame?.(), [onNewGame]);


  // 멀티플레이: 끝나면 한 번 결과를 방에 알린다
  const reported = useRef(false);
  const onFinish = room?.onFinish;
  useEffect(() => {
    if (!onFinish || reported.current || !state) return;
    const ph = state.phase;
    if (!isOver(ph)) return;
    reported.current = true;
    onFinish(finishSummary(state));
  }, [state, onFinish]);

  // 멀티플레이 자동 승리 여부는 아래 타이머가 읽는다
  const autoWinRef = useRef(false);
  useEffect(() => {
    autoWinRef.current = Boolean(room?.autoWin);
  }, [room?.autoWin]);

  // 시간 종료·자동 승리 처리. tick은 바뀐 게 없으면 같은 상태를 돌려주므로 화면을 다시 그리지 않는다.
  useEffect(() => {
    const id = setInterval(
      () =>
        setState((s) => {
          if (!s) return s;
          const now = Date.now();
          // 자동 승리는 출발한 뒤에만 (카운트다운 중에는 아님)
          return autoWinRef.current && now >= s.startedAt ? winByForfeit(s, now) : tick(s, data, now);
        }),
      100,
    );
    return () => clearInterval(id);
  }, [data]);

  // ---- 변하지 않는 콜백 (자식 컴포넌트가 불필요하게 다시 그려지지 않도록) ----
  const onMoved = useCallback((pos: LatLng) => setState((s) => (s ? setPosition(s, pos, Date.now()) : s)), []);
  const onPan = useCallback((pan: number) => setState((s) => (s ? setHeading(s, pan) : s)), []);
  const onMockMove = useCallback(
    (bearing: number, distance: number) => setState((s) => (s ? walkToward(s, bearing, distance, Date.now()) : s)),
    [],
  );
  const onPick = useCallback((pos: LatLng) => setState((s) => (s ? addPin(s, pos) : s)), []);
  const onClearPins = useCallback(() => setState((s) => (s ? clearPins(s) : s)), []);
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  // 멀티플레이: 내 위치가 바뀌면 방에 알리고, 놓친 사람을 위해 4초마다 한 번씩 다시 알린다
  const onPosition = room?.onPosition;
  const myLat = state?.position.lat;
  const myLng = state?.position.lng;
  useEffect(() => {
    if (onPosition && myLat !== undefined && myLng !== undefined) onPosition(myLat, myLng);
  }, [onPosition, myLat, myLng]);
  useEffect(() => {
    if (!onPosition) return;
    const id = setInterval(() => {
      const s = stateRef.current;
      if (s && !isOver(s.phase)) onPosition(s.position.lat, s.position.lng);
    }, 4000);
    return () => clearInterval(id);
  }, [onPosition]);
  const onBoard = useCallback((o: BoardingOption, toIndex: number) => {
    const s = stateRef.current;
    if (!s) return;
    const r = board(s, data, { routeId: o.route.id, direction: o.direction, fromIndex: o.fromIndex, toIndex }, Date.now());
    if (r.ok) {
      setState(r.state);
      setLastRide(r.ride);
    } else setNotice(r.reason);
  }, [data]);

  // Tab: 큰 지도 열기/닫기, Esc: 닫기
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target;
      if (t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA') && e.key !== 'Tab') return;
      if (e.key === 'Tab') {
        e.preventDefault();
        setMapOpen((o) => !o);
      } else if (e.key === 'Escape') {
        setMapOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!lastRide) return;
    const id = setTimeout(() => setLastRide(null), 4000);
    return () => clearTimeout(id);
  }, [lastRide]);
  // 채팅: 방 채팅 + 나에게만 보이는 줄(혼자 하기 채팅, 명령어 안내)
  const [localLines, setLocalLines] = useState<ChatLine[]>([]);
  const addLocal = useCallback((line: Omit<ChatLine, 'id' | 'at'>) => {
    const at = Date.now();
    setLocalLines((prev) => [...prev, { ...line, at, id: `local-${at}-${prev.length}` }].slice(-50));
  }, []);
  const roomChat = room?.chat;
  const myId = room?.myId;
  const chatLines = useMemo(() => {
    const fromRoom: ChatLine[] = (roomChat ?? []).map((m) => ({
      id: m.id,
      at: m.at,
      text: m.text,
      name: m.name,
      mine: m.from === myId,
      system: m.system,
    }));
    return [...fromRoom, ...localLines].sort((a, b) => a.at - b.at);
  }, [roomChat, myId, localLines]);
  const sendChat = room?.onChat;
  const onChatSubmit = useCallback(
    (text: string) => {
      if (text.startsWith('/')) {
        const cmd = text.slice(1).trim().toLowerCase();
        if (SURRENDER_COMMANDS.has(cmd)) {
          const s = stateRef.current;
          if (!s || isOver(s.phase)) addLocal({ hint: true, text: '이미 끝난 판이에요.' });
          else setState(giveUp(s, Date.now()));
        } else addLocal({ hint: true, text: '사용할 수 없는 명령어입니다.' });
        return;
      }
      if (sendChat) sendChat(text);
      else addLocal({ mine: true, name: '나', text });
    },
    [sendChat, addLocal],
  );

  useEffect(() => {
    if (!notice) return;
    const id = setTimeout(() => setNotice(null), 2500);
    return () => clearTimeout(id);
  }, [notice]);

  const position = state?.position ?? problem.start;
  const startDistance = useMemo(() => distanceMeters(problem.start, problem.destination), [problem]);
  const destMarker: MapMarker = useMemo(
    () => ({ id: 'dest', position: problem.destination, kind: 'destination', label: `도착지 · ${problem.destinationName}` }),
    [problem],
  );
  const pins = state?.pins;
  const phaseKind = state?.phase.kind;

  // 가까운 정류장·출구의 노선 (위치가 바뀔 때만 계산)
  const nearOptions = useMemo(
    () => (phaseKind === 'walking' ? boardingOptions(position, data) : []),
    [phaseKind, position, data],
  );
  // 그중 지금 바라보는 쪽에 있는 것만 카드로 보여 준다
  const facingKey = nearOptions
    // 기차역처럼 큰 역은 근처에만 오면 된다 (역 좌표가 건물 안이라 바라볼 곳이 마땅치 않다)
    .filter((o) => o.stop.boardRadiusM !== undefined || isFacing(position, state?.heading ?? 0, o.stop.position, BOARDING_FACING_HALF_ANGLE_DEG))
    .map((o) => `${o.route.id}:${o.direction}:${o.stop.id}`)
    .join('|');
  // 바라보는 쪽에 정류장이 있는데 아직 멀면 "조금 더 가까이" (방향은 5° 단위로 묶어 계산을 줄인다)
  const headingBucket = Math.round((state?.heading ?? 0) / 5) * 5;
  const hint = useMemo(
    () => (phaseKind === 'walking' ? approachHint(position, headingBucket, data) : null),
    [phaseKind, position, headingBucket, data],
  );
  const options = useMemo(
    () => nearOptions.filter((o) => facingKey.split('|').includes(`${o.route.id}:${o.direction}:${o.stop.id}`)),
    [nearOptions, facingKey],
  );

  const heading = state?.heading ?? 0;
  // 미니맵: GTA식 흰 화살표 / 큰 지도: 지도 앱식 부채꼴
  // 미니맵: 역·정류장은 지도 마커로, 도착지·핑은 범위 밖이면 테두리에 붙는 표시로 그린다
  const cell = cellOf(position);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- 50m 칸이 바뀔 때만 다시 고른다
  const radarStops = useMemo(() => nearbyMarkers(allMarkers(data).radar, position, 500), [cell, data]);
  // 큰 지도: 주변 1.5km의 정류장·출구 + 지하철역은 전부
  const bigStops = useMemo(
    () => nearbyMarkers(allMarkers(data).big, position, 1500, (m) => m.kind === 'subway' || m.kind === 'train' || m.kind === 'express'),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cell, data],
  );
  const radarMarkers: MapMarker[] = useMemo(
    () => [...radarStops, { id: 'me', position, kind: 'me', heading, variant: 'arrow' }],
    [radarStops, position, heading],
  );
  const opponents = room?.opponents;
  const radarTargets = useMemo(
    () => [
      { id: 'dest', position: problem.destination, kind: 'destination' as const },
      ...(pins ?? []).map((p, i) => ({ id: `pin-${i}`, position: p, kind: 'pin' as const })),
      ...(opponents ?? []).map((o) => ({ id: `opp-${o.id}`, position: o.position, kind: 'opponent' as const })),
    ],
    [pins, problem.destination, opponents],
  );
  const progressOf = (p: LatLng) => Math.max(0, 1 - distanceMeters(p, problem.destination) / startDistance);
  const progress = progressOf(position);
  const othersProgress = opponents?.map((o) => progressOf(o.position));
  const fmtDist = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1)}km` : `${Math.round(m)}m`);
  const bigMapMarkers: MapMarker[] = useMemo(
    () => [
      ...bigStops,
      { ...destMarker, label: `${destMarker.label} · ${fmtDist(distanceMeters(position, problem.destination))}` },
      ...(pins ?? []).map((p, i) => ({
        id: `pin-${i}`,
        position: p,
        kind: 'pin' as const,
        label: `핑 · ${fmtDist(distanceMeters(position, p))}`,
      })),
      ...(opponents ?? []).map((o) => ({
        id: `opp-${o.id}`,
        position: o.position,
        kind: 'opponent' as const,
        label: `${o.name} · 나와 ${fmtDist(distanceMeters(position, o.position))} · 도착지까지 ${fmtDist(distanceMeters(o.position, problem.destination))}`,
      })),
      { id: 'me', position, kind: 'me', heading, variant: 'cone', label: '내 위치' },
    ],
    [bigStops, destMarker, pins, position, heading, problem.destination, opponents],
  );

  // 나침반·로드뷰에 띄울 표시 (핑이 바뀔 때만 새로 만든다)
  const targets = useMemo(
    () => [
      { id: 'dest', position: problem.destination, label: '도착지', color: '#facc15' },
      ...(pins ?? []).map((p, i) => ({ id: `pin-${i}`, position: p, label: '핑', color: '#c084fc' })),
    ],
    [pins, problem.destination],
  );

  if (!state) return <div className="flex h-screen items-center justify-center bg-black text-white">불러오는 중…</div>;

  const ended = isOver(state.phase);
  // 남은 시간 막대는 벌점만큼 미리 줄어 있다: 시작 시각을 벌점만큼 앞당겨 넘긴다
  const timerStart = state.startedAt - state.penaltySec * 1000;

  return (
    <RegionDataContext.Provider value={data}>
    <div className="relative h-screen w-screen overflow-hidden bg-black text-white">
      {/* 메인 화면: 걷기 = 로드뷰, 탑승 중 = 지도 */}
      <div className="absolute inset-0">
        {useKakao ? (
          <KakaoRoadview position={state.position} onMoved={onMoved} onPan={onPan} />
        ) : (
          <MockStreetView
            position={state.position}
            heading={state.heading}
            destination={problem.destination}
            onMove={onMockMove}
            onLook={onPan}
          />
        )}
      </div>

      {/* 맨 위: 얇은 나침반 */}
      {(
        <div className="pointer-events-none absolute inset-x-0 top-0 z-10">
          <CompassBar position={state.position} heading={state.heading} targets={targets} />
        </div>
      )}

      {/* 도착지 근처: 바라보면 끝난다는 안내 */}
      {nearDestination(state) && (
        <div className="pointer-events-none absolute left-1/2 top-10 z-20 -translate-x-1/2 rounded-full bg-black/70 px-4 py-1.5 text-sm text-yellow-300 backdrop-blur">
          도착지 근처예요 · 도착지 쪽을 바라보세요
        </div>
      )}

      {/* 왼쪽 아래: GTA식 미니맵 + 남은 시간·돈 */}
      <div className="absolute bottom-4 left-4 z-20">
        {state.penaltySec > 0 && (
          <p className="mb-1 text-[11px] text-white/80 [text-shadow:0_1px_2px_#000]">대중교통 벌점 +{state.penaltySec}초 (남은 시간에 반영됨)</p>
        )}
        <Radar
          position={state.position}
          heading={state.heading}
          markers={radarMarkers}
          targets={radarTargets}
          progress={progress}
          others={othersProgress}
          timerStart={timerStart}
          timerLimitSec={state.problem.timeLimitSec}
          timerEnd={ended ? (state.phase as { at: number }).at : null}
          money={state.money}
          budget={state.problem.budget}
        />
      </div>


      {/* 방금 탄 대중교통 */}
      {lastRide && (
        <div className="pointer-events-none absolute left-1/2 top-20 z-30 -translate-x-1/2 rounded-xl bg-black/75 px-5 py-3 text-center backdrop-blur">
          <p className="text-sm font-semibold">
            {lastRide.routeName} · {lastRide.fromName} → {lastRide.toName}
          </p>
          <p className="mt-0.5 text-xs text-white/70">
            실제로는 대기 {lastRide.waitMin}분 + 이동 {lastRide.rideMin}분 · 요금 {lastRide.fare.toLocaleString()}원 ·{' '}
            <span className="text-amber-300">벌점 +{lastRide.penaltySec}초</span>
          </p>
        </div>
      )}

      {/* 오른쪽 아래: 채팅 (/항복 으로 항복) */}
      {!ended && ready && (
        <ChatPanel
          lines={chatLines}
          onSubmit={onChatSubmit}
        />
      )}

      {/* 아래 가운데: 정류장·역 근처에서 탑승 카드 */}
      {state.phase.kind === 'walking' && options.length > 0 && !mapOpen && (
        <div className="absolute bottom-6 left-1/2 z-20 -translate-x-1/2">
          <BoardingPanel options={options} onBoard={onBoard} />
        </div>
      )}

      {state.phase.kind === 'walking' && options.length === 0 && hint && !mapOpen && (
        <div className="pointer-events-none absolute bottom-8 left-1/2 z-20 -translate-x-1/2 rounded-full bg-black/70 px-4 py-2 text-sm backdrop-blur">
          <span className="font-semibold">{hint.stop.name}</span>
          <span className="text-white/70"> · {Math.round(hint.distanceM)}m 앞 · 조금 더 가까이 가면 탈 수 있어요</span>
        </div>
      )}

      {/* Tab: 큰 지도 */}
      {mapOpen && (
        <BigMap
          center={state.position}
          markers={bigMapMarkers}
          onPick={onPick}
          onClearPins={onClearPins}
          hasPin={state.pins.length > 0}
        />
      )}

      {notice && (
        <div className="absolute left-1/2 top-32 z-30 -translate-x-1/2 rounded-lg bg-rose-600 px-4 py-2 text-sm">{notice}</div>
      )}

      {/* 출구 선택 */}
      {state.phase.kind === 'exit_select' && (
        <Modal title="어느 출구로 나갈까요?">
          <TransferList stationId={state.phase.stationId} fromRouteId={state.phase.fromRouteId} onBoard={onBoard} />
          <div className="grid grid-cols-4 gap-2">
            {exitsOf(data, state.phase.stationId).length === 0 && (
              <button
                onClick={() => setState((s) => (s && s.phase.kind === 'exit_select' ? chooseExit(s, data, s.phase.stationId, Date.now()) : s))}
                className="col-span-4 rounded-lg bg-neutral-800 px-3 py-3 font-semibold hover:bg-green-700"
              >
                역 앞으로 나가기
              </button>
            )}
            {exitsOf(data, state.phase.stationId).map((x) => (
              <button
                key={x.id}
                title={x.name}
                onClick={() => setState((s) => (s ? chooseExit(s, data, x.id, Date.now()) : s))}
                className="rounded-lg bg-neutral-800 px-3 py-3 font-semibold hover:bg-green-700"
              >
                {x.exitNo}번
              </button>
            ))}
          </div>
          <p className="mt-3 text-xs text-neutral-400">Tab을 누르면 지도에서 출구 위치를 볼 수 있어요.</p>
        </Modal>
      )}

      {/* 결과 */}
      {ended &&
        (room ? (
          <MultiResult state={state} rows={room.rows} isHost={room.isHost} onNextRound={room.onNextRound} busy={room.nextRoundBusy} matchRoom={room.matchRoom} />
        ) : (
          <ResultModal state={state} onNew={restartNew} />
        ))}
    </div>
    </RegionDataContext.Provider>
  );
}

const fmtClock = (minuteOfDay: number) => {
  const m = Math.floor(minuteOfDay) % (24 * 60);
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

/** 항복 명령어 (/항복). 한글 자판을 영어로 친 것(gkdqhr = 항복, vhrl = 포기)도 받는다 */
const SURRENDER_COMMANDS = new Set(['항복', 'gkdqhr', '포기', 'vhrl', 'gg', 'ff', 'surrender', 'giveup']);

/** 결과: 기록 = 실제 시간 + 대중교통 벌점. 도착 못 했으면 남은 거리 */
function ResultModal({ state, onNew }: { state: GameState; onNew: () => void }) {
  if (!isOver(state.phase)) return null;
  const at = state.phase.at;
  const real = (at - state.startedAt) / 1000;
  const arrived = state.phase.kind === 'arrived';
  const left = distanceMeters(state.position, state.problem.destination);
  const title = arrived ? '도착!' : state.phase.kind === 'timeout' ? '시간 종료 · 도착 못 함' : '항복 · 도착 못 함';
  return (
    <Modal title={title}>
      <p className="-mt-2 mb-3 text-sm text-neutral-400">{state.problem.title}</p>
      {arrived ? (
        <p className="mb-2 text-3xl font-bold">{recordSeconds(state, at).toFixed(1)}초</p>
      ) : (
        <p className="mb-2 text-lg">
          도착지까지 <b>{left >= 1000 ? `${(left / 1000).toFixed(1)}km` : `${Math.round(left)}m`}</b> 남음
        </p>
      )}
      <p className="text-sm text-neutral-300">
        실제 {real.toFixed(1)}초 + 대중교통 벌점 {state.penaltySec}초{arrived ? '' : ` = ${recordSeconds(state, at).toFixed(1)}초`}
      </p>
      <p className="mb-1 text-sm text-neutral-300">
        대중교통 {state.rides.length}번 · 게임 속 시각 {fmtClock(state.problem.startMinute)} → {fmtClock(gameMinuteOfDay(state, at))}
      </p>
      <p className="mb-4 text-sm text-neutral-300">남은 돈 {state.money.toLocaleString()}원</p>
      <ol className="mb-4 max-h-48 list-decimal overflow-y-auto pl-5 text-sm text-neutral-300">
        {state.log.map((l, i) => (
          <li key={i}>{l.text}</li>
        ))}
      </ol>
      <div className="flex gap-2">
        <Link href="/" className="flex-1 rounded-lg bg-neutral-700 py-3 text-center font-semibold hover:bg-neutral-600">
          메인 화면으로
        </Link>
        <button onClick={onNew} className="flex-1 rounded-lg bg-sky-600 py-3 font-semibold hover:bg-sky-500">
          다시 하기
        </button>
      </div>
      {state.problem.seed !== undefined && <p className="mt-1 text-center text-[11px] text-neutral-500">문제 번호 {state.problem.seed}</p>}
    </Modal>
  );
}

/** 역에서 내렸을 때: 밖으로 나가지 않고 갈아탈 수 있는 노선 */
const TransferList = memo(function TransferList({
  stationId,
  fromRouteId,
  onBoard,
}: {
  stationId: string;
  fromRouteId?: string;
  onBoard: (o: BoardingOption, toIndex: number) => void;
}) {
  const data = useRegionData();
  const opts = useMemo(() => transferOptions(stationId, data, fromRouteId), [stationId, fromRouteId, data]);
  if (!opts.length) return null;
  return (
    <div className="mb-4">
      <BoardingPanel options={opts} onBoard={onBoard} title="갈아탈 수 있어요" embedded />
    </div>
  );
});

function Modal({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/60">
      <div className="w-[min(420px,90vw)] rounded-2xl bg-neutral-900 p-6 shadow-2xl">
        <h2 className="mb-4 text-xl font-bold">{title}</h2>
        {children}
      </div>
    </div>
  );
}
