// 응답을 저장해 두고 다시 쓰는 요청 + Overpass(OpenStreetMap) 요청
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const CACHE_DIR = join('data', 'raw', 'cache');
const DELAY_MS = 120; // 호출 사이 간격 (서버 부담 줄이기)
export const stats = { calls: 0, cacheHits: 0 };
const FRESH = process.argv.includes('--fresh');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 키를 뺀 주소로 캐시 이름을 만든다 (키가 파일에 남지 않게) */
export async function cachedFetch(name, url, init, { keyParam, accept } = {}) {
  mkdirSync(CACHE_DIR, { recursive: true });
  const publicUrl = keyParam ? url.replace(new RegExp(`${keyParam}=[^&]*`), `${keyParam}=KEY`) : url;
  const hash = createHash('sha1').update(publicUrl + (init?.body ?? '')).digest('hex').slice(0, 16);
  const file = join(CACHE_DIR, `${name}-${hash}.json`);
  if (!FRESH && existsSync(file)) {
    stats.cacheHits++;
    return JSON.parse(readFileSync(file, 'utf8')).body;
  }
  await sleep(DELAY_MS);
  stats.calls++;
  // 응답이 없는 서버를 끝없이 기다리지 않게 (기본 30초)
  const { timeoutMs = 30_000, ...rest } = init ?? {};
  const res = await fetch(url, { ...rest, signal: AbortSignal.timeout(timeoutMs) });
  const text = await res.text();
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status} ${text.slice(0, 200)}`);
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    throw new Error(`${name}: JSON이 아닌 응답이 왔어요 → ${text.slice(0, 300)}`);
  }
  // 오류 응답(한도 초과·키 오류 등)은 저장하지 않는다: 다시 실행하면 그 요청부터 새로 한다
  if (accept && !accept(body)) return body;
  writeFileSync(file, JSON.stringify({ url: publicUrl, savedAt: new Date().toISOString(), body }, null, 1));
  return body;
}

const OVERPASS_SERVERS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];

/** Overpass 요청: 서버 4곳을 돌며 2번까지 시도 (서버마다 기본 25초 제한, 전국처럼 큰 범위는 더 길게). 실패하면 null */
export async function overpass(cacheName, q, timeoutMs = 25_000) {
  for (let attempt = 1; attempt <= 2; attempt++) {
    for (const url of OVERPASS_SERVERS) {
      try {
        const body = await cachedFetch(cacheName, url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Accept: 'application/json',
            // Overpass는 User-Agent가 없거나 기본값이면 406/429로 거절한다
            'User-Agent': 'transit-race-data/0.1 (+https://github.com/heejae0889/transit-race)',
          },
          body: 'data=' + encodeURIComponent(q),
          timeoutMs,
        });
        if (Array.isArray(body?.elements) && body.elements.length) {
          console.log(`  ✓ ${new URL(url).host} 에서 받음`);
          return body;
        }
      } catch (e) {
        // 서버가 바쁜 건 흔한 일이라 짧게만 적고 다음 서버로 넘어간다
        const why = e.name === 'TimeoutError' ? '응답 없음' : /HTTP (\d+)/.exec(e.message)?.[1] ?? (/JSON이 아닌/.test(e.message) ? '혼잡 안내 페이지' : '연결 실패');
        console.log(`  · ${new URL(url).host} 바쁨 (${why}) → 다음 서버`);
      }
    }
    if (attempt < 2) {
      console.log('  · 서버가 모두 바빠요. 15초 뒤 한 번 더 돌아요');
      await sleep(15_000);
    }
  }
  return null;
}
