import { afterEach, describe, expect, it, vi } from 'vitest';

// Supabase 응답을 흉내 낸다
const state: { row: unknown; rowError: unknown; rpc: unknown; rpcError: unknown; rpcCalls: number } = {
  row: null,
  rowError: null,
  rpc: null,
  rpcError: null,
  rpcCalls: 0,
};
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: state.row, error: state.rowError }) }) }) }),
    rpc: async () => {
      state.rpcCalls++;
      return { data: state.rpc, error: state.rpcError };
    },
  }),
}));

async function load(env: boolean) {
  vi.resetModules();
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', env ? 'https://x.supabase.co' : '');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', env ? 'sb_publishable_x' : '');
  const { loadRegionData } = await import('./loadRegion');
  return loadRegionData('seoul');
}

afterEach(() => {
  vi.unstubAllEnvs();
  Object.assign(state, { row: null, rowError: null, rpc: null, rpcError: null, rpcCalls: 0 });
});

describe('지역 데이터 불러오기', () => {
  it('DB 설정이 없거나, 표나 지역이 아직 없으면 앱에 들어 있는 강남 데이터', async () => {
    expect((await load(false)).regionId).toBe('seoul-gangnam');
    state.rowError = { code: 'PGRST205', message: 'Could not find the table' };
    expect((await load(true)).regionId).toBe('seoul-gangnam');
    state.rowError = null;
    state.row = null;
    expect((await load(true)).regionId).toBe('seoul-gangnam');
  });

  it('지역이 있으면 DB에서 받고, 그 밖의 오류는 다시 시도하게 한다', async () => {
    state.row = { generated_at: '2026-12-18T00:00:00+00:00' };
    state.rpc = { regionId: 'seoul', stops: [], routes: [] };
    expect((await load(true)).regionId).toBe('seoul');
    expect(state.rpcCalls).toBe(1);
    state.rowError = { code: '500', message: 'network' };
    await expect(load(true)).rejects.toThrow(/불러오지 못했어요/);
  });
});
