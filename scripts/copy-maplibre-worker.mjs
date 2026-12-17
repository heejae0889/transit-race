// MapLibre v6는 자기 스크립트 옆의 worker 파일을 찾는데, Next가 번들링하면 그 파일이 없어진다.
// 그래서 worker 파일을 public/에 복사해 두고 MiniMap에서 setWorkerUrl로 알려 준다.
import { copyFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const dist = dirname(require.resolve('maplibre-gl/dist/maplibre-gl.css'));
mkdirSync('public', { recursive: true });
copyFileSync(join(dist, 'maplibre-gl-worker.mjs'), join('public', 'maplibre-gl-worker.mjs'));
console.log('maplibre worker → public/maplibre-gl-worker.mjs');
