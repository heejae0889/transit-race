// 지하철 출처: OpenStreetMap (Overpass API) — 역·출구 좌표, 노선별 역 순서
// 라이선스: © OpenStreetMap contributors, ODbL (출처 표시 필요)
import { distM, overpassBbox, padBox } from '../lib/geo.mjs';
import { overpass } from '../lib/fetch.mjs';

export const name = '© OpenStreetMap contributors (ODbL)';

/** 역·출구. 실패하면 null */
export async function collectStations(region) {
  const bbox = overpassBbox(padBox(region.bbox, region.stationPadDeg));
  const wait = region.subway?.overpassTimeoutS ?? 25;
  const q = `[out:json][timeout:${Math.max(60, wait)}];(node["railway"="subway_entrance"](${bbox});node["railway"="station"](${bbox});node["public_transport"="station"](${bbox}););out body;`;
  const body = await overpass('osmSubway', q, wait * 1000);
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
  const types = region.subway?.routeTypes ?? 'subway|train|light_rail|monorail';
  const q = `[out:json][timeout:180];rel["route"~"^(${types})$"](${overpassBbox(region.bbox)})->.r;.r out body;node(r.r);out body;`;
  const body = await overpass('osmLines', q, (region.subway?.overpassTimeoutS ?? 25) * 1000);
  if (!body) return [];
  const nodes = new Map(body.elements.filter((e) => e.type === 'node').map((e) => [e.id, e]));
  const lines = [];
  for (const rel of body.elements.filter((e) => e.type === 'relation')) {
    const memberNodes = rel.members.filter((m) => m.type === 'node');
    // 정차 지점(stop…) 순서를 쓰고, 없으면 역(station) 노드를 쓴다
    let picked = memberNodes.filter((m) => /^stop/.test(m.role));
    if (!picked.length) picked = memberNodes.filter((m) => nodes.get(m.ref)?.tags?.railway === 'station');
    const named = picked.map((m) => nodes.get(m.ref)).filter((nd) => nd?.tags?.name);
    if (named.length < 2) continue;
    const stops = named.map((nd) => nd.tags.name);
    // 정차 지점 좌표: 같은 이름의 역이 여러 곳일 때(양평 등) 어느 역인지 고르는 데 쓴다
    const points = named.map((nd) => ({ lat: nd.lat, lng: nd.lon }));
    lines.push({ id: rel.id, route: rel.tags.route, ref: rel.tags.ref ?? null, name: rel.tags.name ?? null, service: rel.tags.service ?? null, colour: rel.tags.colour ?? null, stops, points });
  }
  console.log(`  노선 ${lines.length}개 (${[...new Set(lines.map((l) => l.ref ?? l.name))].join(', ')})`);
  return lines;
}

/**
 * 이름 붙은 선로(railway=rail)의 모양. 지역 설정의 subway.trackLines(선로 이름 목록)에 있는 것만.
 * 열차 운행 계통이 빠진 노선(장항선·충북선 …)을 선로 모양으로 만드는 데 쓴다 (scripts/lib/rail-tracks.mjs). 실패하면 null
 */
export async function collectTracks(region) {
  const names = region.subway?.trackLines;
  if (!names?.length) return [];
  const re = `^(${names.join('|')})$`;
  const q = `[out:json][timeout:180];way["railway"="rail"]["name"~"${re}"](${overpassBbox(region.bbox)});out tags geom;`;
  const body = await overpass('osmTracks', q, (region.subway?.overpassTimeoutS ?? 25) * 1000);
  if (!body) return null;
  const byName = new Map();
  for (const w of body.elements) {
    if (!w.geometry?.length) continue;
    const k = w.tags.name;
    if (!byName.has(k)) byName.set(k, []);
    byName.get(k).push(w.geometry.map((p) => [Math.round(p.lat * 1e5) / 1e5, Math.round(p.lon * 1e5) / 1e5]));
  }
  const tracks = [...byName].map(([name, ways]) => ({ name, ways }));
  console.log(`  선로 ${tracks.length}개 (${tracks.map((t) => t.name).join(', ')})`);
  return tracks;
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
  인천1: '#7ca8d5', 인천2: '#ed8b00', 김포골드: '#a17800', 의정부: '#fda600', 에버라인: '#509f22', 경강: '#003da5',
};
// 노선별 배차(분) — 시간표 연결 전 추정값. 급행은 일반보다 드물다
const LINE_HEADWAY = {
  '1': 6, '2': 3, '3': 5, '4': 5, '5': 5, '6': 7, '7': 5, '8': 6, '9': 7, 신분당: 5, 수인분당: 7,
  경의중앙: 15, 공항철도: 10, 경춘: 20, 우이신설: 5, 신림: 5, 서해: 20, 'GTX-A': 10,
  인천1: 7, 인천2: 7, 김포골드: 5, 의정부: 8, 에버라인: 8, 경강: 20,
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
  [/인천\s*(도시철도\s*)?1\s*호선/, '인천1'],
  [/인천\s*(도시철도\s*)?2\s*호선/, '인천2'],
  [/김포\s*골드/, '김포골드'],
  [/의정부\s*경전철|U\s*Line/i, '의정부'],
  [/에버라인|용인\s*경전철/, '에버라인'],
  [/경강/, '경강'],
];
const NAMED_LABEL = { 인천1: '인천 1호선', 인천2: '인천 2호선', 김포골드: '김포골드라인', 의정부: '의정부경전철', 에버라인: '용인에버라인', 경강: '경강선' };

// 수도권 밖 도시철도: 지역 설정의 subway.city 로 고른다. 이름에 도시를 붙여 서울 호선과 헷갈리지 않게
const CITY_LINES = {
  busan: {
    label: '부산',
    named: [[/동해/, '동해', '동해선'], [/김해/, '부산김해', '부산김해경전철']],
    color: { 1: '#f06a00', 2: '#81bf48', 3: '#bb8c00', 4: '#217dcb', 동해: '#0072bc', 부산김해: '#8652a1' },
    headway: { 1: 5, 2: 6, 3: 7, 4: 8, 동해: 15, 부산김해: 7 },
  },
  daegu: {
    label: '대구',
    named: [[/대경/, '대경', '대경선']],
    color: { 1: '#d93f5c', 2: '#00aa80', 3: '#ffb100', 대경: '#0072bc' },
    headway: { 1: 6, 2: 6, 3: 7, 대경: 30 },
  },
  daejeon: { label: '대전', named: [], color: { 1: '#007448' }, headway: { 1: 7 } },
  gwangju: { label: '광주', named: [], color: { 1: '#009088' }, headway: { 1: 8 } },
};

// 기차 (전국): 열차 등급별. kmh = 표정속도(정차 포함), fareKmWon = km당 요금(일반실 대략), minFareWon = 최저 운임
const RAIL_CLASSES = [
  [/KTX/i, { key: 'KTX', name: 'KTX', color: '#1b4ea1', kmh: 150, headwayMin: 30, fareKmWon: 165, minFareWon: 8400 }],
  [/SRT/i, { key: 'SRT', name: 'SRT', color: '#6b1f4f', kmh: 150, headwayMin: 40, fareKmWon: 145, minFareWon: 7600 }],
  [/ITX[- ]?새마을/i, { key: 'ITX-새마을', name: 'ITX-새마을', color: '#c8102e', kmh: 85, headwayMin: 90, fareKmWon: 105, minFareWon: 4800 }],
  [/ITX[- ]?청춘/i, { key: 'ITX-청춘', name: 'ITX-청춘', color: '#0c8e72', kmh: 80, headwayMin: 40, fareKmWon: 90, minFareWon: 2700 }],
  [/ITX[- ]?마음/i, { key: 'ITX-마음', name: 'ITX-마음', color: '#3e8ede', kmh: 80, headwayMin: 120, fareKmWon: 95, minFareWon: 4800 }],
  [/새마을/, { key: '새마을', name: '새마을호', color: '#c8102e', kmh: 85, headwayMin: 120, fareKmWon: 105, minFareWon: 4800 }],
  [/무궁화/, { key: '무궁화', name: '무궁화호', color: '#e07c00', kmh: 70, headwayMin: 90, fareKmWon: 72, minFareWon: 2600 }],
  [/누리로/, { key: '누리로', name: '누리로', color: '#e07c00', kmh: 70, headwayMin: 120, fareKmWon: 72, minFareWon: 2600 }],
];
const GENERAL = RAIL_CLASSES.find(([, c]) => c.key === '무궁화')[1];
export const GENERAL_TRAIN = GENERAL;
function railLineInfo(rel) {
  const name = rel.name ?? '';
  // 북한 노선(영문 이름), 전철(수도권·부산 지하철 지역에서 따로 만든다), 공항철도는 뺀다
  if (!/[가-힣]/.test(name) || /commut/.test(rel.service ?? '') || /전철|공항철도|비행장|제철소/.test(name)) return null;
  const hit = RAIL_CLASSES.find(([re]) => re.test(`${rel.ref ?? ''} ${name}`));
  if (hit) return { ...hit[1], mode: 'train' };
  // 등급 없이 노선 이름만 있는 관계(경전선, 태백선, 영동선 …)는 모든 역에 서는 일반열차로 본다
  const line = name.match(/^([가-힣]+선)(\s|\(|$)/)?.[1];
  return line ? { ...GENERAL, key: `무궁화-${line}`, name: `무궁화호 (${line})`, mode: 'train' } : null;
}

function cityLineInfo(rel, city) {
  if (city === 'rail') return railLineInfo(rel);
  const c = CITY_LINES[city];
  if (!c) throw new Error(`지하철 도시 "${city}" 는 아직 없어요. 있는 도시: capital, ${Object.keys(CITY_LINES).join(', ')}`);
  const txt = `${rel.ref ?? ''} ${rel.name ?? ''}`;
  const named = c.named.find(([re]) => re.test(txt));
  const base = named?.[1] ?? (txt.match(/(\d)\s*호선/) ?? String(rel.ref ?? '').match(/^(\d)$/))?.[1] ?? null;
  if (!base || !c.color[base]) return null;
  return { key: `${city}-${base}`, name: named?.[2] ?? `${c.label} ${base}호선`, color: c.color[base], headwayMin: c.headway[base] ?? 8 };
}

/** OSM 노선 관계 → { key, name, color, headwayMin } (모르는 노선은 null). city: 지역 설정의 subway.city (기본 수도권) */
export function lineInfo(rel, city = 'capital') {
  if (city !== 'capital') return cityLineInfo(rel, city);
  const txt = `${rel.ref ?? ''} ${rel.name ?? ''}`;
  const express = /급행/.test(rel.name ?? '') ? ' 급행' : '';
  let base = NAMED_LINES.find(([re]) => re.test(txt))?.[1] ?? null;
  base ??= (txt.match(/(\d)\s*호선/) ?? String(rel.ref ?? '').match(/^(\d)$/))?.[1] ?? null;
  if (!base) return null;
  const key = base + express;
  return {
    key,
    name: (NAMED_LABEL[base] ?? (/^\d$/.test(base) ? `${base}호선` : /선$|철도|GTX/.test(base) ? base : `${base}선`)) + express,
    color: LINE_STYLE[base] ?? rel.colour ?? '#888',
    headwayMin: LINE_HEADWAY[key] ?? 6,
  };
}
