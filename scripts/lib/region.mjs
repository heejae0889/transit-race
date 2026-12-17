// 지역 설정 읽기: --region <id> (기본 seoul-gangnam) → regions/<id>.json
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export const DEFAULT_REGION = 'seoul-gangnam';

export function loadRegion(argv = process.argv) {
  const i = argv.indexOf('--region');
  const id = i >= 0 ? argv[i + 1] : DEFAULT_REGION;
  const file = join('regions', `${id}.json`);
  if (!id || !existsSync(file)) {
    const have = readdirSync('regions').filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, ''));
    console.error(`✗ 지역 설정 ${file} 이 없어요. 있는 지역: ${have.join(', ')}`);
    process.exit(1);
  }
  const region = JSON.parse(readFileSync(file, 'utf8'));
  if (region.id !== id) throw new Error(`${file}: id(${region.id})가 파일 이름과 달라요`);
  const { bbox, gamePadDeg, stationPadDeg } = region;
  if (!(bbox.minLat < bbox.maxLat && bbox.minLng < bbox.maxLng)) throw new Error(`${file}: bbox가 이상해요`);
  if (!(stationPadDeg > gamePadDeg)) throw new Error(`${file}: stationPadDeg는 gamePadDeg보다 커야 해요 (경계 노선이 끊김)`);

  const dir = join('data', 'regions', id);
  mkdirSync(dir, { recursive: true });
  return {
    region,
    paths: {
      dir,
      collected: join(dir, 'collected.json'),
      lines: join(dir, 'subway-lines.json'),
      report: join(dir, 'check-report.json'),
      game: join('src', 'game', 'data', 'regions', `${id}.json`),
    },
  };
}
