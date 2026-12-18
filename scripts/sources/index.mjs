// 출처 등록: regions/<id>.json 의 bus.source / subway.source 이름 → 모듈
import * as seoulBus from './seoul-bus.mjs';
import * as seoulXlsx from './seoul-xlsx.mjs';
import * as osm from './osm.mjs';
import * as tago from './tago.mjs';

const BUS = { seoul: seoulBus, 'seoul-xlsx': seoulXlsx, tago };
const SUBWAY = { osm };

function pick(table, kind, id) {
  const m = table[id];
  if (!m) throw new Error(`${kind} 출처 "${id}" 는 아직 없어요. 있는 출처: ${Object.keys(table).join(', ')} (scripts/sources/ 에 추가)`);
  return m;
}
// 버스나 지하철 중 하나만 있는 지역도 있다 (지하철만 모은 수도권 지하철 등)
const NO_BUS = {
  name: null,
  collect: async () => ({ busStops: [], busRoutes: [] }),
  normalizeRoute: () => ({ include: false, reason: '버스 없음' }),
  isVirtualStop: () => false,
};
const NO_SUBWAY = { name: null, none: true, collectStations: async () => ({ stations: [], exits: [] }), collectLines: async () => [], collectTracks: async () => [] };
export const busSource = (region) => (region.bus ? pick(BUS, '버스', region.bus.source) : NO_BUS);
export const subwaySource = (region) => (region.subway ? pick(SUBWAY, '지하철', region.subway.source) : NO_SUBWAY);
