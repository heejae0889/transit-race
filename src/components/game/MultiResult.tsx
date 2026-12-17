'use client';

// 멀티플레이 결과 화면: 왼쪽은 나, 오른쪽은 상대
//   상대 1명       → 그 사람의 등수 + 지표
//   3명 이상, 나 1등 아님 → 1등의 등수 + 지표
//   3명 이상, 나 1등   → 나머지 사람들의 평균 지표 + 전체 등수
// 아직 달리는 사람이 있으면 등수는 "현재"이고, 그 사람이 끝나면 자동으로 바뀐다.
import { finishSummary, type GameState } from '@/game/engine';
import type { PlayerResult } from '@/multiplayer/room';
import type { RankRow } from './GameClient';

const fmtM = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1)}km` : `${Math.round(m)}m`);
const fmtSec = (s: number) => `${s.toFixed(1)}초`;
const fmtWon = (w: number) => `${Math.round(w).toLocaleString()}원`;
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

type Props = {
  state: GameState;
  rows: RankRow[];
  isHost: boolean;
  onNextRound: () => void;
  busy: boolean;
};

export default function MultiResult({ state, rows, isHost, onNextRound, busy }: Props) {
  const mine = finishSummary(state);
  const myRow = rows.find((r) => r.me);
  const others = rows.filter((r) => !r.me);
  const running = rows.filter((r) => r.state === 'running').length;
  const total = Math.max(rows.length, 1);
  const myRank = myRow?.rank;
  const first = rows.find((r) => r.rank === 1);

  return (
    <div className="absolute inset-0 z-40 overflow-y-auto bg-black/75 px-4 py-10 text-white backdrop-blur-sm">
      <div className="mx-auto max-w-4xl">
        <p className="mb-4 text-center text-sm text-white/60">{state.problem.title}</p>

        <div className="grid gap-4 md:grid-cols-2">
          {/* 왼쪽: 나 */}
          <section className="rounded-2xl bg-neutral-900 p-6 ring-2 ring-sky-400/60" aria-label="내 결과">
            <p className="text-sm text-sky-300">나</p>
            <BigRank rank={myRank} total={total} provisional={running > 0} />
            <StatusLine r={mine} />
            <Stats r={mine} />
            <details className="mt-4 text-sm text-white/70">
              <summary className="cursor-pointer text-white/50">이동 기록</summary>
              <ol className="mt-2 max-h-32 list-decimal overflow-y-auto pl-5">
                {state.log.map((l, i) => (
                  <li key={i}>{l.text}</li>
                ))}
              </ol>
            </details>
          </section>

          {/* 오른쪽: 상대 */}
          <section className="rounded-2xl bg-neutral-900 p-6" aria-label="상대 결과">
            {others.length === 0 ? (
              <p className="text-white/60">혼자 한 판이에요.</p>
            ) : others.length === 1 ? (
              <PlayerCard row={others[0]} total={total} label="상대" provisional={running > 0} />
            ) : myRank !== 1 ? (
              first ? (
                <PlayerCard row={first} total={total} label="1등" provisional={running > 0} />
              ) : (
                <p className="text-white/60">아직 도착한 사람이 없어요.</p>
              )
            ) : (
              <Others rows={others} all={rows} />
            )}
          </section>
        </div>

        <div className="mx-auto mt-6 max-w-md">
          {isHost ? (
            <button
              onClick={onNextRound}
              disabled={busy}
              className="w-full rounded-full bg-yellow-300 py-4 text-lg font-bold text-black hover:bg-yellow-200 disabled:opacity-60"
            >
              {busy ? '문제를 고르는 중…' : '다음 판 시작'}
            </button>
          ) : (
            <p className="rounded-full bg-neutral-800 py-4 text-center text-white/80">방장이 다음 판을 시작하면 같이 시작해요</p>
          )}
        </div>
      </div>
    </div>
  );
}

function BigRank({ rank, total, provisional, left }: { rank?: number; total: number; provisional: boolean; left?: boolean }) {
  if (left) return <p className="mt-2 text-5xl font-bold text-white/50">나감</p>;
  if (!rank) return <p className="mt-2 text-5xl font-bold text-white/70">달리는 중</p>;
  return (
    <p className="mt-2 flex items-baseline gap-2">
      {provisional && <span className="text-base text-white/50">현재</span>}
      <span className={`text-7xl font-bold tabular-nums ${rank === 1 ? 'text-yellow-300' : 'text-white'}`}>{rank}등</span>
      <span className="text-lg text-white/50">/ {total}명</span>
    </p>
  );
}

function StatusLine({ r }: { r: PlayerResult }) {
  return (
    <p className="mt-2 text-lg">
      {r.wonByForfeit ? (
        <>상대가 모두 나가거나 포기해서 이겼어요</>
      ) : r.arrived ? (
        <>
          도착 · <b>{fmtSec(r.recordSec)}</b>
        </>
      ) : (
        <>
          {r.gaveUp ? '포기' : '시간 종료'} · 도착지까지 <b>{fmtM(r.remainingM)}</b> 남음
        </>
      )}
    </p>
  );
}

/** 한 사람의 지표 */
function Stats({ r }: { r: PlayerResult }) {
  const items: [string, string][] = [
    ['기록', r.wonByForfeit ? '기권승' : r.arrived ? fmtSec(r.recordSec) : '도착 못 함'],
    ['실제 시간', fmtSec(r.realSec)],
    ['대중교통 벌점', `+${fmtSec(r.penaltySec)}`],
    ['대중교통', r.rides ? `${r.rides}번` : '안 탐'],
    ['걸은 거리', fmtM(r.walkedM)],
    ['쓴 돈', fmtWon(r.fareSpent)],
  ];
  return (
    <>
      <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-3 text-sm">
        {items.map(([k, v]) => (
          <div key={k}>
            <dt className="text-white/50">{k}</dt>
            <dd className="mt-0.5 text-base font-semibold tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>
      {r.routes.length > 0 && <p className="mt-3 text-sm text-white/60">탄 노선: {r.routes.join(' → ')}</p>}
    </>
  );
}

function PlayerCard({ row, total, label, provisional }: { row: RankRow; total: number; label: string; provisional: boolean }) {
  return (
    <>
      <p className="text-sm text-white/60">
        {label} · <span className="text-white">{row.name}</span>
      </p>
      <BigRank rank={row.rank} total={total} provisional={provisional} left={row.state === 'left'} />
      {row.state === 'left' ? (
        <p className="mt-4 text-white/60">판 도중에 방을 나갔어요.</p>
      ) : row.result ? (
        <>
          <StatusLine r={row.result} />
          <Stats r={row.result} />
        </>
      ) : (
        <p className="mt-4 text-white/60">아직 달리고 있어요. 끝나면 여기에 기록이 떠요.</p>
      )}
    </>
  );
}

/** 내가 1등일 때: 나머지 사람들의 평균 + 전체 등수 */
function Others({ rows, all }: { rows: RankRow[]; all: RankRow[] }) {
  const done = rows.map((r) => r.result).filter((r): r is PlayerResult => !!r);
  const arrived = done.filter((r) => r.arrived);
  const items: [string, string][] = [
    ['도착한 사람', `${arrived.length} / ${rows.length}명`],
    ['평균 기록', arrived.length ? fmtSec(avg(arrived.map((r) => r.recordSec))) : '-'],
    ['평균 대중교통 벌점', done.length ? `+${fmtSec(avg(done.map((r) => r.penaltySec)))}` : '-'],
    ['평균 탄 횟수', done.length ? `${avg(done.map((r) => r.rides)).toFixed(1)}번` : '-'],
    ['평균 걸은 거리', done.length ? fmtM(avg(done.map((r) => r.walkedM))) : '-'],
    ['평균 쓴 돈', done.length ? fmtWon(avg(done.map((r) => r.fareSpent))) : '-'],
  ];
  return (
    <>
      <p className="text-sm text-white/60">다른 사람들 {rows.length}명 평균</p>
      <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 text-sm">
        {items.map(([k, v]) => (
          <div key={k}>
            <dt className="text-white/50">{k}</dt>
            <dd className="mt-0.5 text-base font-semibold tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>
      {done.length < rows.length && <p className="mt-2 text-xs text-white/50">아직 달리는 사람과 나간 사람은 평균에 넣지 않았어요.</p>}

      <p className="mt-6 text-sm text-white/60">전체 등수</p>
      <ol className="mt-2 space-y-1.5 text-sm">
        {all.map((r) => (
          <li key={r.id} className={`flex items-center gap-3 ${r.me ? 'font-semibold text-sky-300' : ''}`}>
            <span className="w-8 text-right tabular-nums text-white/50">{r.rank ? `${r.rank}등` : ''}</span>
            <span className="flex-1 truncate">
              {r.name}
              {r.me ? ' (나)' : ''}
            </span>
            <span className="tabular-nums text-white/70">
              {r.state === 'left' ? '나감' : !r.result ? '달리는 중…' : r.result.wonByForfeit ? '기권승' : r.result.arrived ? fmtSec(r.result.recordSec) : `도착 못 함 · ${fmtM(r.result.remainingM)}`}
            </span>
          </li>
        ))}
      </ol>
    </>
  );
}
