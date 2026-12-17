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

Supabase 대시보드 > SQL Editor에 `supabase/migrations/0001_init.sql` 내용을 붙여 넣고 실행한다.

## 원칙

- 카카오 API 결과(로드뷰, 장소 검색 등)는 저장하지 않는다. DB에는 공공데이터만 쌓는다.
- 실시간 위치와 채팅은 Supabase Realtime 채널로 주고받고, 테이블에는 리플레이용 이벤트만 남긴다.
- 정류장·노선은 전국 공용 테이블이다. 지역(region)은 문제를 내는 구역일 뿐이다.

## 데이터 출처

- 지하철역·출구 좌표 (`src/game/data/osmSubway.ts`): © OpenStreetMap contributors, [ODbL](https://opendatacommons.org/licenses/odbl/)
- 미니맵 지도: © OpenStreetMap contributors

## 데이터 수집 (강남)

```
npm run data:collect   # 공공데이터포털(서울 버스) + OpenStreetMap(지하철역·출구·노선 순서) → data/seoul/gangnam.json
npm run data:check     # 이상한 데이터 검사 → data/seoul/check-report.json
npm run data:build     # 게임 데이터로 변환 → src/game/data/gangnam.generated.json
```

- 받은 원본 응답은 `data/raw/`에 저장돼서(올라가지 않음) 다시 실행하면 이어서 진행한다.
- 미정차 지점, 예약·공항·심야·출퇴근 전용 버스는 게임에서 뺀다.
- 정류장 사이 소요 시간은 API에 없어서 거리로 추정한 값이다 (기록 데이터로 교체 예정).
- 개발 모드에서 `/play?at=위도,경도`로 시작 위치를 바꿔 테스트할 수 있다.
