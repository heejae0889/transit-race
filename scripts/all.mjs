#!/usr/bin/env node
// 수집 → 검사 → 변환을 차례로: npm run data:all -- --region seoul
//   여러 지역:  --region busan,daegu
//   전국:       --region nationwide   (regions/*.json 중 "nationwide": true 인 것, order 순서)
//   올리기까지: --upload               (변환이 끝난 지역을 바로 Supabase에 올린다)
//
// 한 지역이 실패해도(서버 혼잡 등) 다음 지역으로 넘어가고, 끝에 결과를 모아 보여 준다.
// 버스 API의 하루 호출 한도를 다 쓰면 거기서 멈춘다. 다음 날 같은 명령을 다시 실행하면
// 받아 둔 응답은 건너뛰고 이어서 받는다.
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';

const argv = process.argv.slice(2);
const i = argv.indexOf('--region');
const want = i >= 0 ? argv[i + 1] : 'seoul-gangnam';
const upload = argv.includes('--upload');
const rest = argv.filter((a, k) => a !== '--upload' && k !== i && k !== i + 1);

const all = readdirSync('regions')
  .filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(readFileSync(`regions/${f}`, 'utf8')));
const ids =
  want === 'nationwide'
    ? all
        .filter((r) => r.nationwide)
        .sort((a, b) => (a.order ?? 99) - (b.order ?? 99))
        .map((r) => r.id)
    : want.split(',').map((s) => s.trim()).filter(Boolean);

const run = (step, id) => spawnSync(process.execPath, [`scripts/${step}`, '--region', id, ...rest], { stdio: 'inherit' }).status ?? 1;

const results = [];
let quota = false;
for (const id of ids) {
  if (ids.length > 1) console.log(`\n━━━━━━━━ ${id} (${results.length + 1}/${ids.length}) ━━━━━━━━`);
  const steps = ['collect.mjs', 'check-data.mjs', 'build-game-data.mjs', ...(upload ? ['upload-db.mjs'] : [])];
  let failed = null;
  for (const step of steps) {
    const status = run(step, id);
    if (status === 3) quota = true;
    if (status !== 0) {
      failed = step;
      break;
    }
  }
  results.push({ id, failed });
  if (quota) break;
}

if (ids.length > 1 || quota) {
  console.log('\n━━━━━━━━ 결과 ━━━━━━━━');
  for (const r of results) console.log(`  ${r.failed ? '✗' : '✓'} ${r.id}${r.failed ? ` (${r.failed} 에서 멈춤)` : ''}`);
  const left = ids.slice(results.length);
  if (left.length) console.log(`  · 아직: ${left.join(', ')}`);
  if (quota) console.log('\n오늘 버스 API 호출 한도를 다 썼어요. 내일 같은 명령을 다시 실행하면 이어서 받아요.');
}
process.exit(results.some((r) => r.failed) ? 1 : 0);
