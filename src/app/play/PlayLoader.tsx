'use client';

import dynamic from 'next/dynamic';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';

const Loading = () => <div className="flex h-screen items-center justify-center bg-black text-white">불러오는 중…</div>;

// 게임 화면은 지도·로드뷰 라이브러리가 브라우저 API를 쓰므로 브라우저에서만 렌더링한다
const PlayRouter = dynamic(() => import('@/components/game/PlayRouter'), { ssr: false, loading: Loading });

function Play() {
  const search = useSearchParams();
  // 이 앱은 페이지를 옮겨 다녀도 화면 상태를 남겨 둔다 (cacheComponents).
  // 게임은 새로 들어올 때마다 처음부터 시작해야 하므로, 링크로 들어올 때마다 새로 그린다 (뒤로 가기는 그대로)
  // 같은 /play 안에서 화면 종류가 바뀔 때도(방 → 랜덤 매칭 등) 새로 그린다.
  // 방 코드·문제 번호처럼 화면 안에서 주소를 고치는 값으로는 다시 그리지 않는다
  const { bfcacheId } = useRouter();
  const kind = search.has('match') ? 'match' : search.has('room') ? 'room' : 'practice';
  return <PlayRouter key={`${bfcacheId}:${kind}`} search={search.toString()} />;
}

export default function PlayLoader() {
  return (
    <Suspense fallback={<Loading />}>
      <Play />
    </Suspense>
  );
}
