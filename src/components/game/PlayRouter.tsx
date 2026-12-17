'use client';

// /play            → 혼자 하기
// /play?room=new   → 방을 새로 만들고 (주소를 /play?room=코드 로 바꿔) 방장으로 들어간다
// /play?room=코드  → 그 방에 들어간다
import { useState } from 'react';
import { isRoomCode, newRoomCode } from '@/multiplayer/room';
import GameClient from './GameClient';
import RoomGame from './RoomGame';

function roomFromUrl(): string | null {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('room');
  if (raw === null) return null;
  if (isRoomCode(raw.toUpperCase())) return raw.toUpperCase();
  const code = newRoomCode();
  const url = new URL(window.location.href);
  url.searchParams.set('room', code);
  url.searchParams.delete('seed');
  window.history.replaceState(null, '', url);
  return code;
}

export default function PlayRouter() {
  // 이 컴포넌트는 브라우저에서만 그려진다 (PlayLoader, ssr: false)
  const [room] = useState(roomFromUrl);
  return room ? <RoomGame code={room} /> : <GameClient />;
}
