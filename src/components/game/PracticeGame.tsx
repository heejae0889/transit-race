'use client';

// 연습하기: 문제 번호의 판을 받고, 출발지·도착지에 로드뷰가 있는지 확인한 뒤 시작한다 (없으면 다른 문제)
import { useEffect, useState } from 'react';
import { randomSeed } from '@/game/problem';
import type { Round } from '@/game/data/rounds';
import GameClient from './GameClient';
import { makeRound, problemHasRoadview, rememberSeed } from './problemSetup';
import { LoadingScreen } from './RegionDataProvider';

export default function PracticeGame({ seed: firstSeed }: { seed: number }) {
  const [seed, setSeed] = useState(firstSeed);
  const [game, setGame] = useState<{ seed: number; round: Round } | null>(null);
  const [error, setError] = useState<{ seed: number; message: string } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    (async () => {
      const round = await makeRound(seed);
      if (!(await problemHasRoadview(round.problem))) {
        if (alive) setSeed(randomSeed()); // 로드뷰가 없는 곳이면 다른 문제
        return;
      }
      if (!alive) return;
      rememberSeed(seed); // 새로고침·공유하면 같은 문제
      setGame({ seed, round });
    })().catch((e: Error) => alive && setError({ seed, message: e.message }));
    return () => {
      alive = false;
    };
  }, [seed, attempt]);

  if (error?.seed === seed)
    return (
      <LoadingScreen
        error={error.message}
        onRetry={() => {
          setError(null);
          setAttempt((n) => n + 1);
        }}
      />
    );
  if (game?.seed !== seed) return <LoadingScreen text="문제를 고르는 중…" />;
  return <GameClient key={seed} round={game.round} onNewGame={() => setSeed(randomSeed())} />;
}
