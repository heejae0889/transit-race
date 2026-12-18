// 철로(선로) 모양으로 일반열차 노선 만들기
//
// OpenStreetMap의 열차 운행 계통(route=train)에는 KTX 말고는 빠진 노선이 많다 (장항선, 충북선, 중앙선 …).
// 대신 선로(railway=rail)에는 거의 다 이름(name=장항선)이 붙어 있으니, 이름이 같은 선로를 하나의 그래프로 잇고
// 그 옆(150m 안)의 역을 선로를 따라 순서대로 늘어놓아 "모든 역에 서는 열차" 노선을 만든다.
//
//   tracks   : [{ name, ways: [[[lat, lng], ...], ...] }]   (선로 이름별 선로 조각들)
//   stations : [{ id, name, lat, lng, kind }]               (kind 'subway'인 역은 40m 안만: 지하 역이 지상 선로 옆에 붙지 않게)
//   결과      : [{ line, stops: [역 id...], km: [구간 거리...] }]   (갈래가 있으면 갈래마다 하나)
//
// 외부 모듈 없이 쓴다 (브라우저에서 실제 데이터로 시험할 수 있게).

const R = 6371000;
const rad = (d) => (d * Math.PI) / 180;
function dist(a, b) {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng) * Math.cos(rad((a.lat + b.lat) / 2));
  return R * Math.sqrt(dLat * dLat + dLng * dLng);
}

const CELL_LAT = 0.002;
const CELL_LNG = 0.0025;
const cellOf = (p) => `${Math.floor(p.lat / CELL_LAT)},${Math.floor(p.lng / CELL_LNG)}`;

class Heap {
  constructor() {
    this.a = [];
  }
  push(d, n) {
    const a = this.a;
    a.push([d, n]);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p][0] <= a[i][0]) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }
  pop() {
    const a = this.a;
    const top = a[0];
    const last = a.pop();
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && a[l][0] < a[m][0]) m = l;
        if (r < a.length && a[r][0] < a[m][0]) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top;
  }
  get size() {
    return this.a.length;
  }
}

/** 선로 조각들 → 그래프 (점, 이웃) */
function buildGraph(ways) {
  const pts = [];
  const idx = new Map();
  const adj = [];
  const node = (lat, lng) => {
    const k = `${lat.toFixed(6)},${lng.toFixed(6)}`;
    let i = idx.get(k);
    if (i === undefined) {
      i = pts.length;
      idx.set(k, i);
      pts.push({ lat, lng });
      adj.push([]);
    }
    return i;
  };
  const link = (i, j) => {
    if (i === j) return;
    const d = dist(pts[i], pts[j]);
    adj[i].push([j, d]);
    adj[j].push([i, d]);
  };
  const ends = [];
  for (const w of ways) {
    let prev = -1;
    for (const [lat, lng] of w) {
      const i = node(lat, lng);
      if (prev >= 0) link(prev, i);
      prev = i;
    }
    if (w.length) ends.push(node(w[0][0], w[0][1]), node(w[w.length - 1][0], w[w.length - 1][1]));
  }
  const grid = new Map();
  pts.forEach((p, i) => {
    const c = cellOf(p);
    if (!grid.has(c)) grid.set(c, []);
    grid.get(c).push(i);
  });
  const near = (p, maxM) => {
    const [a, b] = cellOf(p).split(',').map(Number);
    const r = Math.ceil(maxM / 220);
    const out = [];
    for (let x = a - r; x <= a + r; x++)
      for (let y = b - r; y <= b + r; y++)
        for (const i of grid.get(`${x},${y}`) ?? []) {
          const d = dist(p, pts[i]);
          if (d <= maxM) out.push([i, d]);
        }
    return out;
  };
  // 조각 끝이 다른 선로와 살짝 떨어져 있으면(지도 오류, 복선) 25m 안의 점과 잇는다
  for (const e of ends) for (const [j] of near(pts[e], 25)) if (j !== e && !adj[e].some(([k]) => k === j)) link(e, j);
  return { pts, adj, near };
}

/** 여러 시작점에서 최단 거리. origin: 그 점에 가장 가까운 시작점 */
function dijkstra(g, sources) {
  const n = g.pts.length;
  const d = new Float64Array(n).fill(Infinity);
  const prev = new Int32Array(n).fill(-1);
  const origin = new Int32Array(n).fill(-1);
  const h = new Heap();
  for (const s of sources) {
    d[s] = 0;
    origin[s] = s;
    h.push(0, s);
  }
  while (h.size) {
    const [du, u] = h.pop();
    if (du > d[u]) continue;
    for (const [v, w] of g.adj[u]) {
      const nd = du + w;
      if (nd < d[v]) {
        d[v] = nd;
        prev[v] = u;
        origin[v] = origin[u];
        h.push(nd, v);
      }
    }
  }
  return { d, prev, origin };
}

function trace(prev, from) {
  const path = [];
  for (let u = from; u >= 0; u = prev[u]) path.push(u);
  return path; // from → 시작점
}

// 실제 전국 데이터로 맞춘 값: 큰 역은 역 좌표가 선로에서 200m 넘게 떨어져 있기도 하다 (대전·천안·부산)
const ON_PATH_M = 400; // 이 거리 안의 역은 그 길 위의 역
const SNAP_M = { train: 300, subway: 80 };

export function railRoutesFromTracks(tracks, stations) {
  const out = [];
  for (const { name: line, ways } of tracks) {
    const g = buildGraph(ways);
    if (!g.pts.length) continue;
    // 역 → 가장 가까운 선로 점
    const snapped = [];
    for (const s of stations) {
      const max = s.kind === 'subway' ? SNAP_M.subway : SNAP_M.train;
      let best = null;
      for (const [i, d] of g.near(s, max)) if (!best || d < best[1]) best = [i, d];
      if (best) snapped.push({ st: s, node: best[0] });
    }
    // 같은 점에 붙은 역이 여럿이면 가까운 하나만
    let pending = snapped;
    while (pending.length >= 2) {
      // 이어진 덩어리 하나씩
      const first = dijkstra(g, [pending[0].node]);
      const comp = pending.filter((x) => Number.isFinite(first.d[x.node]));
      pending = pending.filter((x) => !Number.isFinite(first.d[x.node]));
      if (comp.length < 2) continue;
      out.push(...orderComponent(g, line, comp, first));
    }
  }
  return out;
}

function orderComponent(g, line, comp, fromFirst) {
  const routes = [];
  // 본선: 가장 먼 두 역 사이의 길
  const A = comp.reduce((a, b) => (fromFirst.d[b.node] > fromFirst.d[a.node] ? b : a));
  const dA = dijkstra(g, [A.node]);
  const B = comp.reduce((a, b) => (dA.d[b.node] > dA.d[a.node] ? b : a));
  const covered = new Set(trace(dA.prev, B.node));
  const placed = [];
  // 길(점 목록) 옆 ON_PATH_M 안의 역을, 길에서 가장 가까운 점의 순서대로 (복선이라 역이 다른 쪽 선로에 붙어 있어도 거리로 잰다)
  const addRoute = (pathNodes, members, distFrom) => {
    const grid = new Map();
    pathNodes.forEach((n, i) => {
      const c = cellOf(g.pts[n]);
      if (!grid.has(c)) grid.set(c, []);
      grid.get(c).push(i);
    });
    const r = Math.ceil(ON_PATH_M / 220);
    const on = [];
    for (const x of members) {
      const [a, b] = cellOf(x.st).split(',').map(Number);
      let best = null;
      for (let u = a - r; u <= a + r; u++)
        for (let v = b - r; v <= b + r; v++)
          for (const i of grid.get(`${u},${v}`) ?? []) {
            const d = dist(x.st, g.pts[pathNodes[i]]);
            if (d <= ON_PATH_M && (!best || d < best[1])) best = [i, d];
          }
      if (best) on.push({ x, pos: best[0] });
    }
    on.sort((p, q) => p.pos - q.pos || distFrom.d[p.x.node] - distFrom.d[q.x.node]);
    const uniq = [];
    for (const { x } of on) if (!uniq.some((u) => u.st.id === x.st.id)) uniq.push(x);
    return uniq;
  };
  const main = addRoute([...covered], comp, dA);
  pushRoute(routes, line, main, dA);
  placed.push(...main);
  const onMain = new Set(main.map((m) => m.st.id));
  let remaining = comp.filter((x) => !onMain.has(x.st.id));
  // 갈래: 아직 없는 역 중 본선(과 앞서 만든 갈래)에서 가장 먼 역 → 거기서 이미 있는 길까지
  for (let guard = 0; remaining.length && guard < 20; guard++) {
    const fromCovered = dijkstra(g, [...covered]);
    const C = remaining.reduce((a, b) => (fromCovered.d[b.node] > fromCovered.d[a.node] ? b : a));
    if (!Number.isFinite(fromCovered.d[C.node])) break;
    const branch = trace(fromCovered.prev, C.node).reverse(); // 갈라지는 곳 → C
    const J = branch[0];
    const dJ = dijkstra(g, [J]);
    const members = addRoute(branch, remaining, dJ);
    // 갈라지는 곳에서 가장 가까운 기존 역을 앞에 붙여서 갈아탈 수 있게
    const hub = placed.reduce((a, b) => (dJ.d[b.node] < dJ.d[a.node] ? b : a), placed[0]);
    const seq = hub && dJ.d[hub.node] < 5000 && !members.some((m) => m.st.id === hub.st.id) ? [hub, ...members] : members;
    pushRoute(routes, line, seq, dJ);
    placed.push(...members);
    for (const n of branch) covered.add(n);
    const before = remaining.length;
    const got = new Set(members.map((m) => m.st.id));
    remaining = remaining.filter((x) => !got.has(x.st.id) && x !== C);
    if (remaining.length === before) break;
  }
  return routes;
}

function pushRoute(routes, line, seq, dFrom) {
  if (seq.length < 2) return;
  const km = [];
  for (let i = 1; i < seq.length; i++) {
    const along = Math.abs(dFrom.d[seq[i].node] - dFrom.d[seq[i - 1].node]);
    const straight = dist(seq[i - 1].st, seq[i].st);
    // 선로를 따라 잰 거리 (이상하면 직선 × 1.2)
    const m = Number.isFinite(along) && along >= straight * 0.9 && along <= straight * 3 ? along : straight * 1.2;
    km.push(Math.round(m / 100) / 10);
  }
  routes.push({ line, stops: seq.map((x) => x.st.id), km });
}
