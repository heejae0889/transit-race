// 화면을 더블클릭한 지점 → 그쪽 방위각과 땅 위의 거리
// (로드뷰 사진 속에서 클릭한 바닥 지점까지 이동하기 위한 계산)

const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

/** heading = 화면 정면 방위각, fovDeg = 가로 시야각, x/width = 클릭한 가로 위치 */
export function clickBearing(heading: number, fovDeg: number, x: number, width: number): number {
  const offset = (x - width / 2) / (width / 2); // -1(왼쪽 끝) ~ 1(오른쪽 끝)
  const delta = deg(Math.atan(offset * Math.tan(rad(fovDeg / 2))));
  return (((heading + delta) % 360) + 360) % 360;
}

/** 카카오 로드뷰 확대 단계(-3~3)에 따른 대략적인 가로 시야각 */
export function roadviewFov(zoom: number): number {
  return 110 * Math.pow(0.75, zoom);
}

export const CAMERA_HEIGHT_M = 2.5; // 로드뷰 촬영 카메라 높이 (대략)
export const MAX_CLICK_DISTANCE_M = 60; // 하늘·지평선 근처를 클릭하면 이 거리만큼
export const MIN_CLICK_DISTANCE_M = 3;

/**
 * 클릭한 바닥 지점까지의 거리 (m).
 * lookDownDeg = 카메라가 아래로 숙인 각도 (정면 0, 아래 +), hFovDeg = 가로 시야각
 * y/height, width = 클릭한 세로 위치와 화면 크기
 */
export function clickGroundDistance(
  lookDownDeg: number,
  hFovDeg: number,
  y: number,
  width: number,
  height: number,
): number {
  const vHalf = Math.atan(Math.tan(rad(hFovDeg / 2)) * (height / width));
  const offset = (y - height / 2) / (height / 2); // -1(위) ~ 1(아래)
  const clickDown = deg(Math.atan(offset * Math.tan(vHalf)));
  const depression = lookDownDeg + clickDown;
  if (depression <= 2) return MAX_CLICK_DISTANCE_M;
  const d = CAMERA_HEIGHT_M / Math.tan(rad(depression));
  return Math.min(MAX_CLICK_DISTANCE_M, Math.max(MIN_CLICK_DISTANCE_M, d));
}
