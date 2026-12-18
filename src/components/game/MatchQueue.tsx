'use client';

// 랜덤 매칭 대기 화면: 대기열에 들어가 있다가, 묶이면 그 방으로 간다 (규칙은 multiplayer/match.ts)
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { MATCH_MAX, MATCH_QUEUE, MATCH_START_DELAY_MS, MATCH_WAIT_MS, myMatch, pickMatch, waitingPlayers } from '@/multiplayer/match';
import { makeTransport, myPlayerId, newRoomCode, type MatchPlan, type PlayerMeta, type RoomPlayer } from '@/multiplayer/room';
import { loadName } from '@/multiplayer/useRoom';
import { pickPlayableSeed } from './problemSetup';

/** 매칭된 방 주소: n = 인원, seed·start = 첫 판 문제와 출발 시각 (들어가자마자 그 판으로 시작) */
export const matchRoomUrl = (m: MatchPlan) => `/play?room=${m.code}&n=${m.ids.length}&seed=${m.seed}&start=${m.startAt}`;

export default function MatchQueue() {
  const [myId] = useState(myPlayerId);
  const [players, setPlayers] = useState<RoomPlayer[]>([]);
  // 대기 명단이 2명 이상이 된 시각 (그때부터 조금 더 모은다)
  const [pairSince, setPairSince] = useState<number | null>(null);
  const [status, setStatus] = useState<'connecting' | 'waiting' | 'error'>('connecting');
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const meta = useRef<PlayerMeta | null>(null);
  const transport = useRef<ReturnType<typeof makeTransport> | null>(null);
  // 내가 묶는 사람일 때: 문제는 미리 골라 둔다 (로드뷰 확인에 몇 초 걸려서)
  const seedPick = useRef<Promise<number> | null>(null);
  const planning = useRef(false);

  useEffect(() => {
    const t = makeTransport(MATCH_QUEUE, myId);
    transport.current = t;
    meta.current = { name: loadName(), joinedAt: Date.now(), round: null, result: null, match: null };
    const onChange = (list: RoomPlayer[]) => {
      setPlayers(list);
      const n = waitingPlayers(list).length;
      setPairSince((prev) => (n >= 2 ? (prev ?? Date.now()) : null));
    };
    t.connect(meta.current, { onChange, onPosition: () => {}, onChat: () => {} })
      .then(() => setStatus('waiting'))
      .catch((e: Error) => {
        setStatus('error');
        setError(e.message);
      });
    const bye = () => void t.leave();
    window.addEventListener('pagehide', bye);
    return () => {
      window.removeEventListener('pagehide', bye);
      void t.leave();
    };
  }, [myId]);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, []);

  // 누가 나를 묶었으면 그 방으로. 대기열에서 나가고 새로 불러온다 (방 화면이 깨끗하게 시작하도록)
  const mine = myMatch(players, myId);
  const mineUrl = mine ? matchRoomUrl(mine) : null;
  const mineCode = mine?.code;
  const mineSize = mine?.ids.length ?? 0;
  useEffect(() => {
    if (!mineUrl) return;
    const go = () => {
      void transport.current?.leave();
      window.location.assign(mineUrl);
    };
    // 내가 묶었으면 다른 사람들이 볼 시간을 조금 주고 간다
    const id = setTimeout(go, mineCode === meta.current?.match?.code ? 1000 : 0);
    return () => clearTimeout(id);
  }, [mineUrl, mineCode]);

  // 내가 대기열 맨 앞이면 묶는다
  useEffect(() => {
    if (status !== 'waiting' || mineCode || planning.current) return;
    const waiting = waitingPlayers(players);
    if (waiting.length >= 2 && waiting[0].id === myId && !seedPick.current) seedPick.current = pickPlayableSeed();
    const ids = pickMatch(players, myId, now, pairSince);
    if (!ids || !seedPick.current) return;
    planning.current = true;
    void seedPick.current.then((seed) => {
      if (!meta.current) return;
      const match: MatchPlan = { code: newRoomCode(), ids, seed, startAt: Date.now() + MATCH_START_DELAY_MS };
      meta.current = { ...meta.current, match };
      void transport.current?.update(meta.current);
    });
  }, [players, now, myId, status, pairSince, mineCode]);

  const waitingCount = waitingPlayers(players).length;
  const left = pairSince === null ? 0 : Math.max(0, Math.ceil((MATCH_WAIT_MS - (now - pairSince)) / 1000));

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#2a2c30] px-6 text-center text-white">
      {status === 'error' ? (
        <p>{error}</p>
      ) : mine ? (
        <>
          <p className="text-3xl font-bold text-yellow-300">상대를 찾았어요</p>
          <p className="mt-3 text-white/70">{mineSize}명이 같은 방으로 들어가는 중…</p>
        </>
      ) : (
        <>
          <span className="mb-6 h-3 w-3 animate-ping rounded-full bg-yellow-300" aria-hidden />
          <p className="text-3xl font-bold">상대를 찾는 중</p>
          <p className="mt-3 text-white/70">
            {status === 'connecting'
              ? '대기열에 들어가는 중…'
              : waitingCount >= 2
                ? `${waitingCount}명 모였어요 · ${left}초 뒤 출발 (최대 ${MATCH_MAX}명)`
                : '다른 사람이 들어오면 바로 같이 출발해요'}
          </p>
        </>
      )}
      <Link href="/" className="mt-10 rounded-full border-2 border-white/30 px-6 py-3 text-white/90 hover:border-white/60 hover:text-white">
        {status === 'error' ? '첫 화면으로' : '그만 찾기'}
      </Link>
    </div>
  );
}
