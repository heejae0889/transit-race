// 위치·거리·방향 계산 (지역과 무관하게 전국 어디서나 동작)

export type LatLng = { lat: number; lng: number };

const EARTH_RADIUS_M = 6_371_000;
const toRad = (deg: number) => (deg * Math.PI) / 180;
const toDeg = (rad: number) => (rad * 180) / Math.PI;

/** 두 좌표 사이의 직선 거리 (m). 하버사인 공식 */
export function distanceMeters(a: LatLng, b: LatLng): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** a에서 b를 바라보는 방위각 (0 = 북, 90 = 동, 0~360) */
export function bearingDeg(a: LatLng, b: LatLng): number {
  const φ1 = toRad(a.lat);
  const φ2 = toRad(b.lat);
  const Δλ = toRad(b.lng - a.lng);
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

/** 각도를 -180 ~ 180 범위로 정리 */
export function normalizeAngle(deg: number): number {
  const d = ((deg % 360) + 360) % 360;
  return d > 180 ? d - 360 : d;
}

/** 지정한 방위각 쪽으로 distance(m)만큼 이동한 좌표 */
export function offsetPoint(from: LatLng, bearing: number, distance: number): LatLng {
  const δ = distance / EARTH_RADIUS_M;
  const θ = toRad(bearing);
  const φ1 = toRad(from.lat);
  const λ1 = toRad(from.lng);
  const φ2 = Math.asin(Math.sin(φ1) * Math.cos(δ) + Math.cos(φ1) * Math.sin(δ) * Math.cos(θ));
  const λ2 =
    λ1 + Math.atan2(Math.sin(θ) * Math.sin(δ) * Math.cos(φ1), Math.cos(δ) - Math.sin(φ1) * Math.sin(φ2));
  return { lat: toDeg(φ2), lng: toDeg(λ2) };
}

/** 반경 안에 있는지 (탑승 버튼, 도착 판정, 상대 표시 등에 사용) */
export function isWithin(a: LatLng, b: LatLng, radiusM: number): boolean {
  return distanceMeters(a, b) <= radiusM;
}

/**
 * 나침반 바 계산.
 * cameraPan = 로드뷰 카메라가 바라보는 방위각 (카카오 로드뷰 getViewpoint().pan)
 * 반환: relative = 카메라 정면 기준 핑의 방향 (-180~180, 음수 = 왼쪽)
 *       x = 나침반 바 위 위치 (0~1, 시야 밖이면 가장자리에 붙음), inView = 시야 안 여부
 */
export function compassMarker(
  from: LatLng,
  target: LatLng,
  cameraPan: number,
  fovDeg = 120,
): { relative: number; x: number; inView: boolean; distance: number } {
  const relative = normalizeAngle(bearingDeg(from, target) - cameraPan);
  const half = fovDeg / 2;
  const inView = Math.abs(relative) <= half;
  const clamped = Math.max(-half, Math.min(half, relative));
  return { relative, x: (clamped + half) / fovDeg, inView, distance: distanceMeters(from, target) };
}

/** 다각형(꼭짓점 [경도, 위도] 목록) 안에 점이 있는지 (반직선 교차 수 세기) */
export function inPolygon(p: LatLng, polygon: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i];
    const [xj, yj] = polygon[j];
    if (yi > p.lat !== yj > p.lat && p.lng < ((xj - xi) * (p.lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
