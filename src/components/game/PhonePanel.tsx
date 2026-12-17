'use client';

import { memo, useEffect, useState } from 'react';
import type { BoardingOption } from '@/game/engine';
import type { LatLng } from '@/game/geo';
import MiniMap, { type MapMarker } from './MiniMap';

export type ChatLine = { id: number; from: 'me' | 'opponent' | 'system'; text: string };

const EMOTES = ['버스 놓침ㅋㅋ', '이거 이겼다', '환승 지옥', '어디야?', 'GG'];

type Props = {
  center: LatLng;
  markers: MapMarker[];
  onPick: (pos: LatLng) => void;
  onClearPins: () => void;
  pinCount: number;
  options: BoardingOption[];
  onBoard: (o: BoardingOption, toIndex: number) => void;
  canBoard: boolean;
  chat: ChatLine[];
  onSend: (text: string) => void;
  money: number;
  fares: { label: string; amount: number }[];
  /** 남은 시간 표시용: 출발 시각(ms), 제한 시간(초), 끝난 시각(ms, 진행 중이면 null) */
  timerStart: number;
  timerLimitSec: number;
  timerEnd: number | null;
};

/** 남은 시간 (휴대폰 상단). 0.25초마다 이 부분만 다시 그린다. */
function RemainingTime({ start, limitSec, end }: { start: number; limitSec: number; end: number | null }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (end !== null) return;
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [end]);
  const remaining = Math.max(0, limitSec - ((end ?? now) - start) / 1000);
  return (
    <span className={`font-semibold ${remaining < 60 ? 'text-rose-400' : 'text-white'}`}>
      남은 시간 {Math.floor(remaining / 60)}:{String(Math.floor(remaining % 60)).padStart(2, '0')}
    </span>
  );
}

type Tab = 'map' | 'chat' | 'card';

function PhonePanel(p: Props) {
  const [tab, setTab] = useState<Tab>('map');
  return (
    <div className="flex h-full w-full flex-col overflow-hidden rounded-[32px] border-4 border-neutral-700 bg-neutral-950 shadow-2xl">
      <div className="flex items-center justify-between px-5 pb-1 pt-3 text-xs text-neutral-400">
        <RemainingTime start={p.timerStart} limitSec={p.timerLimitSec} end={p.timerEnd} />
        <span>교통카드 {p.money.toLocaleString()}원</span>
      </div>

      <div className="relative min-h-0 flex-1">
        {tab === 'map' && (
          <div className="flex h-full flex-col">
            <div className="relative min-h-0 flex-1">
              <MiniMap center={p.center} markers={p.markers} onPick={p.onPick} />
              {p.pinCount > 0 && (
                <button
                  onClick={p.onClearPins}
                  className="absolute right-2 top-2 rounded bg-black/70 px-2 py-1 text-[11px] hover:bg-black"
                >
                  핑 지우기
                </button>
              )}
            </div>
            {p.canBoard && p.options.length > 0 && (
              <div className="max-h-[45%] overflow-y-auto border-t border-neutral-800 p-3">
                <p className="mb-2 text-sm font-semibold">탈 수 있어요</p>
                {p.options.map((o) => (
                  <div key={`${o.route.id}-${o.direction}-${o.stop.id}`} className="mb-3">
                    <p className="text-xs text-neutral-400">
                      <span className="font-semibold" style={{ color: o.route.color }}>
                        {o.route.name}
                      </span>{' '}
                      {o.towards} 방면 · {o.stop.name}
                    </p>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {o.destinations.map((d) => (
                        <button
                          key={d.index}
                          onClick={() => p.onBoard(o, d.index)}
                          className="rounded-md bg-neutral-800 px-2 py-1 text-xs hover:bg-neutral-700"
                        >
                          {d.stop.name} <span className="text-neutral-400">{d.rideMin}분</span>
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === 'chat' && (
          <div className="flex h-full flex-col">
            <div className="flex-1 space-y-2 overflow-y-auto p-3 text-sm">
              {p.chat.map((c) => (
                <div key={c.id} className={c.from === 'me' ? 'text-right' : ''}>
                  <span
                    className={`inline-block rounded-2xl px-3 py-1.5 ${
                      c.from === 'me' ? 'bg-sky-600' : c.from === 'opponent' ? 'bg-neutral-700' : 'text-neutral-400'
                    }`}
                  >
                    {c.text}
                  </span>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap gap-1 border-t border-neutral-800 p-3">
              {EMOTES.map((e) => (
                <button
                  key={e}
                  onClick={() => p.onSend(e)}
                  className="rounded-full bg-neutral-800 px-3 py-1 text-xs hover:bg-neutral-700"
                >
                  {e}
                </button>
              ))}
            </div>
          </div>
        )}

        {tab === 'card' && (
          <div className="h-full overflow-y-auto p-4 text-sm">
            <p className="text-neutral-400">남은 금액</p>
            <p className="mb-4 text-2xl font-bold">{p.money.toLocaleString()}원</p>
            <p className="mb-2 text-neutral-400">이용 내역</p>
            {p.fares.length === 0 && <p className="text-neutral-500">아직 없어요</p>}
            {p.fares.map((f, i) => (
              <div key={i} className="flex justify-between border-b border-neutral-800 py-2">
                <span>{f.label}</span>
                <span>-{f.amount.toLocaleString()}원</span>
              </div>
            ))}
          </div>
        )}
      </div>

      <nav className="grid grid-cols-3 border-t border-neutral-800 text-xs">
        {(
          [
            ['map', '지도'],
            ['chat', '채팅'],
            ['card', '교통카드'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={`py-3 ${tab === key ? 'font-semibold text-sky-400' : 'text-neutral-400'}`}
          >
            {label}
          </button>
        ))}
      </nav>
    </div>
  );
}

export default memo(PhonePanel);
