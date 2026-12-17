'use client';

import { useEffect, useRef } from 'react';
import { Map as MapLibreMap, Marker, setWorkerUrl, type GeoJSONSource, type MapMouseEvent, type MapOptions } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { LatLng } from '@/game/geo';

// worker 파일은 npm install 때 public/으로 복사된다 (scripts/copy-maplibre-worker.mjs)
setWorkerUrl('/maplibre-gl-worker.mjs');

export type MapMarker = {
  id: string;
  position: LatLng;
  kind: 'me' | 'opponent' | 'destination' | 'pin' | 'subway' | 'bus';
  label?: string;
};

type Props = {
  center: LatLng;
  markers: MapMarker[];
  /** 그릴 노선 (정류장 좌표 순서) */
  line?: { points: LatLng[]; color: string } | null;
  follow?: boolean;
  zoom?: number;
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
};

export default function MiniMap({ center, markers, line, follow = true, zoom = 15, onPick }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibreMap | null>(null);
  const markerRefs = useRef<globalThis.Map<string, Marker>>(new globalThis.Map());
  const loaded = useRef(false);
  const pickRef = useRef(onPick);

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
      attributionControl: { compact: true },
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
    if (follow) map.current?.easeTo({ center: [center.lng, center.lat], duration: 300 });
  }, [center.lat, center.lng, follow]);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const refs = markerRefs.current;
    const seen = new Set<string>();
    for (const mk of markers) {
      seen.add(mk.id);
      let marker = refs.get(mk.id);
      if (!marker) {
        const node = document.createElement('div');
        node.style.cssText = MARKER_STYLE[mk.kind];
        if (mk.label) node.title = mk.label;
        marker = new Marker({ element: node }).setLngLat([mk.position.lng, mk.position.lat]).addTo(m);
        refs.set(mk.id, marker);
      } else {
        marker.setLngLat([mk.position.lng, mk.position.lat]);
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
  }, [line]);

  return <div ref={el} className="h-full w-full" />;
}
