'use client';

import dynamic from 'next/dynamic';

// 게임 화면은 지도·로드뷰 라이브러리가 브라우저 API를 쓰므로 브라우저에서만 렌더링한다
const PlayRouter = dynamic(() => import('@/components/game/PlayRouter'), {
  ssr: false,
  loading: () => <div className="flex h-screen items-center justify-center bg-black text-white">불러오는 중…</div>,
});

export default function PlayLoader() {
  return <PlayRouter />;
}
