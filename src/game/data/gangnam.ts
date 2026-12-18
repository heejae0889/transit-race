// 강남 게임 데이터 (npm run data:build -- --region seoul-gangnam 이 만든 파일을 불러온다)
// 테스트와, DB에 지역 데이터가 아직 없을 때의 대신용이다. 게임 화면은 loadRegion.ts 로 DB에서 받는다.
// 출처: 서울특별시 정류소정보조회·노선정보조회(공공데이터포털), © OpenStreetMap contributors (ODbL)
// 소요 시간은 거리 기반 추정값이다 (기록 데이터를 붙이면 교체).

import raw from './regions/seoul-gangnam.json';
import type { RegionData } from './region';

export const GANGNAM_DATA = raw as unknown as RegionData;
