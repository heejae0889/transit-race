import Link from 'next/link';

export default function Home() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-6 bg-neutral-950 px-6 text-center text-white">
      <h1 className="text-4xl font-bold">대중교통 레이스</h1>
      <p className="max-w-md text-neutral-300">
        같은 출발지, 같은 도착지. 실제 로드뷰를 걷고 버스와 지하철을 갈아타며 누가 먼저 도착하는지 겨뤄요.
      </p>
      <Link href="/play" className="rounded-xl bg-sky-600 px-8 py-4 text-lg font-semibold hover:bg-sky-500">
        샘플 문제로 혼자 해 보기
      </Link>
      <p className="text-xs text-neutral-500">첫 지역: 서울 강남 · 지금은 샘플 데이터로 동작해요</p>
    </main>
  );
}
