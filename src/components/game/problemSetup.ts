// 문제 고르기 (혼자 하기 · 멀티플레이 방장 공통)
import { loadRound } from '@/game/data/loadRegion';
import type { Round } from '@/game/data/rounds';
import type { LatLng } from '@/game/geo';
import { randomSeed } from '@/game/problem';
import type { Problem } from '@/game/sampleData';
import { KAKAO_JS_KEY, hasRoadviewNear } from './kakao';

/** 개발 모드에서만: /play?at=위도,경도 로 시작 위치를 바꿔 테스트한다 */
function devStart(): LatLng | null {
  if (process.env.NODE_ENV === 'production' || typeof window === 'undefined') return null;
  const m = new URLSearchParams(window.location.search).get('at')?.split(',').map(Number);
  return m && m.length === 2 && m.every(Number.isFinite) ? { lat: m[0], lng: m[1] } : null;
}

/** 주소의 ?seed= 로 같은 문제를 다시 풀 수 있다. 없으면 무작위 */
export function seedFromUrl(search?: string): number {
  if (search === undefined && typeof window === 'undefined') return randomSeed();
  const raw = new URLSearchParams(search ?? window.location.search).get('seed');
  const v = raw === null || raw.trim() === '' ? NaN : Number(raw);
  return Number.isInteger(v) && v >= 0 ? v : randomSeed();
}

/** 문제 번호의 판 (문제 + 주변 데이터) */
export async function makeRound(seed: number): Promise<Round> {
  const r = await loadRound(seed);
  const at = devStart();
  return at ? { ...r, problem: { ...r.problem, start: at } } : r;
}

/** 지금 문제의 시드를 주소에 적어 둔다 (새로고침·공유하면 같은 문제) */
export function rememberSeed(seed: number) {
  const url = new URL(window.location.href);
  url.searchParams.set('seed', String(seed));
  window.history.replaceState(null, '', url);
}

/** 출발지·도착지에 로드뷰 사진이 있는지 (카카오 키가 없으면 확인하지 않고 통과) */
export async function problemHasRoadview(p: Problem): Promise<boolean> {
  if (!KAKAO_JS_KEY) return true;
  const [a, b] = await Promise.all([hasRoadviewNear(p.start, 30), hasRoadviewNear(p.destination, 25)]);
  return a && b;
}

/** 로드뷰가 확인된 문제의 시드 (멀티플레이 방장이 모두에게 나눠 줄 문제) */
export async function pickPlayableSeed(tries = 8): Promise<number> {
  let seed = randomSeed();
  for (let i = 0; i < tries; i++) {
    if (await problemHasRoadview((await makeRound(seed)).problem)) return seed;
    seed = randomSeed();
  }
  return seed;
}
