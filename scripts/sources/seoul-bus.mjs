// 버스 출처: 서울 버스 API (공공데이터포털 서울특별시_정류소정보조회 · 노선정보조회)
// 키: DATA_GO_KR_SERVICE_KEY (일반 인증키 Decoding)
//
// 다른 지역 출처(경기 GBIS, 국토교통부 TAGO 등)를 추가할 때는 이 파일과 같은 모양으로
//   export const name, collect(region, env), normalizeRoute(route)
// 을 가진 파일을 만들고 sources/index.mjs 에 등록한다.

import { cachedFetch } from '../lib/fetch.mjs';
import { inBox, rad } from '../lib/geo.mjs';

export const name = '서울특별시_정류소정보조회, 서울특별시_노선정보조회 (공공데이터포털)';
const num = (v) => (v === undefined || v === null || v === '' ? null : Number(v));

export async function collect(region, env) {
  const key0 = env.DATA_GO_KR_SERVICE_KEY;
  if (!key0) throw new Error('.env.local 에 DATA_GO_KR_SERVICE_KEY 가 없어요. 공공데이터포털 일반 인증키(Decoding)를 넣어 주세요.');
  // Decoding 키는 인코딩해서, 이미 인코딩된 키(%가 들어 있음)는 그대로 보낸다
  const key = key0.includes('%') ? key0 : encodeURIComponent(key0);

  async function call(cacheName, path, params) {
    const qs = new URLSearchParams({ ...params, resultType: 'json' }).toString();
    const body = await cachedFetch(cacheName, `http://ws.bus.go.kr/api/rest/${path}?serviceKey=${key}&${qs}`, undefined, { keyParam: 'serviceKey' });
    const header = body?.msgHeader;
    // 0 = 정상, 4 = 결과 없음
    if (header && String(header.headerCd) !== '0' && String(header.headerCd) !== '4') throw new Error(`${cacheName}: ${header.headerCd} ${header.headerMsg}`);
    const list = body?.msgBody?.itemList;
    return Array.isArray(list) ? list : list ? [list] : [];
  }

  const { bbox } = region;
  const { gridStepM, searchRadiusM } = region.bus;
  const inside = inBox(bbox);

  // 1. 격자로 훑어 정류장 찾기
  console.log('1) 버스정류장');
  const latStep = gridStepM / 111_320;
  const lngStep = gridStepM / (111_320 * Math.cos(rad((bbox.minLat + bbox.maxLat) / 2)));
  const stops = new Map();
  let points = 0;
  for (let lat = bbox.minLat; lat <= bbox.maxLat + latStep / 2; lat += latStep) {
    for (let lng = bbox.minLng; lng <= bbox.maxLng + lngStep / 2; lng += lngStep) {
      points++;
      const items = await call('stationByPos', 'stationinfo/getStationByPos', { tmX: lng.toFixed(6), tmY: lat.toFixed(6), radius: String(searchRadiusM) });
      for (const it of items) {
        const p = { lat: num(it.gpsY), lng: num(it.gpsX) };
        if (!p.lat || !p.lng || !inside(p)) continue;
        const arsId = String(it.arsId ?? '').trim();
        const id = String(it.stationId ?? it.station ?? arsId);
        if (!stops.has(id)) stops.set(id, { id, arsId, name: it.stationNm, ...p, type: it.stationTp ?? null });
      }
    }
  }
  console.log(`  격자 ${points}곳 검색 → 정류장 ${stops.size}개`);

  // 2. 정류장마다 지나는 노선
  console.log('2) 정류장별 경유 노선');
  const routes = new Map();
  let done = 0;
  for (const s of stops.values()) {
    if (!s.arsId || s.arsId === '0' || s.arsId === '-') continue; // 가상 정류장 등
    for (const it of await call('routeByStation', 'stationinfo/getRouteByStation', { arsId: s.arsId })) {
      const id = String(it.busRouteId);
      if (!routes.has(id))
        routes.set(id, {
          id,
          name: it.busRouteNm ?? it.busRouteAbrv,
          routeType: num(it.busRouteType ?? it.routeType),
          headwayMin: num(it.term),
          firstTime: it.firstBusTm ?? null,
          lastTime: it.lastBusTm ?? null,
        });
    }
    if (++done % 50 === 0) console.log(`  정류장 ${done}/${stops.size} 처리…`);
  }
  console.log(`  경유 노선 ${routes.size}개`);

  // 3. 노선별 정류장 순서 (기점 → 회차 → 기점이 한 줄)
  console.log('3) 노선별 정류장 순서');
  const busRoutes = [];
  done = 0;
  for (const r of routes.values()) {
    const items = await call('stationByRoute', 'busRouteInfo/getStaionByRoute', { busRouteId: r.id });
    const list = items
      .map((it) => ({
        seq: num(it.seq),
        stationId: String(it.station),
        arsId: String(it.arsId ?? ''),
        name: it.stationNm,
        lat: num(it.gpsY),
        lng: num(it.gpsX),
        direction: it.direction ?? null, // 진행 방면 이름
        transYn: it.transYn ?? null, // 회차 지점 여부
        section: it.section ?? null,
      }))
      .filter((s) => s.lat && s.lng)
      .sort((a, b) => a.seq - b.seq);
    busRoutes.push({ ...r, stops: list });
    if (++done % 25 === 0) console.log(`  노선 ${done}/${routes.size} 처리…`);
  }
  return { busStops: [...stops.values()], busRoutes };
}

// ---------- 게임 데이터로 바꿀 때 쓰는 규칙 ----------
// 서울 노선유형: 1 공항, 2 마을, 3 간선, 4 지선, 5 순환, 6 광역, 7 인천, 8 경기, 15 심야
const EXCLUDE_TYPES = new Set([1, 15]); // 공항(별도 요금), 심야(낮 문제에 안 맞음)
const EXCLUDE_NAME = /예약|출근|퇴근|반딧불|새벽/; // 특정 시간대만 다니는 노선
const COLORS = { 2: '#5bb025', 3: '#3d5bab', 4: '#5bb025', 5: '#f2b70a', 6: '#e60012', 7: '#5bb025', 8: '#33a23d' };

/** 수집한 노선 → { include, reason, mode, color } */
export function normalizeRoute(r) {
  if (EXCLUDE_TYPES.has(r.routeType)) return { include: false, reason: '공항·심야' };
  if (EXCLUDE_NAME.test(r.name)) return { include: false, reason: '예약·출퇴근' };
  let mode = 'city_bus';
  if (r.routeType === 2) mode = 'village_bus';
  else if (r.routeType === 6) mode = 'wide_bus';
  else if (r.routeType === 7 || r.routeType === 8) {
    if (/^M/.test(r.name)) mode = 'wide_bus'; // 광역급행(M버스)
    else if (/^(G\d|\d{4})/.test(r.name)) mode = 'express_bus'; // 경기 직행좌석 (네 자리 번호)
  }
  return { include: true, mode, color: COLORS[r.routeType] ?? '#3d5bab' };
}

/** 버스가 서지 않는 경로 표시용 지점 */
export const isVirtualStop = (s) => !s.arsId || s.arsId === '0' || /미정차|가상/.test(s.name ?? '');
