'use client';

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { gameClockLabel } from '@/game/clock';
import {
  addPin,
  board,
  boardingOptions,
  chooseExit,
  clearPins,
  createGame,
  elapsedSeconds,
  exitsOf,
  orderedStops,
  ridePosition,
  setHeading,
  setPosition,
  tick,
  walkToward,
  type BoardingOption,
  type GameState,
  type Ride,
} from '@/game/engine';
import type { LatLng } from '@/game/geo';
import { SAMPLE_DATA, SAMPLE_PROBLEM } from '@/game/sampleData';
import CompassBar from './CompassBar';
import MockStreetView from './MockStreetView';
import PhonePanel, { type ChatLine } from './PhonePanel';
import type { MapMarker } from './MiniMap';
import { KAKAO_JS_KEY } from './kakao';

// 브라우저 전용 라이브러리(카카오 SDK, MapLibre)는 서버 렌더링에서 뺀다
const KakaoRoadview = dynamic(() => import('./KakaoRoadview'), { ssr: false });
const MiniMap = dynamic(() => import('./MiniMap'), { ssr: false });

const data = SAMPLE_DATA;
const problem = SAMPLE_PROBLEM;

// 정류장·역·도착지 마커는 판 내내 바뀌지 않으므로 한 번만 만든다
const STATIC_MARKERS: MapMarker[] = [
  ...data.stops
    .filter((s) => s.kind !== 'subway_entrance')
    .map((s) => ({
      id: s.id,
      position: s.position,
      kind: s.kind === 'bus_stop' ? ('bus' as const) : ('subway' as const),
      label: s.name,
    })),
  { id: 'dest', position: problem.destination, kind: 'destination', label: problem.destinationName },
];

/** 일정 간격으로 현재 시각을 돌려준다. 이 훅을 쓰는 작은 컴포넌트만 다시 그려진다. */
function useNow(intervalMs: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

export default function GameClient() {
  const [state, setState] = useState<GameState | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [chat, setChat] = useState<ChatLine[]>([
    { id: 0, from: 'system', text: '상대와 연결되면 여기서 채팅해요. (실시간 대전은 다음 단계)' },
  ]);
  const chatId = useRef(1);
  const useKakao = Boolean(KAKAO_JS_KEY);

  const start = useCallback(() => setState(createGame(problem, Date.now())), []);

  useEffect(() => {
    start();
  }, [start]);

  // 하차·시간 종료 처리. tick은 바뀐 게 없으면 같은 상태를 돌려주므로 화면을 다시 그리지 않는다.
  useEffect(() => {
    const id = setInterval(() => setState((s) => (s ? tick(s, data, Date.now()) : s)), 100);
    return () => clearInterval(id);
  }, []);

  // ---- 변하지 않는 콜백 (자식 컴포넌트가 불필요하게 다시 그려지지 않도록) ----
  const onMoved = useCallback((pos: LatLng) => setState((s) => (s ? setPosition(s, pos, Date.now()) : s)), []);
  const onPan = useCallback((pan: number) => setState((s) => (s ? setHeading(s, pan) : s)), []);
  const onMockMove = useCallback(
    (bearing: number, distance: number) => setState((s) => (s ? walkToward(s, bearing, distance, Date.now()) : s)),
    [],
  );
  const onPick = useCallback((pos: LatLng) => setState((s) => (s ? addPin(s, pos) : s)), []);
  const onClearPins = useCallback(() => setState((s) => (s ? clearPins(s) : s)), []);
  const onSend = useCallback((text: string) => setChat((c) => [...c, { id: chatId.current++, from: 'me', text }]), []);
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);
  const onBoard = useCallback((o: BoardingOption, toIndex: number) => {
    const s = stateRef.current;
    if (!s) return;
    const r = board(s, data, { routeId: o.route.id, direction: o.direction, fromIndex: o.fromIndex, toIndex }, Date.now());
    if (r.ok) setState(r.state);
    else setNotice(r.reason);
  }, []);

  useEffect(() => {
    if (!notice) return;
    const id = setTimeout(() => setNotice(null), 2500);
    return () => clearTimeout(id);
  }, [notice]);

  const position = state?.position ?? problem.start;
  const pins = state?.pins;
  const phaseKind = state?.phase.kind;

  const options = useMemo(
    () => (phaseKind === 'walking' ? boardingOptions(position, data) : []),
    [phaseKind, position],
  );

  const pinMarkers = useMemo(
    () => (pins ?? []).map((p, i) => ({ id: `pin-${i}`, position: p, kind: 'pin' as const })),
    [pins],
  );
  const phoneMarkers: MapMarker[] = useMemo(
    () => [...STATIC_MARKERS, ...pinMarkers, { id: 'me', position, kind: 'me' }],
    [pinMarkers, position],
  );

  // 나침반·로드뷰에 띄울 표시 (핑이 바뀔 때만 새로 만든다)
  const targets = useMemo(
    () => [
      { id: 'dest', position: problem.destination, label: '도착지', color: '#facc15' },
      ...(pins ?? []).map((p, i) => ({ id: `pin-${i}`, position: p, label: `핑 ${i + 1}`, color: '#c084fc' })),
    ],
    [pins],
  );

  if (!state) return <div className="flex h-screen items-center justify-center bg-black text-white">불러오는 중…</div>;

  const ride = state.phase.kind === 'riding' ? state.phase.ride : null;

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-black text-white">
      {/* 메인 화면: 걷기 = 로드뷰, 탑승 중 = 지도 */}
      <div className="absolute inset-0">
        {ride ? (
          <RideView ride={ride} pinMarkers={pinMarkers} ratio={state.ratio} />
        ) : useKakao ? (
          <KakaoRoadview position={state.position} markers={targets} onMoved={onMoved} onPan={onPan} />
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

      {/* 위쪽: 상태 바 + 나침반 */}
      <div className="pointer-events-none absolute inset-x-0 top-3 z-10 flex flex-col items-center gap-2">
        <StatusBar state={state} />
        {!ride && <CompassBar position={state.position} heading={state.heading} targets={targets} />}
      </div>

      {/* 이동 안내 */}
      {state.phase.kind === 'walking' && (
        <div className="pointer-events-none absolute bottom-6 left-6 z-10 rounded-lg bg-black/60 px-4 py-2 text-sm">
          가고 싶은 곳을 더블클릭하면 그 지점으로 이동 · 드래그해서 둘러보기
        </div>
      )}

      {/* 오른쪽: 휴대폰 */}
      <div className="absolute bottom-4 right-4 z-20 h-[calc(50vh-1rem)] min-h-[360px] w-[300px]">
        <PhonePanel
          center={state.position}
          markers={phoneMarkers}
          onPick={onPick}
          onClearPins={onClearPins}
          pinCount={state.pins.length}
          options={options}
          onBoard={onBoard}
          canBoard={state.phase.kind === 'walking'}
          chat={chat}
          onSend={onSend}
          money={state.money}
          fares={state.fares}
        />
      </div>

      {notice && (
        <div className="absolute left-1/2 top-32 z-30 -translate-x-1/2 rounded-lg bg-rose-600 px-4 py-2 text-sm">{notice}</div>
      )}

      {/* 출구 선택 */}
      {state.phase.kind === 'exit_select' && (
        <Modal title="어느 출구로 나갈까요?">
          <div className="grid gap-2">
            {exitsOf(data, state.phase.stationId).map((x) => (
              <button
                key={x.id}
                onClick={() => setState((s) => (s ? chooseExit(s, data, x.id, Date.now()) : s))}
                className="rounded-lg bg-neutral-800 px-4 py-3 text-left hover:bg-neutral-700"
              >
                {x.name}
              </button>
            ))}
          </div>
        </Modal>
      )}

      {/* 결과 */}
      {(state.phase.kind === 'arrived' || state.phase.kind === 'timeout') && (
        <Modal title={state.phase.kind === 'arrived' ? '도착!' : '시간 종료'}>
          <p className="mb-1">걸린 시간 {((state.phase.at - state.startedAt) / 1000).toFixed(1)}초</p>
          <p className="mb-1">
            게임 속 도착 시각 {gameClockLabel(problem.startMinute, (state.phase.at - state.startedAt) / 1000, state.ratio)}
          </p>
          <p className="mb-4">남은 돈 {state.money.toLocaleString()}원</p>
          <ol className="mb-4 max-h-48 list-decimal overflow-y-auto pl-5 text-sm text-neutral-300">
            {state.log.map((l, i) => (
              <li key={i}>{l.text}</li>
            ))}
          </ol>
          <button onClick={start} className="w-full rounded-lg bg-sky-600 py-3 font-semibold hover:bg-sky-500">
            다시 하기
          </button>
        </Modal>
      )}
    </div>
  );
}

/** 게임 시계·남은 시간·돈. 0.25초마다 이 부분만 다시 그린다. */
function StatusBar({ state }: { state: GameState }) {
  const now = useNow(250);
  const end = state.phase.kind === 'arrived' || state.phase.kind === 'timeout' ? state.phase.at : now;
  const elapsed = elapsedSeconds(state, end);
  const remaining = Math.max(0, state.problem.timeLimitSec - elapsed);
  return (
    <div className="pointer-events-auto flex items-center gap-4 rounded-lg bg-black/60 px-4 py-2 text-sm backdrop-blur">
      <span className="font-semibold">{gameClockLabel(problem.startMinute, elapsed, state.ratio)}</span>
      <span>
        남은 시간 {Math.floor(remaining / 60)}:{String(Math.floor(remaining % 60)).padStart(2, '0')}
      </span>
      <span>{state.money.toLocaleString()}원</span>
      <span className="text-neutral-400">상대: 연결 전</span>
    </div>
  );
}

/** 탑승 중 화면: 큰 지도 + 남은 시간. 탑승 중에만 0.1초마다 다시 그린다. */
const RideView = memo(function RideView({
  ride,
  pinMarkers,
  ratio,
}: {
  ride: Ride;
  pinMarkers: MapMarker[];
  ratio: number;
}) {
  const now = useNow(100);
  const pos = ridePosition(data, ride, now);
  const line = useMemo(() => {
    const route = data.routes.find((r) => r.id === ride.routeId)!;
    const ids = orderedStops(route, ride.direction).slice(ride.fromIndex, ride.toIndex + 1);
    return { points: ids.map((id) => data.stops.find((s) => s.id === id)!.position), color: route.color };
  }, [ride]);
  const markers = useMemo<MapMarker[]>(
    () => [...STATIC_MARKERS, ...pinMarkers, { id: 'me', position: pos, kind: 'me' }],
    [pinMarkers, pos],
  );
  return (
    <div className="absolute inset-0">
      <MiniMap center={pos} markers={markers} line={line} zoom={14} />
      <div className="absolute bottom-6 left-6 z-10 rounded-xl bg-black/75 px-5 py-4 backdrop-blur">
        <p className="text-sm text-neutral-300">{now < ride.waitEndAt ? '기다리는 중' : '이동 중'}</p>
        <p className="text-2xl font-bold">{Math.max(0, (ride.arriveAt - now) / 1000).toFixed(1)}초</p>
        <p className="text-xs text-neutral-400">
          실제로는 대기 {ride.waitMin}분 + 이동 {ride.rideMin}분 · 1분 = {ratio.toFixed(2)}초
        </p>
      </div>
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
