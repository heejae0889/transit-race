'use client';

// 방 상태를 React에서 쓰는 훅: 연결, 내 상태(meta) 보내기, 방 상태(snapshot) 받기
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { makeTransport, myPlayerId, transportKind, snapshot, type PlayerMeta, type PlayerResult, type RoomPlayer, type RoomTransport } from './room';

const NAME_KEY = 'transit-race:name';
export function loadName(): string {
  try {
    const n = localStorage.getItem(NAME_KEY);
    if (n) return n;
  } catch {
    /* 저장소를 못 쓰는 브라우저 */
  }
  return `플레이어 ${Math.floor(1000 + Math.random() * 9000)}`;
}
function saveName(n: string) {
  try {
    localStorage.setItem(NAME_KEY, n);
  } catch {
    /* 저장소를 못 쓰는 브라우저 */
  }
}

/** 방장이 "출발"을 누르고 실제로 출발하기까지의 카운트다운 */
export const START_DELAY_MS = 4000;

export function useRoom(code: string) {
  const [myId] = useState(myPlayerId);
  const [meta, setMeta] = useState<PlayerMeta>(() => ({ name: loadName(), joinedAt: Date.now(), round: null, result: null }));
  const [players, setPlayers] = useState<RoomPlayer[]>([]);
  // 한 번이라도 본 사람의 마지막 상태 (판 도중에 나간 사람을 알아보려고)
  const [everSeen, setEverSeen] = useState<Record<string, RoomPlayer>>({});
  const [status, setStatus] = useState<'connecting' | 'connected' | 'error'>('connecting');
  const [error, setError] = useState<string | null>(null);
  const transport = useRef<RoomTransport | null>(null);
  const metaRef = useRef(meta);

  useEffect(() => {
    const t = makeTransport(code, myId);
    transport.current = t;
    const onChange = (list: RoomPlayer[]) => {
      setPlayers(list);
      setEverSeen((prev) => {
        const next = { ...prev };
        for (const p of list) next[p.id] = p;
        return next;
      });
    };
    t.connect(metaRef.current, onChange)
      .then(() => setStatus('connected'))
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
  }, [code, myId]);

  const update = useCallback((patch: Partial<PlayerMeta>) => {
    const next = { ...metaRef.current, ...patch };
    metaRef.current = next;
    setMeta(next);
    void transport.current?.update(next);
  }, []);

  const snap = useMemo(() => snapshot(players), [players]);

  // 방의 판이 내가 아는 판보다 새로우면 따라간다 (방장이 바뀌어도 판 정보가 남게 내 meta에도 적어 둔다)
  useEffect(() => {
    const cur = metaRef.current.round;
    if (snap.round && (!cur || snap.round.no > cur.no)) update({ round: snap.round, result: null });
  }, [snap.round, update]);

  const setName = useCallback(
    (name: string) => {
      const n = name.trim().slice(0, 16);
      if (!n) return;
      saveName(n);
      update({ name: n });
    },
    [update],
  );
  const startRound = useCallback(
    (seed: number) => {
      const no = Math.max(snap.round?.no ?? 0, metaRef.current.round?.no ?? 0) + 1;
      update({ round: { no, seed, startAt: Date.now() + START_DELAY_MS }, result: null });
    },
    [snap.round, update],
  );
  const reportResult = useCallback(
    (r: PlayerResult) => {
      const no = metaRef.current.round?.no;
      if (no) update({ result: { ...r, roundNo: no } });
    },
    [update],
  );

  return {
    myId,
    meta,
    snap,
    everSeen,
    status,
    error,
    isHost: snap.hostId === myId,
    kind: transportKind(),
    setName,
    startRound,
    reportResult,
  };
}
