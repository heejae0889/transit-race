// 출처 등록: regions/<id>.json 의 bus.source / subway.source 이름 → 모듈
import * as seoulBus from './seoul-bus.mjs';
import * as seoulXlsx from './seoul-xlsx.mjs';
import * as osm from './osm.mjs';

const BUS = { seoul: seoulBus, 'seoul-xlsx': seoulXlsx };
const SUBWAY = { osm };

function pick(table, kind, id) {
  const m = table[id];
  if (!m) throw new Error(`${kind} 출처 "${id}" 는 아직 없어요. 있는 출처: ${Object.keys(table).join(', ')} (scripts/sources/ 에 추가)`);
  return m;
}
export const busSource = (region) => pick(BUS, '버스', region.bus.source);
export const subwaySource = (region) => pick(SUBWAY, '지하철', region.subway.source);
