'use client';

// 방 상태를 React에서 쓰는 훅: 연결, 내 상태(meta) 보내기, 방 상태(snapshot) 받기
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  makeTransport,
  myPlayerId,
  transportKind,
  snapshot,
  CHAT_MAX_LEN,
  type ChatMsg,
  type PlayerMeta,
  type PlayerResult,
  type PositionMsg,
  type RoomPlayer,
  type RoomTransport,
} from './room';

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

export function useRoom(code: string, initialRound: { seed: number; startAt: number } | null = null) {
  const [myId] = useState(myPlayerId);
  // 랜덤 매칭으로 온 방은 첫 판이 이미 정해져 있다: 바로 그 판으로 시작한다 (늦게 들어와도 같이 출발한 사람으로 센다)
  const [meta, setMeta] = useState<PlayerMeta>(() =>
    initialRound
      ? {
          name: loadName(),
          joinedAt: Math.min(Date.now(), initialRound.startAt - 1),
          round: { no: 1, ...initialRound },
          result: null,
        }
      : { name: loadName(), joinedAt: Date.now(), round: null, result: null },
  );
  const [players, setPlayers] = useState<RoomPlayer[]>([]);
  // 한 번이라도 본 사람의 마지막 상태 (판 도중에 나간 사람을 알아보려고)
  const [everSeen, setEverSeen] = useState<Record<string, RoomPlayer>>({});
  // 상대들의 마지막 실시간 위치
  const [positions, setPositions] = useState<Record<string, PositionMsg>>({});
  // 채팅 (최근 100줄)
  const [chat, setChat] = useState<ChatMsg[]>([]);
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
    const onPosition = (p: PositionMsg) =>
      setPositions((prev) => (prev[p.id] && prev[p.id].at >= p.at ? prev : { ...prev, [p.id]: p }));
    const onChat = (m: ChatMsg) =>
      setChat((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m].slice(-100)));
    t.connect(metaRef.current, { onChange, onPosition, onChat })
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

  // 내 위치 보내기: 너무 잦지 않게 0.3초에 한 번까지 (마지막 위치는 꼭 보낸다)
  const lastSent = useRef(0);
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef<PositionMsg | null>(null);
  const sendPosition = useCallback(
    (lat: number, lng: number) => {
      const roundNo = metaRef.current.round?.no;
      if (!roundNo) return;
      latest.current = { id: myId, roundNo, lat, lng, at: Date.now() };
      const flush = () => {
        pending.current = null;
        if (!latest.current) return;
        lastSent.current = Date.now();
        transport.current?.sendPosition(latest.current);
      };
      const wait = 300 - (Date.now() - lastSent.current);
      if (wait <= 0) flush();
      else if (!pending.current) pending.current = setTimeout(flush, wait);
    },
    [myId],
  );

  // 채팅 보내기. system이면 "○○님이 …" 알림 (text는 이름 뒤에 붙는 말)
  const sendChat = useCallback(
    (text: string, system = false) => {
      const t = text.trim().slice(0, CHAT_MAX_LEN);
      if (!t) return;
      const name = metaRef.current.name;
      const m: ChatMsg = {
        id: `${myId}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        from: myId,
        name,
        text: system ? `${name}님이 ${t}` : t,
        at: Date.now(),
        ...(system ? { system: true } : {}),
      };
      setChat((prev) => [...prev, m].slice(-100)); // 내 메시지는 나에게 다시 오지 않는다
      transport.current?.sendChat(m);
    },
    [myId],
  );

  return {
    myId,
    chat,
    sendChat,
    positions,
    sendPosition,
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
