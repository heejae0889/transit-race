// .env.local 읽기 (키 값은 절대 출력하지 않는다)
import { existsSync, readFileSync } from 'node:fs';

export function loadEnv() {
  const env = {};
  for (const file of ['.env.local', '.env']) {
    if (!existsSync(file)) continue;
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m && !(m[1] in env)) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  }
  warnFilledExample();
  return { ...env, ...process.env };
}

/** .env.example 은 GitHub에 올라가는 파일이라 값이 들어 있으면 안 된다 */
function warnFilledExample() {
  if (!existsSync('.env.example')) return;
  const filled = readFileSync('.env.example', 'utf8')
    .split('\n')
    .filter((l) => /^\s*[A-Z0-9_]+\s*=\s*\S/.test(l))
    .map((l) => l.split('=')[0].trim());
  if (filled.length) {
    console.warn(`⚠ .env.example 에 값이 들어 있어요 (${filled.join(', ')}). 이 파일은 GitHub에 올라가요!`);
    console.warn('  키는 .env.local 에만 넣고, .env.example 은  git checkout .env.example  으로 되돌려 주세요.\n');
  }
}
