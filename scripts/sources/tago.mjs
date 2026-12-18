// 버스 출처: 국토교통부_(TAGO)_버스노선정보 (공공데이터포털, 서울을 뺀 전국 대부분의 시·군)
//   https://www.data.go.kr/data/15098529/openapi.do  (활용신청 필요, 키는 DATA_GO_KR_SERVICE_KEY)
// 라이선스: 이용허락범위 제한 없음
//
//   1. 도시코드 목록 (getCtyCodeList) → 지역 설정의 bus.cityCodePrefixes 로 이 지역 도시만 고른다
//   2. 도시별 노선 목록 (getRouteNoList: 노선ID·번호·유형)
//   3. 노선별 경유 정류장 (getRouteAcctoThrghSttnList: 순서·좌표)
//
// 받은 응답은 data/raw/cache 에 저장한다. 하루 호출 한도에 걸리면 멈추고,
// 다음 날 같은 명령을 다시 실행하면 받은 곳은 건너뛰고 이어서 받는다.

import { cachedFetch, sleep } from '../lib/fetch.mjs';

export const name = '국토교통부_(TAGO)_버스노선정보 (공공데이터포털)';
const BASE = 'https://apis.data.go.kr/1613000/BusRouteInfoInqireService';
const PAGE = 500;

/** 한도 초과·키 문제처럼 다시 해도 안 되는 오류 → 알아듣기 쉬운 말로 */
export class QuotaError extends Error {
  name = 'QuotaError';
}
function explain(text) {
  if (/LIMITED_NUMBER_OF_SERVICE_REQUESTS|EXCEEDS|HTTP 429/i.test(text))
    return new QuotaError('오늘 TAGO API 호출 한도를 다 썼어요. 내일 같은 명령을 다시 실행하면 이어서 받아요.');
  if (/SERVICE_ACCESS_DENIED|PERMISSION_DENIED|NOT_REGISTERED|Unauthorized|HTTP 40[13]|활용신청/i.test(text))
    return new Error('TAGO 버스노선정보 API를 쓸 권한이 없어요. 공공데이터포털에서 "국토교통부_(TAGO)_버스노선정보" 활용신청을 했는지, 승인됐는지 확인해 주세요.');
  return null;
}

export async function collect(region, env) {
  const key0 = env.DATA_GO_KR_SERVICE_KEY;
  if (!key0) throw new Error('.env.local 에 DATA_GO_KR_SERVICE_KEY 가 없어요. 공공데이터포털 일반 인증키(Decoding)를 넣어 주세요.');
  const key = key0.includes('%') ? key0 : encodeURIComponent(key0);

  /** 한 번 호출. 정상(00)일 때만 저장한다. 결과: { items, totalCount } */
  async function callOnce(cacheName, op, params) {
    const qs = new URLSearchParams({ ...params, _type: 'json' }).toString();
    const url = `${BASE}/${op}?serviceKey=${key}&${qs}`;
    let body;
    try {
      body = await cachedFetch(cacheName, url, undefined, {
        keyParam: 'serviceKey',
        accept: (b) => String(b?.response?.header?.resultCode ?? '') === '00',
      });
    } catch (e) {
      throw explain(e.message) ?? e;
    }
    const header = body?.response?.header;
    if (String(header?.resultCode) !== '00') {
      const msg = `${header?.resultCode ?? '?'} ${header?.resultMsg ?? JSON.stringify(body).slice(0, 200)}`;
      throw explain(msg) ?? new Error(`${op}: ${msg}`);
    }
    const b = body.response.body ?? {};
    const raw = b.items?.item ?? [];
    return { items: Array.isArray(raw) ? raw : [raw], totalCount: Number(b.totalCount ?? 0) };
  }

  // 서버가 잠깐 바쁠 때(99 가용한 세션 없음, 5xx, 응답 없음 등)는 기다렸다가 다시 한다
  const WAITS_S = [3, 10, 30, 60, 120];
  async function call(cacheName, op, params) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await callOnce(cacheName, op, params);
      } catch (e) {
        if (e instanceof QuotaError || /권한이 없어요/.test(e.message) || attempt >= WAITS_S.length) throw e;
        const wait = WAITS_S[attempt];
        console.log(`  · 서버가 바빠요 (${e.name === 'TimeoutError' ? '응답 없음' : e.message.slice(0, 60)}) → ${wait}초 뒤 다시`);
        await sleep(wait * 1000);
      }
    }
  }

  /** 여러 쪽에 걸친 목록을 다 받기 */
  async function all(cacheName, op, params) {
    const out = [];
    for (let page = 1; ; page++) {
      const { items, totalCount } = await call(cacheName, op, { ...params, numOfRows: String(PAGE), pageNo: String(page) });
      out.push(...items);
      if (out.length >= totalCount || items.length < PAGE) return out;
    }
  }

  // 1. 이 지역의 도시
  const prefixes = region.bus.cityCodePrefixes ?? [];
  const cityList = await all('tagoCities', 'getCtyCodeList', {});
  const cities = cityList
    .map((c) => ({ code: String(c.citycode), name: String(c.cityname ?? '') }))
    .filter((c) => prefixes.some((p) => c.code.startsWith(p)) && !/서울/.test(c.name));
  if (!cities.length)
    throw new Error(
      `지역 설정의 도시코드 앞자리(${prefixes.join(', ')})에 맞는 도시가 없어요. TAGO 도시 목록: ` +
        cityList.map((c) => `${c.citycode} ${c.cityname}`).join(', '),
    );
  console.log(`1~3) 버스 노선·정류장 (TAGO): ${cities.map((c) => c.name).join(', ')}`);

  const stops = new Map();
  const busRoutes = [];
  for (const city of cities) {
    // 2. 노선 목록
    const routes = await all('tagoRoutes', 'getRouteNoList', { cityCode: city.code });
    let kept = 0;
    // 3. 노선별 정류장
    for (const r of routes) {
      const routeId = String(r.routeid);
      const items = await all('tagoRouteStops', 'getRouteAcctoThrghSttnList', { cityCode: city.code, routeId });
      const seq = items
        .map((it) => ({
          seq: Number(it.nodeord),
          stationId: String(it.nodeid),
          arsId: String(it.nodeno ?? ''),
          name: String(it.nodenm ?? '').trim(),
          lat: Number(it.gpslati),
          lng: Number(it.gpslong),
        }))
        .filter((s) => Number.isFinite(s.lat) && Number.isFinite(s.lng) && s.lat && s.lng)
        .sort((a, b) => a.seq - b.seq);
      if (seq.length < 2) continue;
      for (const s of seq) if (!stops.has(s.stationId)) stops.set(s.stationId, { id: s.stationId, arsId: s.arsId, name: s.name, lat: s.lat, lng: s.lng, type: null });
      busRoutes.push({
        id: routeId,
        name: String(r.routeno ?? '').trim(),
        routeType: String(r.routetp ?? '').trim(),
        city: city.name,
        headwayMin: null,
        firstTime: r.startvehicletime ?? null,
        lastTime: r.endvehicletime ?? null,
        stops: seq.map((s) => ({ ...s, direction: '' })),
      });
      kept++;
    }
    console.log(`  ${city.name}: 노선 ${kept}/${routes.length}개`);
  }
  console.log(`  합계 노선 ${busRoutes.length}개, 정류장 ${stops.size}개`);
  return { busStops: [...stops.values()], busRoutes };
}

// ---- 게임 노선으로 바꾸는 규칙 ----

const EXCLUDE_TYPE = /공항|심야|시외|고속|관광|투어|전세/;
const EXCLUDE_NAME = /예약|출근|퇴근|수요응답|DRT|맞춤|부정기|학생|통학|임시/;
const COLORS = { village_bus: '#57b947', city_bus: '#3d5bab', express_bus: '#e60012', wide_bus: '#e60012' };

/** TAGO 노선유형(글자) → 게임 노선 종류 */
export function normalizeRoute(r) {
  const t = String(r.routeType ?? '');
  if (EXCLUDE_TYPE.test(t)) return { include: false, reason: '공항·심야·시외·관광' };
  if (EXCLUDE_NAME.test(r.name)) return { include: false, reason: '예약·출퇴근·수요응답' };
  let mode = 'city_bus';
  if (/마을/.test(t)) mode = 'village_bus';
  else if (/광역/.test(t)) mode = 'wide_bus';
  else if (/직행|좌석|급행/.test(t)) mode = 'express_bus';
  const color = /지선/.test(t) ? '#3fa142' : /순환/.test(t) ? '#f2b70a' : COLORS[mode];
  return { include: true, mode, color };
}

/** 버스가 서지 않는 경로 표시용 지점 */
export const isVirtualStop = (s) => /미정차|가상|경유지점/.test(s.name ?? '');
