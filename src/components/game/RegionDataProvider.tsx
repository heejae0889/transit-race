'use client';

// 게임 화면 안에서 지금 판의 게임 데이터(주변 정류장·노선)를 나눠 쓴다
import { createContext, useContext, useEffect, useState } from 'react';
import type { RegionData } from '@/game/data/region';
import type { Round } from '@/game/data/rounds';
import { makeRound } from './problemSetup';

export const RegionDataContext = createContext<RegionData | null>(null);

export function useRegionData(): RegionData {
  const d = useContext(RegionDataContext);
  if (!d) throw new Error('게임 화면 안에서만 쓸 수 있어요');
  return d;
}

/** 문제 번호의 판을 받는다 (같은 번호는 한 번만 받는다) */
export function useRound(seed: number | null) {
  const [got, setGot] = useState<{ seed: number; round: Round } | null>(null);
  const [error, setError] = useState<{ seed: number; message: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (seed === null) return;
    let alive = true;
    makeRound(seed)
      .then((round) => alive && setGot({ seed, round }))
      .catch((e: Error) => alive && setError({ seed, message: e.message }));
    return () => {
      alive = false;
    };
  }, [seed, attempt]);
  return {
    round: got && got.seed === seed ? got.round : null,
    error: error && error.seed === seed ? error.message : null,
    retry: () => {
      setError(null);
      setAttempt((n) => n + 1);
    },
  };
}

/** 받는 중·실패 화면 */
export function LoadingScreen({ text = '불러오는 중…', error, onRetry }: { text?: string; error?: string | null; onRetry?: () => void }) {
  return (
    <div className="flex h-screen flex-col items-center justify-center bg-black px-6 text-center text-white">
      {error ? (
        <>
          <p>{error}</p>
          {onRetry && (
            <button onClick={onRetry} className="mt-4 rounded-full border-2 border-white/30 px-5 py-2 hover:border-white/60">
              다시 시도
            </button>
          )}
        </>
      ) : (
        <p className="text-sm text-white/70">{text}</p>
      )}
    </div>
  );
}
