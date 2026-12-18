'use client';

// 게임 화면 전체에 지역 데이터(정류장·노선)를 나눠 준다. 받는 동안은 불러오는 화면을 보여 준다
import { createContext, useContext, useEffect, useState } from 'react';
import { loadRegionData } from '@/game/data/loadRegion';
import type { RegionData } from '@/game/data/region';

const Ctx = createContext<RegionData | null>(null);

export function useRegionData(): RegionData {
  const d = useContext(Ctx);
  if (!d) throw new Error('RegionDataProvider 안에서만 쓸 수 있어요');
  return d;
}

export default function RegionDataProvider({ children }: { children: React.ReactNode }) {
  const [data, setData] = useState<RegionData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    loadRegionData()
      .then((d) => alive && setData(d))
      .catch((e: Error) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [attempt]);

  if (data) return <Ctx.Provider value={data}>{children}</Ctx.Provider>;
  return (
    <div className="flex h-screen flex-col items-center justify-center bg-black px-6 text-center text-white">
      {error ? (
        <>
          <p>{error}</p>
          <button
            onClick={() => {
              setError(null);
              setAttempt((n) => n + 1);
            }}
            className="mt-4 rounded-full border-2 border-white/30 px-5 py-2 hover:border-white/60"
          >
            다시 시도
          </button>
        </>
      ) : (
        <p className="text-sm text-white/70">게임 데이터를 불러오는 중…</p>
      )}
    </div>
  );
}
