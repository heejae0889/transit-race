import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { GANGNAM_DATA } from './gangnam';
import { fetchRound, isMissingInDb, joinPieces, regionFrom, isCovered, boxAround } from './rounds';
import type { DataRoute } from '../sampleData';
import { timeLimitFor } from '../problem';
import { distanceMeters } from '../geo';

// 강남 데이터로 DB 흉내: 정해진 두 구간을 고르고, 범위 안 데이터를 돌려준다
function fakeDb(opts: { pickError?: { code: string; message: string }; pick?: unknown; overlap?: boolean }) {
  const s = GANGNAM_DATA.stops;
  const seg = (i: number) => ({ a: s[i].position, b: s[i + 1].position });
  const calls: string[] = [];
  const db = {
    rpc: async (name: string, args: Record<string, number>) => {
      calls.push(name);
      if (name === 'game_pick_problem')
        return { data: opts.pick === undefined ? { start: seg(0), destination: seg(400) } : opts.pick, error: opts.pickError ?? null };
      if (name === 'game_area_data') {
        const inBox = (p: { lat: number; lng: number }) => p.lat >= args.min_lat && p.lat <= args.max_lat && p.lng >= args.min_lng && p.lng <= args.max_lng;
        return {
          data: opts.overlap
            ? {
                // 서울 버스 + 수도권 지하철처럼 지역이 겹치면 같은 정류장·노선이 두 번 올 수 있다
                stops: [...s.filter((x) => inBox(x.position)), ...s.filter((x) => inBox(x.position))],
                routes: [...GANGNAM_DATA.routes.slice(0, 5), ...GANGNAM_DATA.routes.slice(0, 5)],
                regions: [
                  { id: 'seoul', name: '서울', fares: 'capital', sources: { bus: '서울 엑셀' }, generatedAt: 'v1' },
                  { id: 'capital-subway', name: '수도권 지하철', fares: 'capital', sources: { subway: 'OSM' }, generatedAt: 'v2' },
                ],
              }
            : { stops: s.filter((x) => inBox(x.position)), routes: GANGNAM_DATA.routes.slice(0, 5), regions: [{ id: 'seoul', name: '서울', fares: 'capital', sources: {}, generatedAt: 'v1' }] },
          error: null,
        };
      }
      return { data: null, error: { code: '?', message: 'unknown' } };
    },
  } as unknown as SupabaseClient;
  return { db, calls };
}

describe('전국 문제 (DB가 고른 구간 + 주변 데이터)', () => {
  it('같은 번호면 같은 문제, 고른 구간 위의 점에서 출발한다', async () => {
    const { db, calls } = fakeDb({});
    const a = await fetchRound(db, 42);
    const b = await fetchRound(db, 42);
    // 기차(통째로 받는 지역)는 처음 한 번만 묻는다. 가까운 문제라 주변은 한 범위
    expect(calls).toEqual(['game_pick_problem', 'game_region_data', 'game_area_data', 'game_pick_problem', 'game_area_data']);
    expect(a?.problem).toEqual(b?.problem);
    const s0 = GANGNAM_DATA.stops[0].position;
    expect(distanceMeters(a!.problem.start, s0)).toBeLessThan(distanceMeters(GANGNAM_DATA.stops[0].position, GANGNAM_DATA.stops[1].position) + 1);
    expect(a?.data.regionName).toBe('서울');
    expect(a?.problem.title).toContain('→');
  });

  it('DB에 함수가 없거나 구간이 없으면 null (예전 방식으로 대신), 그 밖의 오류는 던진다', async () => {
    expect(await fetchRound(fakeDb({ pickError: { code: 'PGRST202', message: 'Could not find the function' } }).db, 1)).toBeNull();
    expect(await fetchRound(fakeDb({ pick: null }).db, 1)).toBeNull();
    await expect(fetchRound(fakeDb({ pickError: { code: '57014', message: 'timeout' } }).db, 1)).rejects.toThrow();
    expect(isMissingInDb({ code: '42883', message: 'function does not exist' })).toBe(true);
    expect(isMissingInDb(null)).toBe(false);
  });

  it('지역이 겹쳐 같은 id가 두 번 와도 한 번만 쓰고, 출처는 합친다', async () => {
    const { db } = fakeDb({ overlap: true });
    const r = await fetchRound(db, 7);
    const ids = r!.data.stops.map((x) => x.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(r!.data.routes.length).toBe(5);
    expect(r!.data.sources).toEqual({ bus: '서울 엑셀', subway: 'OSM' });
    expect(r!.data.generatedAt).toBe('v2');
  });
});

describe('노선 조각 잇기', () => {
  const full: DataRoute = {
    id: 'r', mode: 'city_bus', name: '1', color: '#000', headwayMin: 10,
    stopIds: ['a', 'b', 'c', 'd', 'e', 'f'], segmentMin: [1, 2, 3, 4, 5], segmentKm: [0.1, 0.2, 0.3, 0.4, 0.5],
  };
  const piece = (lo: number, hi: number): DataRoute => ({
    ...full, offset: lo, stopIds: full.stopIds.slice(lo, hi + 1), segmentMin: full.segmentMin.slice(lo, hi), segmentKm: full.segmentKm.slice(lo, hi),
  });
  it('겹치는 조각은 하나로 잇는다 (순서와 상관없이)', () => {
    const [r] = joinPieces([piece(2, 5), piece(0, 3)]);
    expect(r.stopIds).toEqual(full.stopIds);
    expect(r.segmentMin).toEqual(full.segmentMin);
    expect(r.segmentKm).toEqual(full.segmentKm);
    expect(r.id).toBe('r');
  });
  it('떨어진 조각은 따로 두고 id를 나눈다, 통째로 받은 노선이 있으면 그것만', () => {
    const out = joinPieces([piece(0, 1), piece(3, 5)]);
    expect(out.map((r) => r.id)).toEqual(['r@0', 'r@3']);
    expect(out[1].stopIds).toEqual(['d', 'e', 'f']);
    expect(joinPieces([piece(0, 1), full])).toEqual([full]);
    expect(joinPieces([piece(1, 4), piece(2, 3)])[0].stopIds).toEqual(['b', 'c', 'd', 'e']);
  });
  it('조각을 모아 데이터로: 정류장은 한 번, 받은 범위 안쪽인지', () => {
    const s = (id: string) => ({ id, kind: 'bus_stop' as const, name: id, position: { lat: 37.5, lng: 127 } });
    const box = boxAround([{ lat: 37.5, lng: 127 }]);
    const d = regionFrom(
      [
        { stops: [s('a'), s('b')], routes: [piece(0, 3)], regions: [] },
        { stops: [s('b'), s('c')], routes: [piece(2, 5)], regions: [] },
      ],
      [box],
    );
    expect(d.stops.map((x) => x.id)).toEqual(['a', 'b', 'c']);
    expect(d.routes).toHaveLength(1);
    expect(isCovered({ lat: 37.5, lng: 127 }, [box])).toBe(true);
    expect(isCovered({ lat: 37.545, lng: 127 }, [box])).toBe(false); // 가장자리 가까이
  });
});

describe('제한 시간', () => {
  it('동네 안은 예전 그대로, 멀면 길어지되 20분을 넘지 않는다', () => {
    expect(timeLimitFor(3)).toBe(240);
    expect(timeLimitFor(8)).toBe(390);
    expect(timeLimitFor(325)).toBeGreaterThan(timeLimitFor(50));
    expect(timeLimitFor(2000)).toBe(1200);
  });
});
