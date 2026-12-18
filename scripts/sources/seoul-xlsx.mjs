// 버스 출처: 서울시 버스노선별 정류소 정보 엑셀 (서울 열린데이터광장, 매달 갱신)
//   https://data.seoul.go.kr/dataList/OA-1095/F/1/datasetView.do → "서울시버스노선별정류소정보(날짜).xlsx"
//   받은 파일을 지역 설정의 bus.file 자리(예: data/raw/seoul-bus-route-stops.xlsx)에 둔다.
// 라이선스: 공공누리 1유형 (출처표시, 상업적 이용·변경 가능)
//
// 서울 전체 노선의 정류장 순서가 한 파일에 있어서, 정류장마다 API를 부르지 않아도 된다.
// 열: ROUTE_ID, 노선명, 순번, NODE_ID, ARS_ID, 정류소명, X좌표(경도), Y좌표(위도)
// 노선 종류(간선·지선·마을…)와 배차 간격은 파일에 없다 → 종류는 노선 번호 모양으로 정하고, 배차는 종류별 기본값을 쓴다.

import { existsSync } from 'node:fs';
import readXlsxFile from 'read-excel-file/node';
import { inBox } from '../lib/geo.mjs';
export { normalizeRoute, isVirtualStop } from './seoul-bus.mjs';

export const name = '서울시 버스노선별 정류소 정보 (서울 열린데이터광장, 공공누리 1유형)';

const COLUMNS = { routeId: 'ROUTE_ID', routeName: '노선명', seq: '순번', nodeId: 'NODE_ID', arsId: 'ARS_ID', stopName: '정류소명', x: 'X좌표', y: 'Y좌표' };

/**
 * 노선 번호 모양 → 서울 노선유형 코드 (seoul-bus.mjs 의 normalizeRoute 가 쓰는 값)
 *   1 공항, 2 마을, 3 간선, 4 지선, 5 순환, 6 광역, 15 심야
 */
export function routeTypeOf(routeName) {
  const n = String(routeName).trim();
  if (/^N\d/.test(n)) return 15; // 심야 N13, N6000
  if (/^[가-힣]+\d/.test(n)) return 2; // 마을 강남01, 서초22
  if (/^60\d\d/.test(n)) return 1; // 공항 6001~6030
  if (/^9\d{3}/.test(n)) return 6; // 광역 9401
  if (/^0\d/.test(n) || /^\d{2}[A-Z]?$/.test(n)) return 5; // 순환 01A, 0017
  const base = n.match(/^\d+/)?.[0];
  if (base?.length === 4) return 4; // 지선 1017, 2312A
  return 3; // 간선 100, 702A
}

export async function collect(region) {
  const file = region.bus.file;
  if (!file || !existsSync(file))
    throw new Error(
      `버스 엑셀 파일(${file})이 없어요. 서울 열린데이터광장 "서울시 버스 노선 정보 조회"(OA-1095)에서 ` +
        `"서울시버스노선별정류소정보(날짜).xlsx"를 받아 ${file} 로 저장해 주세요.`,
    );
  console.log(`1~3) 버스 노선·정류장 (${file})`);
  const sheets = await readXlsxFile(file);
  const rows = (Array.isArray(sheets[0]?.data) ? sheets[0].data : sheets) ?? [];
  const header = rows[0]?.map((h) => String(h ?? '').trim()) ?? [];
  const col = Object.fromEntries(Object.entries(COLUMNS).map(([k, title]) => [k, header.indexOf(title)]));
  const missing = Object.entries(col).filter(([, i]) => i < 0).map(([k]) => COLUMNS[k]);
  if (missing.length) throw new Error(`엑셀에 이 열이 없어요: ${missing.join(', ')} (있는 열: ${header.join(', ')})`);

  const inside = inBox(region.bbox);
  const routes = new Map();
  const stops = new Map();
  for (const r of rows.slice(1)) {
    const lat = Number(r[col.y]);
    const lng = Number(r[col.x]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || !lat || !lng) continue;
    const routeId = String(r[col.routeId]);
    const routeName = String(r[col.routeName] ?? '').trim();
    const ars = String(r[col.arsId] ?? '').trim();
    const stop = {
      seq: Number(r[col.seq]),
      stationId: String(r[col.nodeId]),
      arsId: /^\d{1,4}$/.test(ars) ? ars.padStart(5, '0') : ars, // 엑셀에서 앞자리 0이 빠진 번호
      name: String(r[col.stopName] ?? '').trim(),
      lat,
      lng,
    };
    let route = routes.get(routeId);
    if (!route) {
      route = { id: routeId, name: routeName, routeType: routeTypeOf(routeName), headwayMin: null, firstTime: null, lastTime: null, stops: [] };
      routes.set(routeId, route);
    }
    route.stops.push(stop);
    if (inside(stop) && !stops.has(stop.stationId))
      stops.set(stop.stationId, { id: stop.stationId, arsId: stop.arsId, name: stop.name, lat, lng, type: null });
  }
  for (const r of routes.values()) r.stops.sort((a, b) => a.seq - b.seq);
  const busRoutes = [...routes.values()];
  const types = {};
  for (const r of busRoutes) types[r.routeType] = (types[r.routeType] ?? 0) + 1;
  console.log(`  노선 ${busRoutes.length}개 (종류별 ${JSON.stringify(types)}), 지역 안 정류장 ${stops.size}개`);
  return { busStops: [...stops.values()], busRoutes };
}
