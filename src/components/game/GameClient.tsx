'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { walkStepMeters, gameClockLabel } from '@/game/clock';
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
  turn,
  walkForward,
  type BoardingOption,
  type GameState,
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

export default function GameClient() {
  const [state, setState] = useState<GameState | null>(null);
  const [now, setNow] = useState(0);
  const [stepSignal, setStepSignal] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [chat, setChat] = useState<ChatLine[]>([
    { id: 0, from: 'system', text: '상대와 연결되면 여기서 채팅해요. (실시간 대전은 다음 단계)' },
  ]);
  const chatId = useRef(1);
  const useKakao = Boolean(KAKAO_JS_KEY);

  // 시작
  const start = useCallback(() => {
    const t = Date.now();
    setState(createGame(problem, t));
    setNow(t);
  }, []);

  useEffect(() => {
    start();
  }, [start]);

  // 시계: 0.1초마다 하차·시간 종료 처리
  useEffect(() => {
    const id = setInterval(() => {
      const t = Date.now();
      setNow(t);
      setState((s) => (s ? tick(s, data, t) : s));
    }, 100);
    return () => clearInterval(id);
  }, []);

  // 키보드
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!state || state.phase.kind !== 'walking') return;
      const k = e.key.toLowerCase();
      if (k === 'w' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (useKakao) setStepSignal((n) => n + 1);
        else setState((s) => (s ? walkForward(s, Date.now()) : s));
      } else if (!useKakao && (k === 'a' || e.key === 'ArrowLeft')) {
        setState((s) => (s ? turn(s, -30) : s));
      } else if (!useKakao && (k === 'd' || e.key === 'ArrowRight')) {
        setState((s) => (s ? turn(s, 30) : s));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [state, useKakao]);

  const options = useMemo(
    () => (state && state.phase.kind === 'walking' ? boardingOptions(state.position, data) : []),
    [state],
  );

  const onBoard = (o: BoardingOption, toIndex: number) => {
    if (!state) return;
    const r = board(state, data, { routeId: o.route.id, direction: o.direction, fromIndex: o.fromIndex, toIndex }, Date.now());
    if (r.ok) setState(r.state);
    else setNotice(r.reason);
  };

  const onSend = (text: string) => setChat((c) => [...c, { id: chatId.current++, from: 'me', text }]);

  const onMoved = useCallback((pos: LatLng) => setState((s) => (s ? setPosition(s, pos, Date.now()) : s)), []);
  const onPan = useCallback((pan: number) => setState((s) => (s ? setHeading(s, pan) : s)), []);

  useEffect(() => {
    if (!notice) return;
    const id = setTimeout(() => setNotice(null), 2500);
    return () => clearTimeout(id);
  }, [notice]);

  const ride = state?.phase.kind === 'riding' ? state.phase.ride : null;
  const shownPosition = state ? (ride ? ridePosition(data, ride, now) : state.position) : problem.start;

  const markers: MapMarker[] = useMemo(() => {
    if (!state) return [];
    return [
      ...data.stops
        .filter((s) => s.kind !== 'subway_entrance')
        .map((s) => ({
          id: s.id,
          position: s.position,
          kind: s.kind === 'bus_stop' ? ('bus' as const) : ('subway' as const),
          label: s.name,
        })),
      ...state.pins.map((p, i) => ({ id: `pin-${i}`, position: p, kind: 'pin' as const })),
      { id: 'dest', position: problem.destination, kind: 'destination' as const, label: problem.destinationName },
      { id: 'me', position: shownPosition, kind: 'me' as const },
    ];
  }, [state, shownPosition]);

  const rideLine = useMemo(() => {
    if (!ride) return null;
    const route = data.routes.find((r) => r.id === ride.routeId)!;
    const ids = orderedStops(route, ride.direction).slice(ride.fromIndex, ride.toIndex + 1);
    return { points: ids.map((id) => data.stops.find((s) => s.id === id)!.position), color: route.color };
  }, [ride]);

  if (!state) return <div className="flex h-screen items-center justify-center bg-black text-white">불러오는 중…</div>;

  const stepMeters = walkStepMeters(state.ratio);
  const elapsed = elapsedSeconds(state, now);
  const remaining = Math.max(0, state.problem.timeLimitSec - elapsed);
  const compassTargets = [
    { id: 'dest', position: problem.destination, label: '도착지', color: '#facc15' },
    ...state.pins.map((p, i) => ({ id: `pin-${i}`, position: p, label: `핑 ${i + 1}`, color: '#c084fc' })),
  ];
  const roadviewMarkers = compassTargets.map((t) => ({ ...t }));

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-black text-white">
      {/* 메인 화면: 걷기 = 로드뷰, 탑승 중 = 지도 */}
      <div className="absolute inset-0">
        {ride ? (
          <div className="absolute inset-0">
            <MiniMap center={shownPosition} markers={markers} line={rideLine} zoom={14} />
          </div>
        ) : useKakao ? (
          <KakaoRoadview
            position={state.position}
            stepMeters={stepMeters}
            stepSignal={stepSignal}
            markers={roadviewMarkers}
            onMoved={onMoved}
            onPan={onPan}
          />
        ) : (
          <MockStreetView
            position={state.position}
            heading={state.heading}
            destination={problem.destination}
            stepMeters={stepMeters}
          />
        )}
      </div>

      {/* 위쪽: 상태 바 + 나침반 */}
      <div className="pointer-events-none absolute inset-x-0 top-3 z-10 flex flex-col items-center gap-2 pr-[380px]">
        <div className="pointer-events-auto flex items-center gap-4 rounded-lg bg-black/60 px-4 py-2 text-sm backdrop-blur">
          <span className="font-semibold">{gameClockLabel(problem.startMinute, elapsed, state.ratio)}</span>
          <span>남은 시간 {Math.floor(remaining / 60)}:{String(Math.floor(remaining % 60)).padStart(2, '0')}</span>
          <span>{state.money.toLocaleString()}원</span>
          <span className="text-neutral-400">상대: 연결 전</span>
        </div>
        {!ride && <CompassBar position={state.position} heading={state.heading} targets={compassTargets} />}
      </div>

      {/* 탑승 중 안내 */}
      {ride && (
        <div className="absolute bottom-6 left-6 z-10 rounded-xl bg-black/75 px-5 py-4 backdrop-blur">
          <p className="text-sm text-neutral-300">{now < ride.waitEndAt ? '기다리는 중' : '이동 중'}</p>
          <p className="text-2xl font-bold">{Math.max(0, (ride.arriveAt - now) / 1000).toFixed(1)}초</p>
          <p className="text-xs text-neutral-400">
            실제로는 대기 {ride.waitMin}분 + 이동 {ride.rideMin}분
          </p>
        </div>
      )}

      {/* 걷기 버튼 (로드뷰) */}
      {state.phase.kind === 'walking' && (
        <div className="absolute bottom-6 left-6 z-10 flex gap-2">
          {!useKakao && (
            <button onClick={() => setState((s) => (s ? turn(s, -30) : s))} className="rounded-lg bg-black/70 px-4 py-3 hover:bg-black">
              ←
            </button>
          )}
          <button
            onClick={() =>
              useKakao ? setStepSignal((n) => n + 1) : setState((s) => (s ? walkForward(s, Date.now()) : s))
            }
            className="rounded-lg bg-sky-600 px-6 py-3 font-semibold hover:bg-sky-500"
          >
            앞으로 {Math.round(stepMeters)}m (W)
          </button>
          {!useKakao && (
            <button onClick={() => setState((s) => (s ? turn(s, 30) : s))} className="rounded-lg bg-black/70 px-4 py-3 hover:bg-black">
              →
            </button>
          )}
        </div>
      )}

      {/* 오른쪽: 휴대폰 */}
      <div className="absolute bottom-4 right-4 top-4 z-20 w-[360px]">
        <PhonePanel
          center={shownPosition}
          markers={markers}
          onPick={(pos) => setState((s) => (s ? addPin(s, pos) : s))}
          onClearPins={() => setState((s) => (s ? clearPins(s) : s))}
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
          <p className="mb-1">게임 속 도착 시각 {gameClockLabel(problem.startMinute, (state.phase.at - state.startedAt) / 1000, state.ratio)}</p>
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
