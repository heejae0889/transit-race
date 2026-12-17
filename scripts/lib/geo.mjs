// 거리·범위 계산 (데이터 스크립트 공통)
export const rad = (d) => (d * Math.PI) / 180;

/** 두 점 사이 거리 (m) */
export function distM(a, b) {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}

/** 범위를 사방으로 pad(도)만큼 넓힌다 */
export const padBox = (b, pad) => ({ minLat: b.minLat - pad, maxLat: b.maxLat + pad, minLng: b.minLng - pad, maxLng: b.maxLng + pad });

export const inBox = (b) => (p) => p.lat >= b.minLat && p.lat <= b.maxLat && p.lng >= b.minLng && p.lng <= b.maxLng;

/** Overpass bbox 문자열 (남,서,북,동) */
export const overpassBbox = (b) => [b.minLat, b.minLng, b.maxLat, b.maxLng].join(',');

export const r1 = (x) => Math.round(x * 10) / 10;
export const r6 = (x) => Math.round(x * 1e6) / 1e6;
