# 요금 기준

`src/game/fares.ts`의 서울 요금은 아래 공식 자료를 기준으로 한다. 요금이 바뀌면 이 표와 코드를 같이 고친다.

| 항목 | 값 | 출처 |
| --- | --- | --- |
| 지하철 기본요금 (카드, 10km까지) | 1,550원 | [인천시 대중교통요금표](https://www.incheon.go.kr/eco/ECO020804) (수도권 공통) |
| 시내버스 / 마을버스 | 1,500원 / 1,200원 | [서울시 교통 요금 안내](https://news.seoul.go.kr/traffic/traffic_price) |
| 통합환승 | 10km까지 기본요금, 초과 5km마다 100원, 하차 후 30분(21~07시 60분) 안에 승차, 최대 5회 | [서울시 교통 요금 안내](https://news.seoul.go.kr/traffic/traffic_price) |
| 중형택시 주간 | 1.6km까지 4,800원, 131m당 100원, 30초당 100원 (15.72km/h 미만) | [서울 택시요금](https://news.seoul.go.kr/traffic/archives/1659) |
| 중형택시 심야 | 22~23·02~04시 5,800원·120원, 23~02시 6,700원·140원 | [서울 택시요금](https://news.seoul.go.kr/traffic/archives/1659) |

단순화한 부분: 청소년·어린이 요금, 조조할인, 지하철 50km 초과 구간, 시계외 할증은 아직 넣지 않았다.
