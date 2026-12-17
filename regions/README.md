# 지역 설정

지역 하나 = 파일 하나. 데이터 스크립트는 모두 `--region <id>`로 지역을 고른다 (기본값 `seoul-gangnam`).

```
npm run data:all -- --region seoul-gangnam      # 수집 → 검사 → 게임 데이터
```

| 항목 | 뜻 |
| --- | --- |
| `bbox` | 데이터를 모으는 사각 범위 (위도·경도) |
| `area` | (선택) 실제 경계선 `[경도, 위도]` 목록. 있으면 문제의 출발지·도착지는 이 안에서만 고른다 (없으면 bbox 안) |
| `gamePadDeg` | 지역 밖 여유. 이 범위까지 정류장·역을 게임에 넣는다 (0.006 ≈ 600m) |
| `stationPadDeg` | 역·출구 수집 범위. `gamePadDeg`보다 커야 경계의 노선이 끊기지 않는다 |
| `bus.source` | 버스 데이터 출처. 지금은 `seoul`(서울 버스 API)만 있다. 경기·TAGO는 `scripts/sources/`에 추가 |
| `subway.source` | `osm` (OpenStreetMap: 역·출구·노선 순서) |
| `fares` | 요금표. `capital` = 수도권 통합환승 |

새 지역 추가: 이 폴더에 JSON을 하나 만들고 `npm run data:all -- --region <id>`.
결과는 `data/regions/<id>/`(수집·검사), `src/game/data/regions/<id>.json`(게임 데이터).
