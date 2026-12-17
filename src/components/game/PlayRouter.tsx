'use client';

// /play            → 혼자 하기
// /play?room=new   → 방을 새로 만들고 (주소를 /play?room=코드 로 바꿔) 방장으로 들어간다
// /play?room=코드  → 그 방에 들어간다
import { useEffect, useState } from 'react';
import { isRoomCode, newRoomCode } from '@/multiplayer/room';
import GameClient from './GameClient';
import RoomGame from './RoomGame';

/** 주소의 방 코드. room=new 면 새 코드를 만든다 (주소 바꾸기는 그린 뒤에 effect에서) */
function roomFromUrl(): { code: string; isNew: boolean } | null {
  const raw = new URLSearchParams(window.location.search).get('room');
  if (raw === null) return null;
  const upper = raw.toUpperCase();
  return isRoomCode(upper) ? { code: upper, isNew: false } : { code: newRoomCode(), isNew: true };
}

export default function PlayRouter() {
  // 이 컴포넌트는 브라우저에서만 그려진다 (PlayLoader, ssr: false)
  const [room] = useState(roomFromUrl);
  useEffect(() => {
    if (!room?.isNew) return;
    const url = new URL(window.location.href);
    url.searchParams.set('room', room.code);
    url.searchParams.delete('seed');
    window.history.replaceState(null, '', url);
  }, [room]);
  return room ? <RoomGame code={room.code} /> : <GameClient />;
}
