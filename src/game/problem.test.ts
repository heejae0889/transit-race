import { describe, expect, it } from 'vitest';
import { GANGNAM_DATA as D } from './data/gangnam';
import { distanceMeters } from './geo';
import { PROBLEM_RULES, generateProblem, rng } from './problem';

const inRegion = (p: { lat: number; lng: number }) =>
  p.lat >= D.region.minLat && p.lat <= D.region.maxLat && p.lng >= D.region.minLng && p.lng <= D.region.maxLng;

describe('무작위 문제', () => {
  it('같은 시드면 같은 문제, 다른 시드면 다른 문제', () => {
    expect(generateProblem(D, D.region, 42)).toEqual(generateProblem(D, D.region, 42));
    expect(generateProblem(D, D.region, 42).start).not.toEqual(generateProblem(D, D.region, 43).start);
    const r = rng(7);
    expect(r()).toBe(rng(7)());
  });

  it('시드 200개: 출발·도착은 지역 안, 거리·제한 시간·출발 시각이 규칙 안', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const p = generateProblem(D, D.region, seed);
      const d = distanceMeters(p.start, p.destination);
      expect(inRegion(p.start) && inRegion(p.destination), `seed ${seed}`).toBe(true);
      expect(d, `seed ${seed}`).toBeGreaterThanOrEqual(PROBLEM_RULES.minDistanceM);
      expect(d, `seed ${seed}`).toBeLessThanOrEqual(PROBLEM_RULES.maxDistanceM);
      expect(p.timeLimitSec).toBeGreaterThanOrEqual(PROBLEM_RULES.timeMinSec);
      expect(p.timeLimitSec).toBeLessThanOrEqual(PROBLEM_RULES.timeMaxSec);
      expect(p.startMinute).toBeGreaterThanOrEqual(PROBLEM_RULES.earliestStart);
      expect(p.startMinute).toBeLessThanOrEqual(PROBLEM_RULES.latestStart);
      expect(p.destinationName).toMatch(/근처$/);
      expect(p.seed).toBe(seed);
    }
  });
});
