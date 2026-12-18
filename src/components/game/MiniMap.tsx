'use client';

import { useEffect, useRef } from 'react';
import { LngLatBounds, Map as MapLibreMap, Marker, Popup, setWorkerUrl, type ExpressionSpecification, type GeoJSONSource, type MapMouseEvent, type MapOptions } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { LatLng } from '@/game/geo';

// worker 파일은 npm install 때 public/으로 복사된다 (scripts/copy-maplibre-worker.mjs)
setWorkerUrl('/maplibre-gl-worker.mjs');

export type MapMarker = {
  id: string;
  position: LatLng;
  kind: 'me' | 'opponent' | 'destination' | 'pin' | 'subway' | 'train' | 'express' | 'bus' | 'exit' | 'exitDot';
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

// 지도: OpenFreeMap (OpenStreetMap 데이터의 벡터 타일, 무료·키 없음·사용량 제한 없음).
// 다른 지도 서비스로 바꾸려면 NEXT_PUBLIC_MAP_STYLE_URL 에 스타일 주소를 넣는다.
const STYLE: MapOptions['style'] = process.env.NEXT_PUBLIC_MAP_STYLE_URL || 'https://tiles.openfreemap.org/styles/liberty';
/** 글자는 한국어 이름만 (기본 스타일은 로마자 + 한글을 같이 쓴다) */
const KOREAN_NAME: ExpressionSpecification = ['coalesce', ['get', 'name:nonlatin'], ['get', 'name']];
/** 대중교통 장소(버스 정류장, 철도역, 지하철 출구)가 아닌 것 */
const NOT_TRANSIT: ExpressionSpecification = [
  'all',
  ['!', ['match', ['get', 'class'], ['bus', 'rail', 'railway'], true, false]],
  ['!', ['match', ['get', 'subclass'], ['bus_stop', 'bus_station', 'station', 'halt', 'subway_entrance', 'tram_stop'], true, false]],
];

/**
 * 기본 스타일을 게임에 맞게 고친다
 *  - 이름을 쓰는 글자 층은 한국어 이름으로 (도로 번호 표지판 같은 건 그대로)
 *  - 입체(3D)로 솟은 건물은 납작한 건물 모양으로 바꾼다
 *  - 지도에 원래 있는 버스 정류장·역·출구 표시는 숨긴다 (게임이 자기 표시를 따로 그려서 겹쳐 보인다)
 */
function applyStyleTweaks(m: MapLibreMap) {
  for (const layer of m.getStyle().layers ?? []) {
    if (layer.type === 'symbol') {
      if ('source-layer' in layer && layer['source-layer'] === 'poi') {
        const f = m.getFilter(layer.id);
        m.setFilter(layer.id, f ? ['all', f as ExpressionSpecification, NOT_TRANSIT] : NOT_TRANSIT);
      }
      const field = m.getLayoutProperty(layer.id, 'text-field');
      if (field && JSON.stringify(field).includes('"name')) m.setLayoutProperty(layer.id, 'text-field', KOREAN_NAME);
    } else if (layer.type === 'fill-extrusion') {
      m.setLayoutProperty(layer.id, 'visibility', 'none');
      const flatId = `${layer.id}-flat`;
      if (m.getLayer(flatId)) continue;
      m.addLayer(
        {
          id: flatId,
          type: 'fill',
          source: layer.source,
          ...(layer['source-layer'] ? { 'source-layer': layer['source-layer'] } : {}),
          ...(layer.minzoom !== undefined ? { minzoom: layer.minzoom } : {}),
          paint: { 'fill-color': '#dfdbd5', 'fill-outline-color': '#c9c3ba' },
        },
        layer.id,
      );
    }
  }
}

const MARKER_STYLE: Record<MapMarker['kind'], string> = {
  me: 'width:16px;height:16px;border-radius:50%;background:#0ea5e9;border:3px solid #fff;box-shadow:0 0 0 2px #0ea5e9',
  opponent: 'width:14px;height:14px;border-radius:50%;background:#f43f5e;border:3px solid #fff',
  destination: 'width:18px;height:18px;transform:rotate(45deg);background:#facc15;border:2px solid #111',
  pin: 'width:12px;height:12px;border-radius:50%;background:#a855f7;border:2px solid #fff',
  subway: 'width:12px;height:12px;border-radius:3px;background:#16a34a;border:2px solid #fff',
  // 기차역 (일반열차만 서는 역)
  train: 'width:13px;height:13px;border-radius:3px;background:#dc2626;border:2px solid #fff',
  // KTX·SRT·ITX가 서는 역 (나중에 고속·시외버스 터미널도): 크고 진한 빨강
  express: 'width:17px;height:17px;border-radius:4px;background:#b91c1c;border:3px solid #fff;box-shadow:0 0 0 1px #7f1d1d',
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
      attributionControl: attribution ? { compact: true } : false, // 출처 문구는 지도 스타일(OpenFreeMap)이 넣어 준다
      // 더블클릭은 핑 찍기에 쓰므로 확대는 끈다. 확대·축소는 마우스 휠 / 트랙패드 두 손가락 위아래(scrollZoom 기본값)
      doubleClickZoom: false,
    });
    m.on('load', () => {
      loaded.current = true;
      applyStyleTweaks(m);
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
