/* eslint-disable @typescript-eslint/no-explicit-any */
'use client';

import { useEffect, useRef, useState } from 'react';
import { distanceMeters, offsetPoint, type LatLng } from '@/game/geo';
import { loadKakao } from './kakao';

export type RoadviewMarker = { id: string; position: LatLng; label: string; color: string };

type Props = {
  position: LatLng;
  /** 클릭 한 번에 점프할 거리 (clock.walkStepMeters) */
  stepMeters: number;
  /** 값이 바뀔 때마다 바라보는 방향으로 한 번 점프 */
  stepSignal: number;
  markers: RoadviewMarker[];
  onMoved: (pos: LatLng) => void;
  onPan: (pan: number) => void;
};

export default function KakaoRoadview({ position, stepMeters, stepSignal, markers, onMoved, onPan }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const rv = useRef<any>(null);
  const client = useRef<any>(null);
  const overlays = useRef<any[]>([]);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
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
      else setError('이 근처에는 로드뷰가 없어요. 다른 방향으로 가 보세요.');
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

  // 하차·출구 선택처럼 바깥에서 위치가 바뀌면 그 자리로 이동
  useEffect(() => {
    if (!rv.current || !window.kakao) return;
    const p = rv.current.getPosition?.();
    if (!p) return;
    const current = { lat: p.getLat(), lng: p.getLng() };
    if (distanceMeters(current, position) > 15) jumpTo(position, 60);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [position.lat, position.lng]);

  // 앞으로 점프
  useEffect(() => {
    if (!stepSignal || !rv.current) return;
    const p = rv.current.getPosition();
    const pan = rv.current.getViewpoint().pan;
    const target = offsetPoint({ lat: p.getLat(), lng: p.getLng() }, pan, stepMeters);
    jumpTo(target, Math.max(20, stepMeters / 2));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stepSignal]);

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
    <div className="absolute inset-0">
      <div ref={el} className="absolute inset-0" />
      {error && (
        <div className="absolute left-1/2 top-28 -translate-x-1/2 rounded-lg bg-black/80 px-4 py-2 text-sm text-amber-300">
          {error}
        </div>
      )}
    </div>
  );
}
