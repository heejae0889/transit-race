// 화면을 더블클릭한 위치 → 그쪽 방위각
// heading = 화면 정면 방위각, fovDeg = 가로 시야각, x/width = 클릭한 가로 위치
export function clickBearing(heading: number, fovDeg: number, x: number, width: number): number {
  const half = (fovDeg / 2) * (Math.PI / 180);
  const offset = (x - width / 2) / (width / 2); // -1(왼쪽 끝) ~ 1(오른쪽 끝)
  const delta = Math.atan(offset * Math.tan(half)) * (180 / Math.PI);
  return (((heading + delta) % 360) + 360) % 360;
}

/** 카카오 로드뷰 확대 단계(-3~3)에 따른 대략적인 가로 시야각 */
export function roadviewFov(zoom: number): number {
  return 110 * Math.pow(0.75, zoom);
}
