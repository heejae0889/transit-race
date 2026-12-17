// 판별 압축 비율과 시간 변환
//
// 규칙 (기획서 '시간 압축'):
// - 판이 시작될 때 압축 비율을 하나 정하고, 탑승·대기·택시·걷기에 모두 같은 비율을 쓴다.
// - 비율 = 실제 1분이 게임에서 몇 초인지 (secondsPerRealMinute).
// - 그 판에서 가장 긴 탑승 구간이 MAX_RIDE_SECONDS 안에 끝나도록 잡는다. 단, 1분 = 1초보다 느리게는 하지 않는다.
// - 두 플레이어는 같은 실제 시계(벽시계)를 공유하므로, 상대 위치를 실시간으로 비교할 수 있다.

export const MAX_RIDE_SECONDS = 10;
export const MAX_SECONDS_PER_REAL_MINUTE = 1;
/** 너무 빨라져서 화면을 따라가지 못하는 것을 막는 하한 */
export const MIN_SECONDS_PER_REAL_MINUTE = 0.05;

/** 판의 압축 비율 계산. longestRideMinutes = 그 판에서 탈 수 있는 가장 긴 탑승 구간(실제 분) */
export function computeRatio(longestRideMinutes: number): number {
  if (!(longestRideMinutes > 0)) return MAX_SECONDS_PER_REAL_MINUTE;
  const ratio = MAX_RIDE_SECONDS / longestRideMinutes;
  return Math.min(MAX_SECONDS_PER_REAL_MINUTE, Math.max(MIN_SECONDS_PER_REAL_MINUTE, ratio));
}

/** 실제 소요 시간(분) → 게임 화면 시간(초) */
export function toGameSeconds(realMinutes: number, ratio: number): number {
  return realMinutes * ratio;
}

/** 게임에서 흐른 시간(초) → 실제 시간(분). 게임 속 시각 표시(예: 08:23)에 사용 */
export function toRealMinutes(gameSeconds: number, ratio: number): number {
  return gameSeconds / ratio;
}

/** 게임 속 시각 문자열. startMinutes = 문제 시작 시각(자정부터 분, 예: 8:10 → 490) */
export function gameClockLabel(startMinutes: number, elapsedGameSeconds: number, ratio: number): string {
  const total = Math.floor(startMinutes + toRealMinutes(elapsedGameSeconds, ratio));
  const h = Math.floor(total / 60) % 24;
  const m = total % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

// ---- 걷기 ----
// 로드뷰는 플레이어가 직접 클릭하는 속도로 움직이므로, 걷기도 같은 비율이 되도록
// 클릭 한 번에 이동할 거리를 늘린다 (로드뷰 지점 여러 개를 건너뛰는 점프).

export const WALK_METERS_PER_MINUTE = 80; // 성인 보행 속도 약 4.8km/h
export const MIN_STEP_METERS = 8; // 로드뷰 지점 간격 정도
export const MAX_STEP_METERS = 250; // 한 번에 너무 멀리 가서 길을 놓치지 않도록

/**
 * 클릭 한 번에 갈 거리 (m).
 * wallSecondsPerStep = 클릭 한 번(로드뷰 로딩 포함)에 걸리는 실제 화면 시간. 기본 0.6초.
 * 예) 비율 1 → 0.6초 = 실제 0.6분 → 48m / 비율 0.33 → 실제 약 1.8분 → 약 145m
 */
export function walkStepMeters(ratio: number, wallSecondsPerStep = 0.6): number {
  const realMinutes = toRealMinutes(wallSecondsPerStep, ratio);
  const meters = realMinutes * WALK_METERS_PER_MINUTE;
  return Math.min(MAX_STEP_METERS, Math.max(MIN_STEP_METERS, meters));
}
