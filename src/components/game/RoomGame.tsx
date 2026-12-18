'use client';

// 멀티플레이 방: 대기실 → (방장이 출발) → 카운트다운 → 같은 문제로 동시에 출발 → 결과 순위 → 다음 판
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { rankPlayers } from '@/game/rules';
import { transportKind, type PlayerResult } from '@/multiplayer/room';
import { useRoom } from '@/multiplayer/useRoom';
import GameClient, { type RankRow } from './GameClient';
import { pickPlayableSeed } from './problemSetup';
import { LoadingScreen, useRound } from './RegionDataProvider';

/** 매칭된 방에서 아직 안 들어온 사람을 기다리는 시간 */
const MATCH_JOIN_WAIT_MS = 6000;

function useNow(ms: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

export default function RoomGame({
  code,
  matchSize = null,
  matchRound = null,
}: {
  code: string;
  matchSize?: number | null;
  matchRound?: { seed: number; startAt: number } | null;
}) {
  const room = useRoom(code, matchRound);
  const { snap, meta, myId, isHost, startRound, reportResult, positions, sendPosition, chat, sendChat } = room;
  const [busy, setBusy] = useState(false);

  const round = meta.round;
  // 판이 시작된 뒤에 들어온 사람은 다음 판부터 같이 한다
  const playing = round !== null && meta.joinedAt <= round.startAt;

  /**
   * 이번 판 순위: 기권승 → 도착(기록순) → 시간 종료(남은 거리순) → 달리는 중 → 항복 → 나감
   * 항복한 사람은 아직 달리는 사람보다도 뒤라서, 달리는 사람 수만큼 등수가 밀린다
   * 같이 출발한 사람은 지금 방에 없어도(판 도중에 나갔어도) 마지막으로 본 상태로 센다
   */
  const { rows, autoWin } = useMemo(() => {
    if (!round) return { rows: [] as RankRow[], autoWin: false };
    const present = new Set(snap.players.map((p) => p.id));
    const inRound = Object.values(room.everSeen)
      .filter((p) => p.round?.no === round.no && p.joinedAt <= round.startAt)
      .sort((a, b) => a.joinedAt - b.joinedAt);
    const resultOf = (p: (typeof inRound)[number]) => (p.result?.roundNo === round.no ? p.result : null);
    const done = inRound.filter((p) => resultOf(p));
    const ranked = rankPlayers(
      done.map((p) => {
        const r = resultOf(p)!;
        return {
          playerId: p.id,
          arrived: r.arrived,
          recordSec: r.recordSec,
          remainingM: r.remainingM,
          money: r.money,
          wonByForfeit: r.wonByForfeit,
          gaveUp: r.gaveUp,
        };
      }),
    );
    const byId = new Map(inRound.map((p) => [p.id, p]));
    const unfinished = inRound.filter((p) => !resultOf(p));
    const running = unfinished.filter((p) => present.has(p.id));
    const finishedRow = (f: (typeof ranked)[number], rank: number): RankRow => {
      const p = byId.get(f.playerId)!;
      return {
        id: p.id,
        name: p.name,
        me: p.id === myId,
        state: f.arrived || f.wonByForfeit ? 'arrived' : 'dnf',
        rank,
        result: resultOf(p)!,
      };
    };
    const ahead = ranked.filter((f) => !f.gaveUp);
    const surrendered = ranked.filter((f) => f.gaveUp);
    const rows: RankRow[] = [
      ...ahead.map((f, i) => finishedRow(f, i + 1)),
      ...running.map((p) => ({ id: p.id, name: p.name, me: p.id === myId, state: 'running' as const })),
      ...surrendered.map((f, i) => finishedRow(f, ahead.length + running.length + i + 1)),
      ...unfinished.filter((p) => !present.has(p.id)).map((p) => ({ id: p.id, name: p.name, me: p.id === myId, state: 'left' as const })),
    ];
    // 나는 아직 달리는데, 같이 출발한 다른 사람이 모두 나갔거나 포기했으면 내가 이긴다
    const others = rows.filter((r) => !r.me);
    const meRunning = rows.some((r) => r.me && r.state === 'running');
    const autoWin = meRunning && others.length > 0 && others.every((r) => r.state === 'left' || r.result?.gaveUp);
    return { rows, autoWin };
  }, [room.everSeen, snap.players, round, myId]);

  // 아직 달리는 상대들의 실시간 위치 (이번 판 위치만)
  const opponents = useMemo(
    () =>
      rows
        .filter((r) => !r.me && r.state === 'running' && positions[r.id]?.roundNo === round?.no)
        .map((r) => ({ id: r.id, name: r.name, position: { lat: positions[r.id].lat, lng: positions[r.id].lng } })),
    [rows, positions, round?.no],
  );

  const start = useCallback(async () => {
    setBusy(true);
    try {
      startRound(await pickPlayableSeed());
    } finally {
      setBusy(false);
    }
  }, [startRound]);
  // 랜덤 매칭으로 모인 방: 방장이 모두 들어오면 바로 출발한다.
  // 누가 안 들어오면 잠깐 기다렸다가, 2명 이상이면 있는 사람끼리 출발
  const present = snap.players.length;
  useEffect(() => {
    if (!matchSize || round || !isHost || room.status !== 'connected' || busy || present < 2) return;
    const id = setTimeout(() => void start(), present >= matchSize ? 300 : MATCH_JOIN_WAIT_MS);
    return () => clearTimeout(id);
  }, [matchSize, round, isHost, room.status, busy, present, start]);

  const onFinish = useCallback(
    (r: PlayerResult) => {
      reportResult(r);
      // 채팅창에 알림: "○○님이 항복했어요" 등
      if (r.wonByForfeit) sendChat('기권승했어요', true);
      else if (r.arrived) sendChat(`도착했어요 · 기록 ${r.recordSec.toFixed(1)}초`, true);
      else if (r.gaveUp) sendChat('항복했어요', true);
      else sendChat('시간 안에 도착하지 못했어요', true);
    },
    [reportResult, sendChat],
  );

  // 게임 화면에 넘길 방 정보: 내용이 바뀔 때만 새로 만든다 (게임 화면이 쓸데없이 다시 그려지지 않게)
  const roomProps = useMemo(
    () =>
      round
        ? {
            roundNo: round.no,
            seed: round.seed,
            startAt: round.startAt,
            isHost,
            rows,
            onFinish,
            onNextRound: start,
            nextRoundBusy: busy,
            matchRoom: matchSize !== null,
            autoWin,
            opponents,
            onPosition: sendPosition,
            myId,
            chat,
            onChat: sendChat,
          }
        : null,
    [round, isHost, rows, onFinish, start, busy, autoWin, opponents, sendPosition, myId, chat, sendChat, matchSize],
  );

  // 이번 판의 문제와 주변 데이터 (카운트다운 동안 받는다)
  const game = useRound(playing && round ? round.seed : null);

  if (room.status === 'connecting') return <Center>방에 들어가는 중…</Center>;

  if (room.status === 'error')
    return (
      <Center>
        <p>{room.error}</p>
        <Link href="/" className="mt-4 inline-block text-sky-400 underline">
          첫 화면으로
        </Link>
      </Center>
    );

  if (!playing || !round)
    return <Lobby room={room} code={code} busy={busy} onStart={start} midRound={round !== null} rows={rows} matchSize={matchSize} />;

  return (
    <>
      {game.round ? (
        <GameClient key={round.no} round={game.round} room={roomProps!} />
      ) : (
        <LoadingScreen text="문제를 불러오는 중…" error={game.error} onRetry={game.retry} />
      )}
      <Countdown startAt={round.startAt} title={game.round?.problem.title ?? null} players={rows.length} />
    </>
  );
}

function Center({ children }: { children: React.ReactNode }) {
  return <div className="flex h-screen flex-col items-center justify-center bg-[#2a2c30] px-6 text-center text-white">{children}</div>;
}

/** 출발 전 카운트다운: 화면 전체를 덮어서 미리 움직이지 못하게 한다. 시간은 이 컴포넌트만 센다 */
function Countdown({ startAt, title, players }: { startAt: number; title: string | null; players: number }) {
  const now = useNow(200);
  const n = Math.ceil((startAt - now) / 1000);
  if (n <= 0) return null;
  return (
    <div className="absolute inset-0 z-[60] flex flex-col items-center justify-center bg-black/85 text-white">
      <p className="text-sm text-white/60">{players}명이 같이 출발해요</p>
      <p className="mt-2 text-lg">{title ?? '문제를 불러오는 중…'}</p>
      <p className="mt-6 text-8xl font-bold tabular-nums text-yellow-300">{n}</p>
    </div>
  );
}

function Lobby({
  room,
  code,
  busy,
  onStart,
  midRound,
  rows,
  matchSize,
}: {
  room: ReturnType<typeof useRoom>;
  code: string;
  busy: boolean;
  onStart: () => void;
  midRound: boolean;
  rows: RankRow[];
  matchSize: number | null;
}) {
  const [name, setName] = useState(room.meta.name);
  const [copied, setCopied] = useState(false);
  const link = typeof window === 'undefined' ? '' : `${window.location.origin}/play?room=${code}`;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      window.prompt('이 링크를 복사해서 보내 주세요', link);
    }
  };

  return (
    <div className="min-h-screen bg-[#2a2c30] px-6 py-16 text-white">
      <div className="mx-auto max-w-md">
        <Link href="/" className="text-sm text-white/50 hover:text-white">
          대중교통 레이스
        </Link>
        {matchSize ? (
          <h1 className="mt-3 text-3xl font-bold">랜덤 매칭</h1>
        ) : (
          <>
            <h1 className="mt-3 text-3xl font-bold">
              방 <span className="tracking-widest text-yellow-300">{code}</span>
            </h1>
            <p className="mt-6 text-sm text-white/70">친구에게 이 링크를 보내면 같은 방에 들어와요.</p>
            <div className="mt-2 flex gap-2">
              <input readOnly value={link} className="min-w-0 flex-1 rounded-lg bg-black/30 px-3 py-2 text-sm text-white/80" onFocus={(e) => e.target.select()} />
              <button onClick={copy} className="rounded-lg bg-white/10 px-4 text-sm hover:bg-white/20">
                {copied ? '복사됨' : '복사'}
              </button>
            </div>
          </>
        )}

        <label className="mt-6 block text-sm text-white/70" htmlFor="room-name">
          내 이름
        </label>
        <input
          id="room-name"
          value={name}
          maxLength={16}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => room.setName(name)}
          onKeyDown={(e) => e.key === 'Enter' && room.setName(name)}
          className="mt-2 w-full rounded-lg bg-black/30 px-3 py-2"
        />

        <p className="mt-6 text-sm text-white/70">들어온 사람 {room.snap.players.length}명</p>
        <ul className="mt-2 space-y-1.5">
          {room.snap.players.map((p) => (
            <li key={p.id} className="flex items-center gap-2 rounded-lg bg-black/20 px-3 py-2">
              <span className="flex-1 truncate">
                {p.name}
                {p.id === room.myId ? ' (나)' : ''}
              </span>
              {p.id === room.snap.hostId && <span className="rounded bg-yellow-300/20 px-2 py-0.5 text-xs text-yellow-300">방장</span>}
            </li>
          ))}
        </ul>

        {midRound ? (
          <div className="mt-8 rounded-lg bg-black/20 p-4 text-sm text-white/80">
            <p>지금 판이 진행 중이에요. 다음 판부터 같이 해요.</p>
            <ul className="mt-2 space-y-1 text-white/60">
              {rows.map((r) => (
                <li key={r.id}>
                  {r.name} · {r.state === 'running' ? '달리는 중' : r.state === 'left' ? '나감' : r.state === 'arrived' ? `${r.result?.recordSec.toFixed(1)}초 도착` : '도착 못 함'}
                </li>
              ))}
            </ul>
          </div>
        ) : matchSize ? (
          <div className="mt-8 rounded-lg bg-black/20 py-4 text-center text-white/80">
            {busy ? (
              '문제를 고르는 중…'
            ) : room.snap.players.length >= 2 ? (
              <>
                모두 들어오면 바로 출발해요 ({room.snap.players.length}/{matchSize}명)
              </>
            ) : (
              <>
                <p>상대가 들어오기를 기다리는 중…</p>
                <Link href="/play?match=1" className="mt-2 inline-block text-sm text-sky-300 underline">
                  다시 찾기
                </Link>
              </>
            )}
          </div>
        ) : room.isHost ? (
          <button
            onClick={onStart}
            disabled={busy}
            className="mt-8 w-full rounded-full bg-yellow-300 py-4 text-lg font-bold text-black hover:bg-yellow-200 disabled:opacity-60"
          >
            {busy ? '문제를 고르는 중…' : '출발'}
          </button>
        ) : (
          <p className="mt-8 rounded-lg bg-black/20 py-4 text-center text-white/80">방장이 출발하면 같이 시작해요</p>
        )}
        {midRound && room.isHost && (
          <p className="mt-2 text-center text-xs text-white/50">이 판이 끝나면 결과 화면에서 다음 판을 시작할 수 있어요.</p>
        )}

        {transportKind() === 'local' && (
          <p className="mt-8 text-xs text-amber-300/80">
            {process.env.NODE_ENV === 'production'
              ? '지금은 다른 컴퓨터의 친구와 연결할 수 없어요. 잠시 뒤 다시 시도해 주세요.'
              : 'Supabase 설정이 없어서 같은 브라우저의 탭끼리만 연결돼요. 친구와 하려면 NEXT_PUBLIC_SUPABASE_URL과 NEXT_PUBLIC_SUPABASE_ANON_KEY가 필요해요.'}
          </p>
        )}
      </div>
    </div>
  );
}
