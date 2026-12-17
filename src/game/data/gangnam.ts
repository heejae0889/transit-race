// 강남 게임 데이터 (scripts/build-game-data.mjs 가 만든 파일을 불러온다)
// 출처: 서울특별시 정류소정보조회·노선정보조회(공공데이터포털), © OpenStreetMap contributors (ODbL)
// 소요 시간은 거리 기반 추정값이다 (기록 데이터를 붙이면 교체).

import raw from './gangnam.generated.json';
import type { TransitData } from '../sampleData';

export const GANGNAM_DATA = raw as unknown as TransitData & { sources: Record<string, string>; generatedAt: string };
