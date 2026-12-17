'use client';

import { useEffect, useRef } from 'react';
import { LngLatBounds, Map as MapLibreMap, Marker, Popup, setWorkerUrl, type GeoJSONSource, type MapMouseEvent, type MapOptions } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { LatLng } from '@/game/geo';

// worker 파일은 npm install 때 public/으로 복사된다 (scripts/copy-maplibre-worker.mjs)
setWorkerUrl('/maplibre-gl-worker.mjs');

export type MapMarker = {
  id: string;
  position: LatLng;
  kind: 'me' | 'opponent' | 'destination' | 'pin' | 'subway' | 'bus' | 'exit' | 'exitDot';
  /** 큰 지도에서 누르면 보여 줄 이름 */
  label?: string;
  /** 마커 안에 쓸 짧은 글자 (출구 번호) */
  badge?: string;
  /** 바라보는 방향 (도, 0 = 북). 있으면 방향 표시를 그린다 */
  heading?: number;
  /** cone = 지도 앱식 부채꼴, arrow = GTA식 흰 화살표 */
  variant?: 'cone' | 'arrow';
};

/** GTA 미니맵식 흰 화살표 */
function arrowElement(): HTMLDivElement {
  const el = document.createElement('div');
  el.style.cssText =
    'width:0;height:0;border-left:8px solid transparent;border-right:8px solid transparent;border-bottom:20px solid #fff;filter:drop-shadow(0 0 2px rgba(0,0,0,.8));pointer-events:none';
  return el;
}

/** 내 위치 점 + 바라보는 방향 부채꼴 (지도 앱처럼). 마커 회전으로 방향을 맞춘다 */
function headingElement(): HTMLDivElement {
  const root = document.createElement('div');
  root.style.cssText = 'position:relative;width:64px;height:64px;pointer-events:none';
  const beam = document.createElement('div');
  beam.style.cssText =
    'position:absolute;inset:0;border-radius:50%;' +
    'background:conic-gradient(from -32deg, rgba(14,165,233,.55) 0deg 64deg, transparent 64deg 360deg);' +
    '-webkit-mask-image:radial-gradient(circle, #000 20%, transparent 72%);mask-image:radial-gradient(circle, #000 20%, transparent 72%)';
  const dot = document.createElement('div');
  dot.style.cssText =
    'position:absolute;left:24px;top:24px;width:16px;height:16px;box-sizing:border-box;border-radius:50%;background:#0ea5e9;border:3px solid #fff;box-shadow:0 0 0 1px rgba(0,0,0,.25)';
  root.append(beam, dot);
  return root;
}

type Props = {
  center: LatLng;
  markers: MapMarker[];
  /** 그릴 노선 (정류장 좌표 순서) */
  line?: { points: LatLng[]; color: string } | null;
  follow?: boolean;
  zoom?: number;
  /** false면 클릭·드래그·확대가 모두 꺼진다 (GTA 미니맵) */
  interactive?: boolean;
  /** 지도 위쪽이 가리키는 방위 (0 = 북쪽이 위). 미니맵은 바라보는 방향이 위로 오게 한다 */
  bearing?: number;
  /** 내 위치를 아래쪽으로 내려 보이게 할 여백 (px) */
  padTop?: number;
  /** false면 큰 출처 표시를 숨긴다 (작은 미니맵은 바깥에서 짧게 표시) */
  attribution?: boolean;
  onPick?: (pos: LatLng) => void;
};

// 개발용 기본 지도: OpenStreetMap 타일. 서비스 출시 전에 타일 제공 서비스(NEXT_PUBLIC_MAP_STYLE_URL)로 바꾼다.
const OSM_STYLE: MapOptions['style'] = {
  version: 8,
  sources: {
    osm: {
      type: 'raster',
      tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
      tileSize: 256,
      attribution: '© OpenStreetMap contributors',
    },
  },
  layers: [{ id: 'osm', type: 'raster', source: 'osm' }],
};

const STYLE: MapOptions['style'] = process.env.NEXT_PUBLIC_MAP_STYLE_URL || OSM_STYLE;

const MARKER_STYLE: Record<MapMarker['kind'], string> = {
  me: 'width:16px;height:16px;border-radius:50%;background:#0ea5e9;border:3px solid #fff;box-shadow:0 0 0 2px #0ea5e9',
  opponent: 'width:14px;height:14px;border-radius:50%;background:#f43f5e;border:3px solid #fff',
  destination: 'width:18px;height:18px;transform:rotate(45deg);background:#facc15;border:2px solid #111',
  pin: 'width:12px;height:12px;border-radius:50%;background:#a855f7;border:2px solid #fff',
  subway: 'width:12px;height:12px;border-radius:3px;background:#16a34a;border:2px solid #fff',
  bus: 'width:12px;height:12px;border-radius:3px;background:#2563eb;border:2px solid #fff',
  exit: 'min-width:18px;height:18px;padding:0 3px;box-sizing:border-box;border-radius:9px;background:#16a34a;border:2px solid #fff;color:#fff;font:700 10px/14px system-ui;text-align:center',
  exitDot: 'width:7px;height:7px;border-radius:50%;background:#16a34a;border:1px solid #fff',
};

export default function MiniMap({
  center,
  markers,
  line,
  follow = true,
  zoom = 15,
  interactive = true,
  bearing = 0,
  padTop = 0,
  attribution = true,
  onPick,
}: Props) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibreMap | null>(null);
  const markerRefs = useRef<globalThis.Map<string, Marker>>(new globalThis.Map());
  const loaded = useRef(false);
  const pickRef = useRef(onPick);
  const followRef = useRef(follow);

  useEffect(() => {
    pickRef.current = onPick;
  }, [onPick]);

  useEffect(() => {
    if (!el.current) return;
    const m = new MapLibreMap({
      container: el.current,
      style: STYLE,
      center: [center.lng, center.lat],
      zoom,
      bearing,
      interactive,
      attributionControl: attribution ? { compact: true } : false,
      // 더블클릭은 핑 찍기에 쓰므로 확대는 끈다. 확대·축소는 마우스 휠 / 트랙패드 두 손가락 위아래(scrollZoom 기본값)
      doubleClickZoom: false,
    });
    m.on('load', () => {
      loaded.current = true;
      m.addSource('route', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      m.addLayer({
        id: 'route',
        type: 'line',
        source: 'route',
        paint: { 'line-color': ['get', 'color'], 'line-width': 5, 'line-opacity': 0.8 },
      });
    });
    m.on('dblclick', (e: MapMouseEvent) => pickRef.current?.({ lat: e.lngLat.lat, lng: e.lngLat.lng }));
    map.current = m;
    const refs = markerRefs.current;
    return () => {
      refs.forEach((mk) => mk.remove());
      refs.clear();
      m.remove();
      map.current = null;
      loaded.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!follow) return;
    map.current?.easeTo({
      center: [center.lng, center.lat],
      bearing,
      padding: { top: padTop, bottom: 0, left: 0, right: 0 },
      duration: 250,
    });
  }, [center.lat, center.lng, follow, bearing, padTop]);

  const interactiveRef = useRef(interactive);
  const labelRef = useRef<globalThis.Map<string, string>>(new globalThis.Map());

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    labelRef.current = new globalThis.Map(markers.filter((x) => x.label).map((x) => [x.id, x.label!]));
    const refs = markerRefs.current;
    const seen = new Set<string>();
    for (const mk of markers) {
      seen.add(mk.id);
      let marker = refs.get(mk.id);
      if (!marker) {
        let node: HTMLDivElement;
        if (mk.heading !== undefined) {
          node = mk.variant === 'arrow' ? arrowElement() : headingElement();
        } else {
          node = document.createElement('div');
          node.style.cssText = MARKER_STYLE[mk.kind];
          if (mk.badge) node.textContent = mk.badge;
        }
        // 큰 지도(조작 가능)에서는 마커를 누르면 이름을 보여 준다
        if (mk.label && interactiveRef.current) {
          node.style.cursor = 'pointer';
          node.style.pointerEvents = 'auto';
          node.addEventListener('click', (e) => {
            e.stopPropagation();
            const label = labelRef.current.get(mk.id) ?? mk.label!;
            new Popup({ closeButton: false, offset: 14, className: 'transit-popup' })
              .setLngLat(markerRefs.current.get(mk.id)!.getLngLat())
              .setText(label)
              .addTo(m);
          });
        }
        marker = new Marker({ element: node, rotationAlignment: 'map', rotation: mk.heading ?? 0 })
          .setLngLat([mk.position.lng, mk.position.lat])
          .addTo(m);
        refs.set(mk.id, marker);
      } else {
        marker.setLngLat([mk.position.lng, mk.position.lat]);
        if (mk.heading !== undefined) marker.setRotation(mk.heading);
      }
    }
    refs.forEach((marker, id) => {
      if (!seen.has(id)) {
        marker.remove();
        refs.delete(id);
      }
    });
  }, [markers]);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const apply = () => {
      const src = m.getSource('route') as GeoJSONSource | undefined;
      src?.setData({
        type: 'FeatureCollection',
        features: line
          ? [
              {
                type: 'Feature',
                properties: { color: line.color },
                geometry: { type: 'LineString', coordinates: line.points.map((p) => [p.lng, p.lat]) },
              },
            ]
          : [],
      });
    };
    if (loaded.current) apply();
    else m.once('load', apply);
    // 따라가지 않는 지도(탑승 화면)는 노선 전체가 보이게 한 번 맞춘다. 그 뒤로는 사용자가 자유롭게 움직인다
    if (!followRef.current && line && line.points.length > 1) {
      const b = new LngLatBounds();
      line.points.forEach((p) => b.extend([p.lng, p.lat]));
      m.fitBounds(b, { padding: { top: 80, bottom: 200, left: 80, right: 80 }, maxZoom: 16, duration: 0 });
    }
  }, [line]);

  return <div ref={el} className="h-full w-full" />;
}
