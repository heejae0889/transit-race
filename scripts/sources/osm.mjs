// 지하철 출처: OpenStreetMap (Overpass API) — 역·출구 좌표, 노선별 역 순서
// 라이선스: © OpenStreetMap contributors, ODbL (출처 표시 필요)
import { distM, overpassBbox, padBox } from '../lib/geo.mjs';
import { overpass } from '../lib/fetch.mjs';

export const name = '© OpenStreetMap contributors (ODbL)';

/** 역·출구. 실패하면 null */
export async function collectStations(region) {
  const bbox = overpassBbox(padBox(region.bbox, region.stationPadDeg));
  const q = `[out:json][timeout:60];(node["railway"="subway_entrance"](${bbox});node["railway"="station"](${bbox});node["public_transport"="station"](${bbox}););out body;`;
  const body = await overpass('osmSubway', q);
  if (!body) return null;
  const els = body.elements;
  const stations = els
    .filter((e) => (e.tags?.railway === 'station' || e.tags?.public_transport === 'station') && e.tags?.name)
    .map((e) => ({
      osmId: e.id,
      name: e.tags.name,
      lat: e.lat,
      lng: e.lon,
      kind: e.tags.subway === 'yes' || e.tags.station === 'subway' ? 'subway' : (e.tags.station ?? 'train'),
      line: e.tags.line ?? null,
    }));
  const exits = els
    .filter((e) => e.tags?.railway === 'subway_entrance')
    .map((e) => {
      const text = e.tags.description ?? e.tags.name ?? '';
      const m = text.match(/^(.+?)역\s*([0-9]+(?:-[0-9]+)?)\s*번/);
      let station = m ? m[1] : null;
      if (!station) {
        let best = null;
        let bd = 350;
        for (const s of stations) {
          const d = distM({ lat: e.lat, lng: e.lon }, s);
          if (d < bd) [best, bd] = [s, d];
        }
        station = best?.name ?? null;
      }
      return { osmId: e.id, station, exitNo: e.tags.ref ?? (m ? m[2] : null), lat: e.lat, lng: e.lon, wheelchair: e.tags.wheelchair ?? null };
    });
  console.log(`  역 ${stations.length}개, 출구 ${exits.length}개`);
  return { stations, exits };
}

/** 노선별 역 순서 (운행 계통마다 하나). 실패하면 [] */
export async function collectLines(region) {
  const q = `[out:json][timeout:180];rel["route"~"^(subway|train|light_rail)$"](${overpassBbox(region.bbox)})->.r;.r out body;node(r.r);out body;`;
  const body = await overpass('osmLines', q);
  if (!body) return [];
  const nodes = new Map(body.elements.filter((e) => e.type === 'node').map((e) => [e.id, e]));
  const lines = [];
  for (const rel of body.elements.filter((e) => e.type === 'relation')) {
    const memberNodes = rel.members.filter((m) => m.type === 'node');
    // 정차 지점(stop…) 순서를 쓰고, 없으면 역(station) 노드를 쓴다
    let picked = memberNodes.filter((m) => /^stop/.test(m.role));
    if (!picked.length) picked = memberNodes.filter((m) => nodes.get(m.ref)?.tags?.railway === 'station');
    const stops = picked.map((m) => nodes.get(m.ref)?.tags?.name).filter(Boolean);
    if (stops.length < 2) continue;
    lines.push({ id: rel.id, route: rel.tags.route, ref: rel.tags.ref ?? null, name: rel.tags.name ?? null, colour: rel.tags.colour ?? null, stops });
  }
  console.log(`  노선 ${lines.length}개 (${[...new Set(lines.map((l) => l.ref ?? l.name))].join(', ')})`);
  return lines;
}

// ---------- 게임 데이터로 바꿀 때 쓰는 규칙 ----------
/** "교대(법원·검찰청)", "삼성(무역센터)역", "강남 2호선" → "교대", "삼성", "강남" */
export const normStation = (n) =>
  (n ?? '')
    .replace(/\(.*?\)/g, '')
    .replace(/\s*\d+호선.*$/, '')
    .replace(/(신분당선|수인분당선|분당선|9호선)$/, '')
    .replace(/역$/, '')
    .trim();

const LINE_STYLE = {
  '1': '#0052a4', '2': '#00a84d', '3': '#ef7c1c', '4': '#00a5de', '5': '#996cac', '6': '#cd7c2f', '7': '#747f00',
  '8': '#e6186c', '9': '#bdb092', 신분당: '#d4003b', 수인분당: '#f5a200',
  경의중앙: '#77c4a3', 공항철도: '#0090d2', 경춘: '#0c8e72', 우이신설: '#b7c452', 신림: '#6789ca', 서해: '#8fc31f', 'GTX-A': '#9a6292',
};
// 노선별 배차(분) — 시간표 연결 전 추정값. 급행은 일반보다 드물다
const LINE_HEADWAY = {
  '1': 6, '2': 3, '3': 5, '4': 5, '5': 5, '6': 7, '7': 5, '8': 6, '9': 7, 신분당: 5, 수인분당: 7,
  경의중앙: 15, 공항철도: 10, 경춘: 20, 우이신설: 5, 신림: 5, 서해: 20, 'GTX-A': 10,
  '9 급행': 8, '수인분당 급행': 30, '1 급행': 20, '경의중앙 급행': 30, '공항철도 급행': 40,
};
// 이름으로 알아보는 노선 (숫자 호선이 아닌 것). 위에서부터 먼저 맞는 것
const NAMED_LINES = [
  [/신분당/, '신분당'],
  [/수인|분당/, '수인분당'],
  [/경의|중앙선/, '경의중앙'],
  [/공항철도|AREX/i, '공항철도'],
  [/경춘/, '경춘'],
  [/우이신설/, '우이신설'],
  [/신림/, '신림'],
  [/서해/, '서해'],
  [/GTX[- ]?A/i, 'GTX-A'],
];

/** OSM 노선 관계 → { key, name, color, headwayMin } (모르는 노선은 null) */
export function lineInfo(rel) {
  const txt = `${rel.ref ?? ''} ${rel.name ?? ''}`;
  const express = /급행/.test(rel.name ?? '') ? ' 급행' : '';
  let base = NAMED_LINES.find(([re]) => re.test(txt))?.[1] ?? null;
  base ??= (txt.match(/(\d)\s*호선/) ?? String(rel.ref ?? '').match(/^(\d)$/))?.[1] ?? null;
  if (!base) return null;
  const key = base + express;
  return {
    key,
    name: (/^\d$/.test(base) ? `${base}호선` : /선$|철도|GTX/.test(base) ? base : `${base}선`) + express,
    color: LINE_STYLE[base] ?? rel.colour ?? '#888',
    headwayMin: LINE_HEADWAY[key] ?? 6,
  };
}
