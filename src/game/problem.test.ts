import { describe, expect, it } from 'vitest';
import { GANGNAM_DATA as D } from './data/gangnam';
import { distanceMeters, inPolygon } from './geo';
import { PROBLEM_RULES, generateProblem, rng } from './problem';

const inRegion = (p: { lat: number; lng: number }) =>
  p.lat >= D.region.minLat && p.lat <= D.region.maxLat && p.lng >= D.region.minLng && p.lng <= D.region.maxLng;

describe('무작위 문제', () => {
  it('같은 시드면 같은 문제, 다른 시드면 다른 문제', () => {
    expect(generateProblem(D, D.region, 42, D.area)).toEqual(generateProblem(D, D.region, 42, D.area));
    expect(generateProblem(D, D.region, 42, D.area).start).not.toEqual(generateProblem(D, D.region, 43, D.area).start);
    const r = rng(7);
    expect(r()).toBe(rng(7)());
  });

  it('시드 200개: 출발·도착은 지역 안, 거리·제한 시간·출발 시각이 규칙 안', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const p = generateProblem(D, D.region, seed, D.area);
      const d = distanceMeters(p.start, p.destination);
      expect(inRegion(p.start) && inRegion(p.destination), `seed ${seed}`).toBe(true);
      // 강남구 경계선 안 (한강 북쪽·서초·송파로 나가지 않음)
      expect(inPolygon(p.start, D.area!.polygon) && inPolygon(p.destination, D.area!.polygon), `seed ${seed}`).toBe(true);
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

describe('경계선', () => {
  it('강남역 동쪽·삼성역은 강남구, 교대역·구의역·송파역은 아니다', () => {
    const poly = D.area!.polygon;
    expect(inPolygon({ lat: 37.4979, lng: 127.0305 }, poly)).toBe(true); // 강남역 동쪽(역삼동)
    expect(inPolygon({ lat: 37.5088, lng: 127.0631 }, poly)).toBe(true); // 삼성역
    expect(inPolygon({ lat: 37.4939, lng: 127.0144 }, poly)).toBe(false); // 교대역 (서초구)
    expect(inPolygon({ lat: 37.5371, lng: 127.0858 }, poly)).toBe(false); // 구의역 (광진구)
    expect(inPolygon({ lat: 37.4995, lng: 127.1121 }, poly)).toBe(false); // 송파역 (송파구)
  });
});
