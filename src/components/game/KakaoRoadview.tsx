/* eslint-disable @typescript-eslint/no-explicit-any */
'use client';

import { memo, useEffect, useRef, useState } from 'react';
import { bearingDeg, distanceMeters, normalizeAngle, offsetPoint, type LatLng } from '@/game/geo';
import { CAMERA_HEIGHT_M, clickBearing, clickGroundDistance, roadviewFov } from './clickBearing';
import { loadKakao } from './kakao';

type Props = {
  position: LatLng;
  /** 도착지: 그 자리에 하늘로 솟는 빛기둥(신호기)을 세운다 */
  beacon?: LatLng;
  onMoved: (pos: LatLng) => void;
  onPan: (pan: number) => void;
};

// 이동은 화면 더블클릭으로만 한다.
// 카카오 로드뷰 자체의 클릭 이동(바닥 화살표)과 더블클릭 확대는 막는다. 드래그로 둘러보기는 그대로 된다.
// 카카오 로드뷰의 viewpoint.tilt: 아래를 볼 때 양수 (실제 화면에서 확인)
const TILT_DOWN_SIGN = 1;

const DIRECTION_LABELS = new Set(['동', '서', '남', '북', '북동', '북서', '남동', '남서']);

/**
 * 카카오 로드뷰가 그리는 것 중 게임에 방해되는 것을 숨긴다. 사진과 출처 표시는 그대로 둔다.
 *  - 이동 화살표·방향 표시(동/서 등) 층
 *  - 오른쪽 아래 확대(+)·나침반·축소(−) 버튼 묶음 (그 자리에 채팅창이 있다)
 */
function hideNavigationLayer(container: HTMLElement) {
  const span = [...container.querySelectorAll('span')].find((s) => DIRECTION_LABELS.has(s.textContent?.trim() ?? ''));
  const layer = span?.parentElement?.parentElement?.parentElement;
  if (layer && layer.style.display !== 'none') layer.style.display = 'none';
  // 버튼 묶음: 버튼 3개를 품은 좁은 상자 (클래스 이름이 없어서 모양으로 찾는다)
  for (const d of container.querySelectorAll<HTMLDivElement>('div')) {
    if (d.style.display === 'none' || d.querySelectorAll('button').length !== 3) continue;
    const w = d.getBoundingClientRect().width;
    const parent = d.parentElement;
    if (!parent || w >= 80) continue;
    // 바깥 상자(로드뷰 전체)가 아니라 버튼 묶음 자체만: 부모가 버튼을 더 갖고 있거나, 부모가 훨씬 넓다
    if (parent.querySelectorAll('button').length > 3 || (w > 0 && parent.getBoundingClientRect().width > 200)) d.style.display = 'none';
  }
}

function KakaoRoadview({ position, onMoved, onPan, beacon }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const el = useRef<HTMLDivElement>(null);
  const rv = useRef<any>(null);
  const client = useRef<any>(null);
  const observerRef = useRef<MutationObserver | null>(null);
  const [error, setError] = useState<string | null>(null);
  // 빛기둥 위치 계산용: 지금 보는 방향·기울기·확대, 화면 크기
  const [view, setView] = useState<{ pan: number; tilt: number; zoom: number } | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [ripple, setRipple] = useState<{ x: number; y: number; key: number } | null>(null);
  const cb = useRef({ onMoved, onPan });
  useEffect(() => {
    cb.current = { onMoved, onPan };
  }, [onMoved, onPan]);

  const jumpTo = (target: LatLng, radius: number) => {
    const kakao = window.kakao;
    if (!kakao || !rv.current) return;
    const latlng = new kakao.maps.LatLng(target.lat, target.lng);
    client.current.getNearestPanoId(latlng, radius, (panoId: number | null) => {
      if (panoId) rv.current.setPanoId(panoId, latlng);
      else setError('그쪽에는 로드뷰가 없어요. 다른 방향을 더블클릭해 보세요.');
    });
  };

  /**
   * 클릭한 바닥 지점 근처의 로드뷰 사진으로 이동.
   * 가까운 곳을 누르면 가장 가까운 사진이 지금 서 있는 사진일 수 있어서,
   * 그럴 땐 같은 방향으로 조금씩 더 나아가며 다음 사진을 찾는다.
   */
  const moveToward = (from: LatLng, bearing: number, distance: number) => {
    const kakao = window.kakao;
    if (!kakao || !rv.current) return;
    const currentId = rv.current.getPanoId();
    // 후보 거리: 누른 지점 → (가까이 누른 경우) 조금 더 앞 → 점점 가까운 쪽.
    // 멀리 누른 지점이 건물 안처럼 사진이 없는 곳이면, 같은 방향에서 누른 곳에 가장 가까운 사진으로 간다.
    const distances = [
      distance,
      ...(distance < 15 ? [distance + 4, distance + 8, distance + 12] : []),
      ...[0.85, 0.7, 0.55, 0.4, 0.28, 0.18].map((f) => distance * f).filter((d) => d >= 5),
    ];
    const lookups = distances.map((d) => {
      const target = offsetPoint(from, bearing, d);
      const latlng = new kakao.maps.LatLng(target.lat, target.lng);
      return new Promise<{ panoId: number | null; latlng: any }>((resolve) =>
        client.current.getNearestPanoId(latlng, Math.max(10, d * 0.25), (panoId: number | null) =>
          resolve({ panoId, latlng }),
        ),
      );
    });
    Promise.all(lookups).then((results) => {
      const hit = results.find((r) => r.panoId && r.panoId !== currentId);
      if (hit) rv.current.setPanoId(hit.panoId, hit.latlng);
      else setError('그쪽으로는 갈 수 있는 로드뷰가 없어요. 도로 쪽을 더블클릭해 보세요.');
    });
  };

  // 처음 한 번: SDK 로드, 로드뷰 생성
  useEffect(() => {
    let cancelled = false;
    loadKakao()
      .then((kakao) => {
        if (cancelled || !el.current) return;
        rv.current = new kakao.maps.Roadview(el.current);
        client.current = new kakao.maps.RoadviewClient();
        if (process.env.NODE_ENV !== 'production') (window as any).__roadview = rv.current; // 개발 중 확인용
        // 카카오가 화살표 층을 나중에 만들거나 다시 그려도 계속 숨기도록 변화를 지켜본다
        let pending = false;
        const observer = new MutationObserver(() => {
          if (pending) return;
          pending = true;
          requestAnimationFrame(() => {
            pending = false;
            if (el.current) hideNavigationLayer(el.current);
          });
        });
        observer.observe(el.current, { childList: true, subtree: true });
        observerRef.current = observer;
        kakao.maps.event.addListener(rv.current, 'init', () => {
          const vp = rv.current.getViewpoint();
          cb.current.onPan(vp.pan); // 처음 바라보는 방향도 지도에 반영
          setView({ pan: vp.pan, tilt: vp.tilt ?? 0, zoom: vp.zoom ?? 0 });
        });
        kakao.maps.event.addListener(rv.current, 'position_changed', () => {
          const p = rv.current.getPosition();
          setError(null);
          cb.current.onMoved({ lat: p.getLat(), lng: p.getLng() });
        });
        kakao.maps.event.addListener(rv.current, 'viewpoint_changed', () => {
          const vp = rv.current.getViewpoint();
          cb.current.onPan(vp.pan);
          setView({ pan: vp.pan, tilt: vp.tilt ?? 0, zoom: vp.zoom ?? 0 });
        });
        jumpTo(position, 60);
      })
      .catch((e: Error) => setError(e.message));
    return () => {
      cancelled = true;
      observerRef.current?.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 더블클릭한 방향으로 이동, 카카오 기본 클릭 이동·더블클릭 확대는 막기
  useEffect(() => {
    const node = wrap.current;
    if (!node) return;
    const onDbl = (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (!rv.current) return;
      const rect = node.getBoundingClientRect();
      const vp = rv.current.getViewpoint();
      const fov = roadviewFov(vp.zoom ?? 0);
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      setRipple({ x, y, key: Date.now() }); // 누른 곳을 바로 표시해서 반응을 느끼게
      const bearing = clickBearing(vp.pan, fov, x, rect.width);
      const distance = clickGroundDistance(TILT_DOWN_SIGN * (vp.tilt ?? 0), fov, y, rect.width, rect.height);
      const p = rv.current.getPosition();
      moveToward({ lat: p.getLat(), lng: p.getLng() }, bearing, distance);
    };
    const blockClick = (e: MouseEvent) => e.stopPropagation();
    node.addEventListener('dblclick', onDbl, true);
    node.addEventListener('click', blockClick, true);
    return () => {
      node.removeEventListener('dblclick', onDbl, true);
      node.removeEventListener('click', blockClick, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 화면 크기 (빛기둥 위치 계산용)
  useEffect(() => {
    const node = wrap.current;
    if (!node) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(node);
    return () => ro.disconnect();
  }, []);

  // 하차·출구 선택처럼 바깥에서 위치가 바뀌면 그 자리로 이동
  useEffect(() => {
    if (!rv.current || !window.kakao) return;
    const p = rv.current.getPosition?.();
    if (!p) return;
    const current = { lat: p.getLat(), lng: p.getLng() };
    if (distanceMeters(current, position) > 15) jumpTo(position, 60);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [position.lat, position.lng]);

  return (
    <div ref={wrap} className="absolute inset-0">
      <div ref={el} className="absolute inset-0" />
      {beacon && view && size.w > 0 && <Beacon me={position} target={beacon} view={view} width={size.w} height={size.h} />}
      {ripple && (
        <span
          key={ripple.key}
          className="pointer-events-none absolute h-10 w-10 -translate-x-1/2 -translate-y-1/2 animate-ping rounded-full border-2 border-white/90"
          style={{ left: ripple.x, top: ripple.y }}
          onAnimationIteration={() => setRipple(null)}
        />
      )}
      {error && (
        <div className="absolute left-1/2 top-28 -translate-x-1/2 rounded-lg bg-black/80 px-4 py-2 text-sm text-amber-300">
          {error}
        </div>
      )}
    </div>
  );
}

const rad = (d: number) => (d * Math.PI) / 180;

/**
 * 도착지 빛기둥 (마인크래프트 신호기처럼): 도착지 바닥에서 하늘로 솟는 노란 빛.
 * 로드뷰 사진 위에 직접 그린다. 보는 방향·기울기·확대로 화면 위치를 계산해서, 몇 km 떨어져 있어도 보인다
 * (건물에 가려지지는 않는다: 멀리서도 방향을 알 수 있게)
 */
function Beacon({
  me,
  target,
  view,
  width,
  height,
}: {
  me: LatLng;
  target: LatLng;
  view: { pan: number; tilt: number; zoom: number };
  width: number;
  height: number;
}) {
  const d = distanceMeters(me, target);
  if (d < 1) return null;
  const hFov = roadviewFov(view.zoom);
  const delta = normalizeAngle(bearingDeg(me, target) - view.pan); // 화면 정면에서 좌우로 몇 도
  if (Math.abs(delta) >= hFov / 2 + 10) return null; // 화면 밖
  const tanH = Math.tan(rad(hFov / 2));
  const x = width / 2 + (width / 2) * (Math.tan(rad(delta)) / tanH);
  // 바닥 지점이 수평선 아래로 몇 도인지 → 세로 위치
  const vHalfTan = tanH * (height / width);
  const below = Math.atan(CAMERA_HEIGHT_M / d) - rad(TILT_DOWN_SIGN * view.tilt);
  const y = Math.min(height, height / 2 + (height / 2) * (Math.tan(below) / vHalfTan));
  if (y <= 0) return null;
  // 멀수록 가늘게 (같은 굵기의 기둥이 멀어 보이는 것처럼). 가까워도 너무 굵지 않게
  const w = Math.max(2, Math.min(10, 500 / d));
  // 바닥에서 솟는 느낌: 바닥에 납작한 빛 웅덩이를 깔고, 기둥 아래 끝은 그 가운데에서 시작한다
  const pool = w * 5;
  return (
    <div className="pointer-events-none absolute left-0 top-0" style={{ transform: `translate(${x}px, 0)` }} aria-hidden>
      <div
        className="absolute"
        style={{
          left: -w * 0.9,
          width: w * 1.8,
          top: 0,
          height: y,
          filter: 'blur(3px)',
          background: 'linear-gradient(to top, rgba(250,204,21,0.75) 0%, rgba(250,204,21,0.45) 15%, rgba(250,204,21,0.12) 65%, rgba(250,204,21,0) 100%)',
        }}
      />
      <div
        className="absolute"
        style={{
          left: -w * 0.25,
          width: w * 0.5,
          top: 0,
          height: y,
          background: 'linear-gradient(to top, rgba(255,255,235,1) 0%, rgba(255,244,170,0.9) 20%, rgba(255,236,120,0.35) 70%, rgba(255,236,120,0) 100%)',
        }}
      />
      {y < height && (
        <div
          className="absolute rounded-[50%]"
          style={{
            left: -pool / 2,
            width: pool,
            top: y - pool * 0.15,
            height: pool * 0.3,
            filter: 'blur(2px)',
            background: 'radial-gradient(ellipse at center, rgba(255,244,170,0.9) 0%, rgba(250,204,21,0.45) 45%, rgba(250,204,21,0) 75%)',
          }}
        />
      )}
    </div>
  );
}

export default memo(KakaoRoadview);
