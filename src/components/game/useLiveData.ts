'use client';
// 게임 중 받아 둔 곳 밖으로 나가면(기차를 타고 다른 도시에 내리는 등) 그 둘레의 정류장·노선을 더 받아 붙인다
import { useEffect, useRef, useState } from 'react';
import type { LatLng } from '@/game/geo';
import type { RegionData } from '@/game/data/region';
import { isCovered, regionFrom, type Round } from '@/game/data/rounds';
import { loadAround } from '@/game/data/loadRegion';

export function useLiveData(round: Round, position: LatLng): RegionData {
  const [live, setLive] = useState(() => ({ data: round.data, parts: round.parts, covered: round.covered }));
  const busy = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    const { parts, covered } = live;
    // 앱에 든 데이터(조각 없음)이거나, 이미 받는 중이거나, 받아 둔 곳 안이면 할 일 없다
    if (!parts || !covered || busy.current || isCovered(position, covered)) return;
    busy.current = true;
    loadAround(position)
      .then((r) => {
        if (!r || !mounted.current) return;
        setLive((l) => {
          const nextParts = [...(l.parts ?? []), r.area];
          const nextCovered = [...(l.covered ?? []), r.box];
          return { parts: nextParts, covered: nextCovered, data: regionFrom(nextParts, nextCovered) };
        });
      })
      .catch(() => {}) // 실패하면 다음에 움직일 때 다시
      .finally(() => {
        busy.current = false;
      });
  }, [position, live]);

  return live.data;
}
