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
import { distanceMeters, type LatLng } from '@/game/geo';
import { SAMPLE_DATA, SAMPLE_PROBLEM } from '@/game/sampleData';
import CompassBar from './CompassBar';
import MockStreetView from './MockStreetView';
import BigMap from './BigMap';
import BoardingPanel from './BoardingPanel';
import Radar, { Hud } from './Radar';
import type { MapMarker } from './MiniMap';
import { KAKAO_JS_KEY } from './kakao';

// 브라우저 전용 라이브러리(카카오 SDK, MapLibre)는 서버 렌더링에서 뺀다
const KakaoRoadview = dynamic(() => import('./KakaoRoadview'), { ssr: false });
const MiniMap = dynamic(() => import('./MiniMap'), { ssr: false });

const data = SAMPLE_DATA;
const problem = SAMPLE_PROBLEM;

// 정류장·역·출구 마커는 판 내내 바뀌지 않으므로 한 번만 만든다
const stationMarkers = (exitKind: 'exit' | 'exitDot'): MapMarker[] =>
  data.stops.map((s) => {
    if (s.kind === 'subway_entrance')
      return { id: s.id, position: s.position, kind: exitKind, badge: exitKind === 'exit' ? s.exitNo : undefined, label: s.name };
    if (s.kind === 'bus_stop') return { id: s.id, position: s.position, kind: 'bus', label: `${s.name} (샘플 노선)` };
    return { id: s.id, position: s.position, kind: 'subway', label: `${s.name}역 (2호선)` };
  });
/** 미니맵: 출구는 작은 점 */
const STOP_MARKERS = stationMarkers('exitDot');
/** 큰 지도: 출구마다 번호 표시 */
const BIG_STOP_MARKERS = stationMarkers('exit');
const DEST_MARKER: MapMarker = {
  id: 'dest',
  position: problem.destination,
  kind: 'destination',
  label: `도착지 · ${problem.destinationName}`,
};
const STATIC_MARKERS: MapMarker[] = [...STOP_MARKERS, DEST_MARKER];
const START_DISTANCE = distanceMeters(problem.start, problem.destination);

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
  // 이 화면은 브라우저에서만 그려지므로(PlayLoader, ssr: false) 처음부터 바로 게임을 만든다
  const [state, setState] = useState<GameState | null>(() => createGame(problem, Date.now()));
  const [notice, setNotice] = useState<string | null>(null);
  const [mapOpen, setMapOpen] = useState(false);
  const useKakao = Boolean(KAKAO_JS_KEY);

  const start = useCallback(() => setState(createGame(problem, Date.now())), []);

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

  // Tab: 큰 지도 열기/닫기, Esc: 닫기
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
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
  const heading = state?.heading ?? 0;
  // 미니맵: GTA식 흰 화살표 / 큰 지도: 지도 앱식 부채꼴
  // 미니맵: 역·정류장은 지도 마커로, 도착지·핑은 범위 밖이면 테두리에 붙는 표시로 그린다
  const radarMarkers: MapMarker[] = useMemo(
    () => [...STOP_MARKERS, { id: 'me', position, kind: 'me', heading, variant: 'arrow' }],
    [position, heading],
  );
  const radarTargets = useMemo(
    () => [
      { id: 'dest', position: problem.destination, kind: 'destination' as const },
      ...(pins ?? []).map((p, i) => ({ id: `pin-${i}`, position: p, kind: 'pin' as const })),
    ],
    [pins],
  );
  const progress = Math.max(0, 1 - distanceMeters(position, problem.destination) / START_DISTANCE);
  const fmtDist = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1)}km` : `${Math.round(m)}m`);
  const bigMapMarkers: MapMarker[] = useMemo(
    () => [
      ...BIG_STOP_MARKERS,
      { ...DEST_MARKER, label: `${DEST_MARKER.label} · ${fmtDist(distanceMeters(position, problem.destination))}` },
      ...(pins ?? []).map((p, i) => ({
        id: `pin-${i}`,
        position: p,
        kind: 'pin' as const,
        label: `핑 · ${fmtDist(distanceMeters(position, p))}`,
      })),
      { id: 'me', position, kind: 'me', heading, variant: 'cone', label: '내 위치' },
    ],
    [pins, position, heading],
  );

  // 나침반·로드뷰에 띄울 표시 (핑이 바뀔 때만 새로 만든다)
  const targets = useMemo(
    () => [
      { id: 'dest', position: problem.destination, label: '도착지', color: '#facc15' },
      ...(pins ?? []).map((p, i) => ({ id: `pin-${i}`, position: p, label: '핑', color: '#c084fc' })),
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
      {!ride && (
        <div className="pointer-events-none absolute inset-x-0 top-0 z-10">
          <CompassBar position={state.position} heading={state.heading} targets={targets} />
        </div>
      )}

      {/* 왼쪽 아래: GTA식 미니맵 + 남은 시간·돈 */}
      <div className="absolute bottom-4 left-4 z-20">
        {!ride ? (
          <Radar
            position={state.position}
            heading={state.heading}
            markers={radarMarkers}
            targets={radarTargets}
            progress={progress}
            timerStart={state.startedAt}
            timerLimitSec={state.problem.timeLimitSec}
            timerEnd={state.phase.kind === 'arrived' || state.phase.kind === 'timeout' ? state.phase.at : null}
            money={state.money}
            budget={state.problem.budget}
          />
        ) : (
          <div className="w-[290px]">
            <Hud
              timerStart={state.startedAt}
              timerLimitSec={state.problem.timeLimitSec}
              timerEnd={null}
              money={state.money}
              budget={state.problem.budget}
              progress={progress}
            />
          </div>
        )}
      </div>

      {/* 아래 가운데: 정류장·역 근처에서 탑승 카드 */}
      {state.phase.kind === 'walking' && options.length > 0 && !mapOpen && (
        <div className="absolute bottom-6 left-1/2 z-20 -translate-x-1/2">
          <BoardingPanel options={options} onBoard={onBoard} />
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
          <div className="grid grid-cols-4 gap-2">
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
      <div className="absolute bottom-6 left-1/2 z-10 -translate-x-1/2 rounded-xl bg-black/75 px-5 py-4 text-center backdrop-blur">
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
