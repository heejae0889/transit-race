/* eslint-disable @typescript-eslint/no-explicit-any */
'use client';

import { memo, useEffect, useRef, useState } from 'react';
import { distanceMeters, offsetPoint, type LatLng } from '@/game/geo';
import { clickBearing, clickGroundDistance, roadviewFov } from './clickBearing';
import { loadKakao } from './kakao';

export type RoadviewMarker = { id: string; position: LatLng; label: string; color: string };

type Props = {
  position: LatLng;
  markers: RoadviewMarker[];
  onMoved: (pos: LatLng) => void;
  onPan: (pan: number) => void;
};

// 이동은 화면 더블클릭으로만 한다.
// 카카오 로드뷰 자체의 클릭 이동(바닥 화살표)과 더블클릭 확대는 막는다. 드래그로 둘러보기는 그대로 된다.
// 카카오 로드뷰의 viewpoint.tilt: 아래를 볼 때 양수 (실제 화면에서 확인)
const TILT_DOWN_SIGN = 1;

const DIRECTION_LABELS = new Set(['동', '서', '남', '북', '북동', '북서', '남동', '남서']);

/** 카카오 로드뷰가 그리는 이동 화살표·방향 표시(동/서 등) 층을 숨긴다. 사진, 줌 버튼, 출처 표시는 그대로 둔다. */
function hideNavigationLayer(container: HTMLElement) {
  const span = [...container.querySelectorAll('span')].find((s) => DIRECTION_LABELS.has(s.textContent?.trim() ?? ''));
  const layer = span?.parentElement?.parentElement?.parentElement;
  if (layer && layer.style.display !== 'none') layer.style.display = 'none';
}

function KakaoRoadview({ position, markers, onMoved, onPan }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const el = useRef<HTMLDivElement>(null);
  const rv = useRef<any>(null);
  const client = useRef<any>(null);
  const overlays = useRef<any[]>([]);
  const observerRef = useRef<MutationObserver | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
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
          setReady(true);
          cb.current.onPan(rv.current.getViewpoint().pan); // 처음 바라보는 방향도 지도에 반영
        });
        kakao.maps.event.addListener(rv.current, 'position_changed', () => {
          const p = rv.current.getPosition();
          setError(null);
          cb.current.onMoved({ lat: p.getLat(), lng: p.getLng() });
        });
        kakao.maps.event.addListener(rv.current, 'viewpoint_changed', () => {
          cb.current.onPan(rv.current.getViewpoint().pan);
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

  // 하차·출구 선택처럼 바깥에서 위치가 바뀌면 그 자리로 이동
  useEffect(() => {
    if (!rv.current || !window.kakao) return;
    const p = rv.current.getPosition?.();
    if (!p) return;
    const current = { lat: p.getLat(), lng: p.getLng() };
    if (distanceMeters(current, position) > 15) jumpTo(position, 60);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [position.lat, position.lng]);

  // 핑, 도착지, 상대 표시
  useEffect(() => {
    const kakao = window.kakao;
    if (!ready || !kakao) return;
    overlays.current.forEach((o) => o.setMap(null));
    overlays.current = markers.map((m) => {
      const content = document.createElement('div');
      content.style.cssText = `padding:4px 10px;border-radius:999px;background:${m.color};color:#fff;font:600 13px system-ui;white-space:nowrap;box-shadow:0 2px 8px rgba(0,0,0,.4)`;
      content.textContent = m.label;
      const o = new kakao.maps.CustomOverlay({
        position: new kakao.maps.LatLng(m.position.lat, m.position.lng),
        content,
        xAnchor: 0.5,
        yAnchor: 1,
      });
      o.setMap(rv.current);
      return o;
    });
  }, [markers, ready]);

  return (
    <div ref={wrap} className="absolute inset-0">
      <div ref={el} className="absolute inset-0" />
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

export default memo(KakaoRoadview);
