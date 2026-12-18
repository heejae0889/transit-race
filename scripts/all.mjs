#!/usr/bin/env node
// 수집 → 검사 → 변환을 차례로: npm run data:all -- --region seoul
// (package.json 에서 && 로 이으면 npm이 뒤에 붙인 --region 을 마지막 명령에만 넘겨서, 같은 인자를 세 단계 모두에 넘긴다)
import { spawnSync } from 'node:child_process';

const args = process.argv.slice(2);
for (const step of ['collect.mjs', 'check-data.mjs', 'build-game-data.mjs']) {
  const r = spawnSync(process.execPath, [`scripts/${step}`, ...args], { stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
}
