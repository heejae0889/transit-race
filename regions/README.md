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
| `bus` | (선택) 버스 출처. `seoul-xlsx`(서울 엑셀), `seoul`(서울 버스 API), `tago`(국토교통부 TAGO: 서울 밖 전국, `cityCodePrefixes`로 도시코드 앞자리를 고른다) |
| `subway` | (선택) `{"source": "osm", "city": "capital" \| "busan" \| "daegu" \| "daejeon" \| "gwangju", "idPrefix": "부산:"}`. 도시마다 노선 이름에 도시를 붙인다 (부산 1호선) |
| `nationwide` / `order` | `--region nationwide` 에 넣을지, 그때 몇 번째로 할지 |
| `fares` | 요금표. `capital` = 수도권 통합환승 |

새 지역 추가: 이 폴더에 JSON을 하나 만들고 `npm run data:all -- --region <id>`.
결과는 `data/regions/<id>/`(수집·검사), `src/game/data/regions/<id>.json`(게임 데이터).

## 전국

버스는 시·도마다 하나(서울은 엑셀, 나머지는 TAGO), 지하철은 도시철도권마다 하나(`*-subway`)로 나눴다.
지역이 겹쳐도 괜찮다: 게임은 출발지·도착지 주변을 DB에서 지역 구분 없이 모아 쓴다.

```
npm run data:all -- --region nationwide --upload   # 전부 받아서 올리기 (TAGO 한도에 걸리면 멈추고, 다음 날 같은 명령으로 이어서)
npm run data:all -- --region busan,busan-subway --upload
```

## 기차 (전국 어디서 어디로든)

`rail` 은 전국 기차(KTX·SRT·ITX·새마을·무궁화·누리로, OpenStreetMap)만 모은 지역이다. `"layer": true` 라서
게임은 이 지역을 통째로 받는다 (어느 역에서 타도 끝까지 갈 수 있게). 기차역은 건물이 커서 `boardRadiusM`(150m) 안이면 탈 수 있다.

```
npm run data:all -- --region rail --upload
```

문제는 `supabase/migrations/0005_anywhere.sql` 부터 전국에서 출발지·도착지를 따로 고른다 (같은 땅덩이 안: 본토·제주·울릉·서해5도).

