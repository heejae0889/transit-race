import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { GANGNAM_DATA } from './gangnam';
import { fetchRound, isMissingInDb } from './rounds';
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
    expect(calls).toEqual(['game_pick_problem', 'game_area_data', 'game_pick_problem', 'game_area_data']);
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
