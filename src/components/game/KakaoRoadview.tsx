/* eslint-disable @typescript-eslint/no-explicit-any */
'use client';

import { useEffect, useRef, useState } from 'react';
import { distanceMeters, offsetPoint, type LatLng } from '@/game/geo';
import { clickBearing, roadviewFov } from './clickBearing';
import { loadKakao } from './kakao';

export type RoadviewMarker = { id: string; position: LatLng; label: string; color: string };

type Props = {
  position: LatLng;
  /** 더블클릭 한 번에 점프할 거리 (clock.walkStepMeters) */
  stepMeters: number;
  markers: RoadviewMarker[];
  onMoved: (pos: LatLng) => void;
  onPan: (pan: number) => void;
};

// 이동은 화면 더블클릭으로만 한다.
// 카카오 로드뷰 자체의 클릭 이동(바닥 화살표)과 더블클릭 확대는 막는다. 드래그로 둘러보기는 그대로 된다.
export default function KakaoRoadview({ position, stepMeters, markers, onMoved, onPan }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const el = useRef<HTMLDivElement>(null);
  const rv = useRef<any>(null);
  const client = useRef<any>(null);
  const overlays = useRef<any[]>([]);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cb = useRef({ onMoved, onPan, stepMeters });
  useEffect(() => {
    cb.current = { onMoved, onPan, stepMeters };
  }, [onMoved, onPan, stepMeters]);

  const jumpTo = (target: LatLng, radius: number) => {
    const kakao = window.kakao;
    if (!kakao || !rv.current) return;
    const latlng = new kakao.maps.LatLng(target.lat, target.lng);
    client.current.getNearestPanoId(latlng, radius, (panoId: number | null) => {
      if (panoId) rv.current.setPanoId(panoId, latlng);
      else setError('그쪽에는 로드뷰가 없어요. 다른 방향을 더블클릭해 보세요.');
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
        kakao.maps.event.addListener(rv.current, 'init', () => setReady(true));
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
      const bearing = clickBearing(vp.pan, roadviewFov(vp.zoom ?? 0), e.clientX - rect.left, rect.width);
      const p = rv.current.getPosition();
      const step = cb.current.stepMeters;
      jumpTo(offsetPoint({ lat: p.getLat(), lng: p.getLng() }, bearing, step), Math.max(20, step / 2));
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
      {error && (
        <div className="absolute left-1/2 top-28 -translate-x-1/2 rounded-lg bg-black/80 px-4 py-2 text-sm text-amber-300">
          {error}
        </div>
      )}
    </div>
  );
}
