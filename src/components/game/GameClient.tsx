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
  nearDestination,
  orderedStops,
  ridePosition,
  setHeading,
  setPosition,
  tick,
  transferOptions,
  walkToward,
  type BoardingOption,
  type GameState,
  type Ride,
} from '@/game/engine';
import { distanceMeters, type LatLng } from '@/game/geo';
import { isFacing } from '@/game/rules';
import { SAMPLE_PROBLEM, type DataStop } from '@/game/sampleData';
import { GANGNAM_DATA } from '@/game/data/gangnam';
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

const data = GANGNAM_DATA;
/** 개발 모드에서만: /play?at=위도,경도 로 시작 위치를 바꿔 테스트한다 */
function devStart(): LatLng | null {
  if (process.env.NODE_ENV === 'production' || typeof window === 'undefined') return null;
  const m = new URLSearchParams(window.location.search).get('at')?.split(',').map(Number);
  return m && m.length === 2 && m.every(Number.isFinite) ? { lat: m[0], lng: m[1] } : null;
}
const problem = { ...SAMPLE_PROBLEM, start: devStart() ?? SAMPLE_PROBLEM.start };

// 정류장·역·출구 마커. 정류장이 수백 개라 내 주변 것만 지도에 올린다.
function stopMarker(s: DataStop, exitKind: 'exit' | 'exitDot'): MapMarker {
  if (s.kind === 'subway_entrance')
    return { id: s.id, position: s.position, kind: exitKind, badge: exitKind === 'exit' ? s.exitNo : undefined, label: s.name };
  if (s.kind === 'bus_stop')
    return { id: s.id, position: s.position, kind: 'bus', label: s.arsId ? `${s.name} (${s.arsId})` : s.name };
  return { id: s.id, position: s.position, kind: 'subway', label: s.lines?.length ? `${s.name}역 (${s.lines.join('·')})` : `${s.name}역` };
}
const RADAR_MARKERS_ALL = data.stops.map((s) => stopMarker(s, 'exitDot'));
const BIG_MARKERS_ALL = data.stops.map((s) => stopMarker(s, 'exit'));
/** 위치를 약 50m 단위로 묶어, 조금 움직일 때마다 마커를 다시 고르지 않게 한다 */
const cellOf = (p: LatLng) => `${Math.round(p.lat * 2000)}:${Math.round(p.lng * 2000)}`;
function nearbyMarkers(all: MapMarker[], center: LatLng, radiusM: number, keep?: (m: MapMarker) => boolean) {
  return all.filter((m) => keep?.(m) || distanceMeters(center, m.position) <= radiusM);
}
/** 탑승 화면: 역만 */
const STATION_MARKERS = RADAR_MARKERS_ALL.filter((m) => m.kind === 'subway');
const DEST_MARKER: MapMarker = {
  id: 'dest',
  position: problem.destination,
  kind: 'destination',
  label: `도착지 · ${problem.destinationName}`,
};
const STATIC_MARKERS: MapMarker[] = [...STATION_MARKERS, DEST_MARKER];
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

  // 가까운 정류장·출구의 노선 (위치가 바뀔 때만 계산)
  const nearOptions = useMemo(
    () => (phaseKind === 'walking' ? boardingOptions(position, data) : []),
    [phaseKind, position],
  );
  // 그중 지금 바라보는 쪽에 있는 것만 카드로 보여 준다
  const facingKey = nearOptions
    .filter((o) => isFacing(position, state?.heading ?? 0, o.stop.position))
    .map((o) => `${o.route.id}:${o.direction}:${o.stop.id}`)
    .join('|');
  const options = useMemo(
    () => nearOptions.filter((o) => facingKey.split('|').includes(`${o.route.id}:${o.direction}:${o.stop.id}`)),
    [nearOptions, facingKey],
  );

  const pinMarkers = useMemo(
    () => (pins ?? []).map((p, i) => ({ id: `pin-${i}`, position: p, kind: 'pin' as const })),
    [pins],
  );
  const heading = state?.heading ?? 0;
  // 미니맵: GTA식 흰 화살표 / 큰 지도: 지도 앱식 부채꼴
  // 미니맵: 역·정류장은 지도 마커로, 도착지·핑은 범위 밖이면 테두리에 붙는 표시로 그린다
  const cell = cellOf(position);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- 50m 칸이 바뀔 때만 다시 고른다
  const radarStops = useMemo(() => nearbyMarkers(RADAR_MARKERS_ALL, position, 500), [cell]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const bigStops = useMemo(() => nearbyMarkers(BIG_MARKERS_ALL, position, 1500, (m) => m.kind !== 'bus'), [cell]);
  const radarMarkers: MapMarker[] = useMemo(
    () => [...radarStops, { id: 'me', position, kind: 'me', heading, variant: 'arrow' }],
    [radarStops, position, heading],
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
      ...bigStops,
      { ...DEST_MARKER, label: `${DEST_MARKER.label} · ${fmtDist(distanceMeters(position, problem.destination))}` },
      ...(pins ?? []).map((p, i) => ({
        id: `pin-${i}`,
        position: p,
        kind: 'pin' as const,
        label: `핑 · ${fmtDist(distanceMeters(position, p))}`,
      })),
      { id: 'me', position, kind: 'me', heading, variant: 'cone', label: '내 위치' },
    ],
    [bigStops, pins, position, heading],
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

      {/* 도착지 근처: 바라보면 끝난다는 안내 */}
      {nearDestination(state) && (
        <div className="pointer-events-none absolute left-1/2 top-10 z-20 -translate-x-1/2 rounded-full bg-black/70 px-4 py-1.5 text-sm text-yellow-300 backdrop-blur">
          도착지 근처예요 · 도착지 쪽을 바라보세요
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
          <TransferList stationId={state.phase.stationId} fromRouteId={state.phase.fromRouteId} onBoard={onBoard} />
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
    const byId = new globalThis.Map(data.stops.map((s) => [s.id, s.position]));
    return { points: ids.map((id) => byId.get(id)!), color: route.color };
  }, [ride]);
  const markers = useMemo<MapMarker[]>(
    () => [...STATIC_MARKERS, ...pinMarkers, { id: 'me', position: pos, kind: 'me' }],
    [pinMarkers, pos],
  );
  return (
    <div className="absolute inset-0">
      {/* 내 위치를 따라가지 않는다: 처음에 노선 전체를 보여 주고, 그 뒤로는 끌거나 확대해서 자유롭게 본다 */}
      <MiniMap center={pos} markers={markers} line={line} zoom={14} follow={false} />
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
  const opts = useMemo(() => transferOptions(stationId, data, fromRouteId), [stationId, fromRouteId]);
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
