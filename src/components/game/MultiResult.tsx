'use client';

// 멀티플레이 결과 화면: 왼쪽은 내 등수와 통계, 오른쪽은 모두의 등수
// 아직 달리는 사람이 있으면 등수는 "현재"이고, 그 사람이 끝나면 자동으로 바뀐다.
import Link from 'next/link';
import { finishSummary, type GameState } from '@/game/engine';
import type { PlayerResult } from '@/multiplayer/room';
import type { RankRow } from './GameClient';

const fmtM = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1)}km` : `${Math.round(m)}m`);
const fmtSec = (s: number) => `${s.toFixed(1)}초`;
const fmtWon = (w: number) => `${Math.round(w).toLocaleString()}원`;

type Props = {
  state: GameState;
  rows: RankRow[];
  isHost: boolean;
  onNextRound: () => void;
  busy: boolean;
  /** 랜덤 매칭으로 모인 방: 다음 판은 이 방에서 이어 하지 않고 새로 매칭한다 */
  matchRoom: boolean;
};

export default function MultiResult({ state, rows, isHost, onNextRound, busy, matchRoom }: Props) {
  const mine = finishSummary(state);
  const myRow = rows.find((r) => r.me);
  const running = rows.filter((r) => r.state === 'running').length;
  const total = Math.max(rows.length, 1);
  const myRank = myRow?.rank;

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

          {/* 오른쪽: 모두의 등수 */}
          <section className="rounded-2xl bg-neutral-900 p-6" aria-label="전체 등수">
            <p className="text-sm text-white/60">
              전체 등수{running > 0 ? ` · ${running}명 달리는 중` : ''}
            </p>
            <Ranking rows={rows} />
          </section>
        </div>

        <div className="mx-auto mt-6 flex max-w-xl gap-3">
          {/* 방에서 나가 첫 화면으로 (나가면 다른 사람 화면에는 '나감'으로 보인다) */}
          <Link
            href="/"
            className="shrink-0 rounded-full border-2 border-white/30 px-6 py-4 text-center text-lg font-semibold text-white/90 hover:border-white/60 hover:text-white"
          >
            메인 화면으로
          </Link>
          {matchRoom ? (
            // 상대가 나갔을 수도 있으니 이 방에서 이어 하지 않고, 처음 멀티플레이처럼 다시 상대를 찾는다
            <Link
              href="/play?match=1"
              className="flex-1 rounded-full bg-[#2f7cf6] py-4 text-center text-lg font-bold text-white hover:bg-[#4a8ef8]"
            >
              한 판 더
            </Link>
          ) : isHost ? (
            <button
              onClick={onNextRound}
              disabled={busy}
              className="flex-1 rounded-full bg-yellow-300 py-4 text-lg font-bold text-black hover:bg-yellow-200 disabled:opacity-60"
            >
              {busy ? '문제를 고르는 중…' : '다음 판 시작'}
            </button>
          ) : (
            <p className="flex flex-1 items-center justify-center rounded-full bg-neutral-800 px-4 py-4 text-center text-white/80">
              방장이 다음 판을 시작하면 같이 시작해요
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

function BigRank({ rank, total, provisional }: { rank?: number; total: number; provisional: boolean }) {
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
        <>상대가 모두 나가거나 항복해서 이겼어요</>
      ) : r.arrived ? (
        <>
          도착 · <b>{fmtSec(r.recordSec)}</b>
        </>
      ) : (
        <>
          {r.gaveUp ? '항복' : '시간 종료'} · 도착지까지 <b>{fmtM(r.remainingM)}</b> 남음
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

/** 모두의 등수: 기권승 → 도착(기록순) → 도착 못 함(남은 거리순) → 달리는 중 → 나감 */
function Ranking({ rows }: { rows: RankRow[] }) {
  return (
    <ol className="mt-4 space-y-2">
      {rows.map((r) => (
        <li key={r.id} className={`rounded-xl px-4 py-3 ${r.me ? 'bg-sky-400/10 ring-1 ring-sky-400/50' : 'bg-white/5'}`}>
          <div className="flex items-baseline gap-3">
            <span className={`w-10 shrink-0 text-2xl font-bold tabular-nums ${r.rank === 1 ? 'text-yellow-300' : 'text-white/80'}`}>
              {r.rank ? `${r.rank}` : '-'}
            </span>
            <span className="min-w-0 flex-1 truncate text-base font-semibold">
              {r.name}
              {r.me && <span className="ml-1 text-sm font-normal text-sky-300">(나)</span>}
            </span>
            <span className="shrink-0 text-base tabular-nums">{headline(r)}</span>
          </div>
          {r.result && (
            <p className="mt-1 pl-[52px] text-xs text-white/50">
              대중교통 {r.result.rides}번 · 벌점 +{fmtSec(r.result.penaltySec)} · 걸은 거리 {fmtM(r.result.walkedM)} · 쓴 돈 {fmtWon(r.result.fareSpent)}
            </p>
          )}
        </li>
      ))}
    </ol>
  );
}

function headline(r: RankRow): string {
  if (r.state === 'left') return '나감';
  if (!r.result) return '달리는 중…';
  if (r.result.wonByForfeit) return '기권승';
  if (r.result.arrived) return fmtSec(r.result.recordSec);
  return `${r.result.gaveUp ? '항복' : '시간 종료'} · ${fmtM(r.result.remainingM)} 남음`;
}
