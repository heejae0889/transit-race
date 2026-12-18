# 대중교통 레이스 (가제)

실제 한국의 로드뷰와 대중교통으로, 같은 출발지에서 같은 도착지까지 누가 먼저 도착하는지 실시간으로 겨루는 웹 게임.
첫 지역은 서울 강남이고, 데이터 구조는 전국 확장을 전제로 설계했다.

## 지금 들어 있는 것

| 경로 | 내용 |
| --- | --- |
| `src/game/geo.ts` | 거리·방위각 계산, 핑 나침반 바 위치 |
| `src/game/clock.ts` | 판별 압축 비율 (가장 긴 탑승 구간 10초), 걷기 점프 거리 |
| `src/game/fares.ts` | 수도권 통합환승 요금, 서울 택시 요금 (주간·심야) |
| `src/game/rules.ts` | 탑승 반경, 도착 판정 30m, 거리 점수, 상대 표시, 순위 |
| `src/game/game.test.ts` | 위 로직 테스트 |
| `supabase/migrations/0001_init.sql` | DB 스키마 (전국 공용 정류장·노선, 지역, 문제, 경기 기록) |
| `docs/fares.md` | 요금 출처 |

## 처음 실행하기

```bash
npm install
cp .env.example .env.local   # 값 채우기 (아래 "준비할 키")
npm test                     # 게임 로직 테스트
npm run dev                  # http://localhost:3000
```

## 준비할 키

| 키 | 어디서 | 비고 |
| --- | --- | --- |
| `NEXT_PUBLIC_KAKAO_JS_KEY` | [카카오 개발자](https://developers.kakao.com) > 내 애플리케이션 > 앱 키 | 플랫폼 > Web에 `http://localhost:3000` 등록 |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | [Supabase](https://supabase.com) 프로젝트 > Settings > API | 공개 키 |
| `SUPABASE_SERVICE_ROLE_KEY` | 같은 곳 | 비밀 키, 서버 전용 |
| `DATA_GO_KR_SERVICE_KEY` | [공공데이터포털](https://www.data.go.kr) 활용 신청 | 비밀 키 |
| `SEOUL_OPEN_DATA_KEY` | [서울 열린데이터광장](https://data.seoul.go.kr) 일반 인증키 | 비밀 키 |
| `SEOUL_SUBWAY_REALTIME_KEY` | 서울 열린데이터광장 실시간 지하철 인증키 | 비밀 키 |

키는 `.env.local`에만 넣고 GitHub나 채팅에 올리지 않는다.

## DB 만들기

게임 데이터(지역별 정류장·노선)는 Supabase에 둔다. Supabase 대시보드 > SQL Editor에 `supabase/migrations/0002_game_data.sql` 내용을 붙여 넣고 실행한다.
(`0001_init.sql`은 나중 기능용 초안이라 지금은 실행하지 않아도 된다.)

게임은 시작할 때 `game_region_data('seoul')`로 서울 데이터를 한 번에 받고, 브라우저에 판(generated_at)별로 저장해 둔다.
DB에 표나 지역이 아직 없으면 앱에 들어 있는 강남 데이터(`src/game/data/regions/seoul-gangnam.json`)를 쓴다.

## 원칙

- 카카오 API 결과(로드뷰, 장소 검색 등)는 저장하지 않는다. DB에는 공공데이터만 쌓는다.
- 실시간 위치와 채팅은 Supabase Realtime 채널로 주고받고, 테이블에는 리플레이용 이벤트만 남긴다.
- 정류장·노선은 전국 공용 테이블이다. 지역(region)은 문제를 내는 구역일 뿐이다.

## 데이터 출처

- 지하철역·출구 좌표, 노선별 역 순서: © OpenStreetMap contributors, [ODbL](https://opendatacommons.org/licenses/odbl/)
- 버스 정류장·노선: 서울특별시 정류소정보조회·노선정보조회 (공공데이터포털), 서울시 버스노선별 정류소 정보 (서울 열린데이터광장, 공공누리 1유형)
- 지도: OpenFreeMap © OpenMapTiles, © OpenStreetMap contributors

## 데이터 수집

지역 설정은 `regions/<id>.json` (설명: `regions/README.md`). 명령은 모두 `-- --region <id>`로 지역을 고르고, 빼면 `seoul-gangnam`.

```
npm run data:collect   # 버스(지역 설정의 출처) + OpenStreetMap(지하철역·출구·노선 순서) → data/regions/<id>/collected.json
npm run data:check     # 이상한 데이터 검사 → data/regions/<id>/check-report.json
npm run data:build     # 게임 데이터로 변환 → src/game/data/regions/<id>.json
npm run data:all       # 위 세 개를 한 번에
npm run data:upload    # 게임 데이터를 Supabase에 올리기 (.env.local 의 SUPABASE_SERVICE_ROLE_KEY 필요)
```

서울 전체(`--region seoul`)는 버스를 API 대신 엑셀로 받는다. [서울 열린데이터광장 OA-1095](https://data.seoul.go.kr/dataList/OA-1095/F/1/datasetView.do)에서
`서울시버스노선별정류소정보(날짜).xlsx`를 받아 `data/raw/seoul-bus-route-stops.xlsx`로 두고:

```
npm run data:all -- --region seoul
npm run data:upload -- --region seoul
```

- 받은 원본 응답은 `data/raw/`에 저장돼서(올라가지 않음) 다시 실행하면 이어서 진행한다.
- OpenStreetMap 서버에 연결하지 못하면 예전에 받아 둔 역·출구·노선을 그대로 쓴다.
- 미정차 지점, 예약·공항·심야·새벽·출퇴근 전용 버스는 게임에서 뺀다.
- 정류장 사이 소요 시간은 API에 없어서 거리로 추정한 값이다 (기록 데이터로 교체 예정).
- 새 데이터 출처(경기 버스, TAGO 등)는 `scripts/sources/`에 파일을 추가하고 `scripts/sources/index.mjs`에 등록한다.
- 개발 모드에서 `/play?at=위도,경도`로 시작 위치를 바꿔 테스트할 수 있다.
