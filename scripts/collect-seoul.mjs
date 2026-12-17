#!/usr/bin/env node
// 서울 강남 일대 대중교통 데이터 수집 스크립트
//
// 실행:  node scripts/collect-seoul.mjs            (기본: 교대~삼성 일대)
//        node scripts/collect-seoul.mjs --fresh    (저장해 둔 응답을 무시하고 다시 받기)
//
// 받는 것
//   - 버스정류장: 서울특별시_정류소정보조회 (getStationByPos)            — DATA_GO_KR_SERVICE_KEY
//   - 정류장별 경유 노선·배차간격: 정류소정보조회 (getRouteByStation)      — DATA_GO_KR_SERVICE_KEY
//   - 노선별 정류장 순서·좌표: 서울특별시_노선정보조회 (getStaionByRoute)  — DATA_GO_KR_SERVICE_KEY
//   - 지하철역·출구 좌표: OpenStreetMap Overpass API (키 필요 없음)
//
// 결과
//   - data/raw/cache/*.json   : API 원본 응답 (다시 실행하면 이걸 재사용해서 호출 수를 아낀다)
//   - data/seoul/gangnam.json : 게임에서 쓰는 정리본
//
// 키는 .env.local 에서 읽는다. 키 값은 화면에 출력하지 않는다.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------- 설정 ----------
const REGION = {
  id: 'seoul-gangnam',
  // 교대 ~ 삼성 (2호선 축) 일대
  minLat: 37.49,
  maxLat: 37.512,
  minLng: 127.01,
  maxLng: 127.066,
};
const GRID_STEP_M = 600; // 정류장 검색 격자 간격
const SEARCH_RADIUS_M = 450; // 격자점마다 검색 반경
const DELAY_MS = 120; // 호출 사이 간격 (서버 부담 줄이기)

const FRESH = process.argv.includes('--fresh');
const CACHE_DIR = join('data', 'raw', 'cache');
const OUT_DIR = join('data', 'seoul');

// ---------- .env.local 읽기 ----------
function loadEnv() {
  const env = {};
  for (const file of ['.env.local', '.env']) {
    if (!existsSync(file)) continue;
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m && !(m[1] in env)) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  }
  return env;
}
const env = { ...loadEnv(), ...process.env };

// .env.example 은 GitHub에 올라가는 파일이라 값이 들어 있으면 안 된다
if (existsSync('.env.example')) {
  const filled = readFileSync('.env.example', 'utf8')
    .split('\n')
    .filter((l) => /^\s*[A-Z0-9_]+\s*=\s*\S/.test(l))
    .map((l) => l.split('=')[0].trim());
  if (filled.length) {
    console.warn(`⚠ .env.example 에 값이 들어 있어요 (${filled.join(', ')}). 이 파일은 GitHub에 올라가요!`);
    console.warn('  키는 .env.local 에만 넣고, .env.example 은  git checkout .env.example  으로 되돌려 주세요.\n');
  }
}
const DATA_KEY = env.DATA_GO_KR_SERVICE_KEY;
if (!DATA_KEY) {
  console.error('✗ .env.local 에 DATA_GO_KR_SERVICE_KEY 가 없어요. 공공데이터포털 일반 인증키(Decoding)를 넣어 주세요.');
  process.exit(1);
}

// ---------- 공통 ----------
mkdirSync(CACHE_DIR, { recursive: true });
mkdirSync(OUT_DIR, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let calls = 0;
let cacheHits = 0;

/** 키를 뺀 주소로 캐시 이름을 만든다 (키가 파일에 남지 않게) */
async function cachedFetch(name, url, init, { keyParam } = {}) {
  const publicUrl = keyParam ? url.replace(new RegExp(`${keyParam}=[^&]*`), `${keyParam}=KEY`) : url;
  const hash = createHash('sha1').update(publicUrl + (init?.body ?? '')).digest('hex').slice(0, 16);
  const file = join(CACHE_DIR, `${name}-${hash}.json`);
  if (!FRESH && existsSync(file)) {
    cacheHits++;
    return JSON.parse(readFileSync(file, 'utf8')).body;
  }
  await sleep(DELAY_MS);
  calls++;
  const res = await fetch(url, init);
  const text = await res.text();
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status} ${text.slice(0, 200)}`);
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    throw new Error(`${name}: JSON이 아닌 응답이 왔어요 → ${text.slice(0, 300)}`);
  }
  writeFileSync(file, JSON.stringify({ url: publicUrl, savedAt: new Date().toISOString(), body }, null, 1));
  return body;
}

/** 서울 버스 API (ws.bus.go.kr) 호출. 응답의 itemList 배열을 돌려준다 */
async function seoulBus(name, path, params) {
  const qs = new URLSearchParams({ ...params, resultType: 'json' }).toString();
  // Decoding 키는 인코딩해서, 이미 인코딩된 키(%가 들어 있음)는 그대로 보낸다
  const key = DATA_KEY.includes('%') ? DATA_KEY : encodeURIComponent(DATA_KEY);
  const url = `http://ws.bus.go.kr/api/rest/${path}?serviceKey=${key}&${qs}`;
  const body = await cachedFetch(name, url, undefined, { keyParam: 'serviceKey' });
  const header = body?.msgHeader;
  if (header && String(header.headerCd) !== '0' && String(header.headerCd) !== '4') {
    // 0 = 정상, 4 = 결과 없음
    throw new Error(`${name}: ${header.headerCd} ${header.headerMsg}`);
  }
  const list = body?.msgBody?.itemList;
  return Array.isArray(list) ? list : list ? [list] : [];
}

// 거리(m)
const R = 6371000;
const rad = (d) => (d * Math.PI) / 180;
function distM(a, b) {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const inRegion = (p) => p.lat >= REGION.minLat && p.lat <= REGION.maxLat && p.lng >= REGION.minLng && p.lng <= REGION.maxLng;
const num = (v) => (v === undefined || v === null || v === '' ? null : Number(v));

// ---------- 1. 버스정류장 ----------
async function collectBusStops() {
  const latStep = GRID_STEP_M / 111_320;
  const lngStep = GRID_STEP_M / (111_320 * Math.cos(rad((REGION.minLat + REGION.maxLat) / 2)));
  const stops = new Map();
  let points = 0;
  for (let lat = REGION.minLat; lat <= REGION.maxLat + latStep / 2; lat += latStep) {
    for (let lng = REGION.minLng; lng <= REGION.maxLng + lngStep / 2; lng += lngStep) {
      points++;
      const items = await seoulBus('stationByPos', 'stationinfo/getStationByPos', {
        tmX: lng.toFixed(6),
        tmY: lat.toFixed(6),
        radius: String(SEARCH_RADIUS_M),
      });
      for (const it of items) {
        const p = { lat: num(it.gpsY), lng: num(it.gpsX) };
        if (!p.lat || !p.lng || !inRegion(p)) continue;
        const arsId = String(it.arsId ?? '').trim();
        const id = String(it.stationId ?? it.station ?? arsId);
        if (!stops.has(id)) stops.set(id, { id, arsId, name: it.stationNm, ...p, type: it.stationTp ?? null });
      }
    }
  }
  console.log(`  격자 ${points}곳 검색 → 정류장 ${stops.size}개`);
  return [...stops.values()];
}

// ---------- 2. 정류장별 경유 노선 ----------
async function collectRoutesAtStops(stops) {
  const routes = new Map();
  let done = 0;
  for (const s of stops) {
    if (!s.arsId || s.arsId === '0' || s.arsId === '-') continue; // 가상 정류장 등
    const items = await seoulBus('routeByStation', 'stationinfo/getRouteByStation', { arsId: s.arsId });
    for (const it of items) {
      const id = String(it.busRouteId);
      if (!routes.has(id)) {
        routes.set(id, {
          id,
          name: it.busRouteNm ?? it.busRouteAbrv,
          routeType: num(it.busRouteType ?? it.routeType),
          headwayMin: num(it.term),
          firstTime: it.firstBusTm ?? null,
          lastTime: it.lastBusTm ?? null,
        });
      }
    }
    if (++done % 50 === 0) console.log(`  정류장 ${done}/${stops.length} 처리…`);
  }
  console.log(`  경유 노선 ${routes.size}개`);
  return [...routes.values()];
}

// ---------- 3. 노선별 정류장 순서 ----------
async function collectRouteStops(routes) {
  const out = [];
  let done = 0;
  for (const r of routes) {
    const items = await seoulBus('stationByRoute', 'busRouteInfo/getStaionByRoute', { busRouteId: r.id });
    const stops = items
      .map((it) => ({
        seq: num(it.seq),
        stationId: String(it.station),
        arsId: String(it.arsId ?? ''),
        name: it.stationNm,
        lat: num(it.gpsY),
        lng: num(it.gpsX),
        direction: it.direction ?? null, // 진행방향 (다음 방면 이름)
        transYn: it.transYn ?? null, // 회차 지점 여부 (있을 때)
        section: it.section ?? null,
      }))
      .filter((s) => s.lat && s.lng)
      .sort((a, b) => a.seq - b.seq);
    out.push({ ...r, stops });
    if (++done % 25 === 0) console.log(`  노선 ${done}/${routes.length} 처리…`);
  }
  return out;
}

/** Overpass 요청: 서버 4곳을 돌며 최대 3번 재시도. 실패하면 null */
async function overpass(cacheName, q) {
  const servers = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
    'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
    'https://overpass.private.coffee/api/interpreter',
  ];
  let body;
  outer: for (let attempt = 1; attempt <= 3; attempt++) {
    for (const url of servers) {
      try {
        body = await cachedFetch(cacheName, url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Accept: 'application/json',
            // Overpass는 User-Agent가 없거나 기본값이면 406/429로 거절한다
            'User-Agent': 'transit-race-data/0.1 (+https://github.com/heejae0889/transit-race)',
          },
          body: 'data=' + encodeURIComponent(q),
        });
        if (Array.isArray(body?.elements) && body.elements.length) break outer;
        body = undefined;
      } catch (e) {
        const short = e.message.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 90);
        console.log(`  ${new URL(url).host} 실패 (${short})`);
      }
    }
    if (attempt < 3) {
      console.log(`  서버가 모두 바빠요. ${attempt * 15}초 뒤 다시 시도 (${attempt}/3)`);
      await sleep(attempt * 15_000);
    }
  }
  return body ?? null;
}

// ---------- 4. 지하철역·출구 (OpenStreetMap) ----------
async function collectSubwayOsm() {
  const pad = 0.009; // 게임 범위(지역+600m)보다 넉넉하게: 경계의 역이 빠지면 노선이 끊긴다
  const bbox = [REGION.minLat - pad, REGION.minLng - pad, REGION.maxLat + pad, REGION.maxLng + pad].join(',');
  const q = `[out:json][timeout:40];(node["railway"="subway_entrance"](${bbox});node["railway"="station"](${bbox});node["public_transport"="station"](${bbox}););out body;`;
  const body = await overpass('osmSubway', q);
  if (!body) return null;

  const els = body.elements ?? [];
  const stations = els
    .filter((e) => e.tags?.railway === 'station' || e.tags?.public_transport === 'station')
    .filter((e) => e.tags?.name)
    .map((e) => ({
      osmId: e.id,
      name: e.tags.name,
      lat: e.lat,
      lng: e.lon,
      kind: e.tags.subway === 'yes' || e.tags.station === 'subway' ? 'subway' : e.tags.station ?? 'train',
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
        let bd = Infinity;
        for (const s of stations) {
          const d = distM({ lat: e.lat, lng: e.lon }, s);
          if (d < bd) {
            bd = d;
            best = s;
          }
        }
        station = bd < 350 ? best.name : null;
      }
      return { osmId: e.id, station, exitNo: e.tags.ref ?? (m ? m[2] : null), lat: e.lat, lng: e.lon, wheelchair: e.tags.wheelchair ?? null };
    });
  console.log(`  역 ${stations.length}개, 출구 ${exits.length}개`);
  return { stations, exits };
}

// ---------- 5. 지하철 노선 순서 (OpenStreetMap 노선 관계) ----------
async function collectSubwayLines() {
  const bbox = [REGION.minLat, REGION.minLng, REGION.maxLat, REGION.maxLng].join(',');
  const q = `[out:json][timeout:60];rel["route"~"^(subway|train|light_rail)$"](${bbox})->.r;.r out body;node(r.r);out body;`;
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

/** 게임 코드에 들어 있는 OSM 역·출구 (네트워크 실패 시 대체) */
function loadGameOsm() {
  const src = readFileSync(join('src', 'game', 'data', 'osmSubway.ts'), 'utf8');
  const stations = [...src.matchAll(/\['([^']+)',\s*([0-9.]+),\s*([0-9.]+)\]/g)].map((m) => ({
    osmId: null,
    name: m[1],
    lat: +m[2],
    lng: +m[3],
    kind: 'subway',
    line: '2',
  }));
  const exits = [...src.matchAll(/\['([^']+)',\s*'([0-9-]+)',\s*([0-9.]+),\s*([0-9.]+)\]/g)].map((m) => ({
    osmId: null,
    station: m[1],
    exitNo: m[2],
    lat: +m[3],
    lng: +m[4],
    wheelchair: null,
  }));
  console.log(`  역 ${stations.length}개, 출구 ${exits.length}개 (내장본)`);
  return { stations, exits };
}

// ---------- 실행 ----------
const started = Date.now();
console.log(`서울 데이터 수집: ${REGION.id} (${REGION.minLat}~${REGION.maxLat}, ${REGION.minLng}~${REGION.maxLng})`);
try {
  console.log('1) 버스정류장');
  const busStops = await collectBusStops();
  console.log('2) 정류장별 경유 노선');
  const routeList = await collectRoutesAtStops(busStops);
  console.log('3) 노선별 정류장 순서');
  const busRoutes = await collectRouteStops(routeList);
  console.log('4) 지하철역·출구 (OpenStreetMap)');
  let subway = await collectSubwayOsm();
  let subwaySource = '© OpenStreetMap contributors (ODbL)';
  if (!subway) {
    console.log('  OpenStreetMap 서버에 연결하지 못해서, 게임에 들어 있는 OSM 출구 데이터(src/game/data/osmSubway.ts)로 대신해요.');
    console.log('  나중에 다시 실행하면 새로 받아요.');
    subway = loadGameOsm();
    subwaySource += ' — 게임 내장본';
  }

  console.log('5) 지하철 노선 순서 (OpenStreetMap)');
  let subwayLines = await collectSubwayLines();
  const linesFile = join(OUT_DIR, 'subway-lines.json');
  if (subwayLines.length) {
    writeFileSync(linesFile, JSON.stringify({ source: '© OpenStreetMap contributors (ODbL), Overpass API', fetchedAt: new Date().toISOString(), lines: subwayLines }));
  } else if (existsSync(linesFile)) {
    subwayLines = JSON.parse(readFileSync(linesFile, 'utf8')).lines;
    console.log(`  받지 못해서, 예전에 받아 둔 노선 ${subwayLines.length}개(${linesFile})를 그대로 써요.`);
  } else {
    console.log('  받지 못했어요. 게임에는 2호선만 들어가요. 나중에 다시 실행해 주세요.');
  }

  const out = {
    region: REGION,
    generatedAt: new Date().toISOString(),
    sources: {
      bus: '서울특별시_정류소정보조회, 서울특별시_노선정보조회 (공공데이터포털)',
      subway: subwaySource,
    },
    busStops,
    busRoutes,
    subwayStations: subway.stations,
    subwayExits: subway.exits,
    subwayLines,
  };
  writeFileSync(join(OUT_DIR, 'gangnam.json'), JSON.stringify(out));
  console.log(
    `\n✓ 완료: data/seoul/gangnam.json\n  버스정류장 ${busStops.length} · 버스노선 ${busRoutes.length} · 지하철역 ${subway.stations.length} · 출구 ${subway.exits.length}`,
  );
  console.log(`  API 호출 ${calls}번, 저장해 둔 응답 재사용 ${cacheHits}번, ${((Date.now() - started) / 1000).toFixed(0)}초`);
  console.log('\n다음: npm run data:check 로 검사하고, npm run data:build 로 게임 데이터를 만들어요.');
} catch (e) {
  console.error(`\n✗ 실패: ${e.message}`);
  console.error(`  (지금까지 API 호출 ${calls}번. 받은 응답은 저장돼 있어서 다시 실행하면 이어서 진행돼요)`);
  process.exit(1);
}
