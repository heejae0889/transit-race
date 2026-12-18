'use client';

// /play              → 혼자 하기
// /play?match=1      → 랜덤 매칭 (상대를 찾으면 /play?room=코드&n=인원 으로 간다)
// /play?room=new     → 방을 새로 만들고 (주소를 /play?room=코드 로 바꿔) 방장으로 들어간다
// /play?room=코드    → 그 방에 들어간다. n이 있으면 매칭된 방 (모두 들어오면 바로 출발)
import { useEffect, useState } from 'react';
import { isRoomCode, newRoomCode } from '@/multiplayer/room';
import GameClient from './GameClient';
import { seedFromUrl } from './problemSetup';
import MatchQueue from './MatchQueue';
import RoomGame from './RoomGame';

type Route =
  | { kind: 'solo'; seed: number }
  | { kind: 'match' }
  | { kind: 'room'; code: string; isNew: boolean; matchSize: number | null };

/** 주소로 화면을 정한다. room=new 면 새 코드를 만든다 (주소 바꾸기는 그린 뒤에 effect에서) */
function routeOf(search: string): Route {
  const q = new URLSearchParams(search);
  if (q.has('match')) return { kind: 'match' };
  const raw = q.get('room');
  if (raw === null) return { kind: 'solo', seed: seedFromUrl(search) };
  const upper = raw.toUpperCase();
  if (!isRoomCode(upper)) return { kind: 'room', code: newRoomCode(), isNew: true, matchSize: null };
  const n = Number(q.get('n'));
  return { kind: 'room', code: upper, isNew: false, matchSize: Number.isInteger(n) && n >= 2 ? n : null };
}

export default function PlayRouter({ search }: { search: string }) {
  // 처음 그릴 때의 주소로 정한다 (이 컴포넌트는 브라우저에서만 그려진다: PlayLoader, ssr: false)
  const [route] = useState(() => routeOf(search));
  useEffect(() => {
    if (route.kind !== 'room' || !route.isNew) return;
    const url = new URL(window.location.href);
    url.searchParams.set('room', route.code);
    url.searchParams.delete('seed');
    window.history.replaceState(null, '', url);
  }, [route]);
  if (route.kind === 'match') return <MatchQueue />;
  if (route.kind === 'room') return <RoomGame code={route.code} matchSize={route.matchSize} />;
  return <GameClient seed={route.seed} />;
}
