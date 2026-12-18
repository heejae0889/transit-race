// 멀티플레이 방: 누가 방에 있고, 지금 몇 번째 판이며, 각자 결과가 어떤지를 공유한다.
//
// 저장소(DB) 없이 Supabase Realtime의 presence만 쓴다.
//   - 각 사람은 자기 상태(meta)를 방에 "track"하고, 모두가 모두의 meta를 본다.
//   - 방장 = 방에 가장 먼저 들어온 사람. 방장이 나가면 그다음 사람이 자동으로 방장이 된다.
//   - 판 정보(문제 시드, 출발 시각)는 방장이 자기 meta에 적는다. 모두 자기 meta에도 따라 적어서,
//     방장이 바뀌어도 판 정보가 남는다.
// Supabase 설정(NEXT_PUBLIC_SUPABASE_URL/ANON_KEY)이 없으면 같은 브라우저의 탭끼리만 통하는
// BroadcastChannel로 대신한다 (개발·테스트용).

import { createClient, type RealtimeChannel, type SupabaseClient } from '@supabase/supabase-js';

export type PlayerResult = {
  arrived: boolean;
  recordSec: number; // 실제 시간 + 대중교통 벌점
  remainingM: number; // 끝났을 때 도착지까지 남은 거리
  money: number; // 남은 돈
  realSec: number; // 실제로 흐른 시간
  penaltySec: number; // 대중교통 벌점
  rides: number; // 대중교통 탄 횟수
  routes: string[]; // 탄 노선 이름 (순서대로)
  walkedM: number; // 걸은 거리
  fareSpent: number; // 쓴 돈
  gaveUp: boolean;
  wonByForfeit: boolean; // 상대가 모두 나가거나 포기해서 이김
};

export type RoomRound = { no: number; seed: number; startAt: number };

export type PlayerMeta = {
  name: string;
  joinedAt: number;
  round: RoomRound | null; // 이 사람이 알고 있는 가장 최근 판
  result: (PlayerResult & { roundNo: number }) | null;
  /** 랜덤 매칭 대기열에서만: 대기열 맨 앞 사람이 정한 매칭 (이 방 코드로 이 사람들이 간다) */
  match?: MatchPlan | null;
};

/** 매칭 결과: 방 코드, 같이 갈 사람들, 첫 판 문제와 출발 시각 (방에 들어가자마자 바로 시작하도록 미리 정한다) */
export type MatchPlan = { code: string; ids: string[]; seed: number; startAt: number };

export type RoomPlayer = PlayerMeta & { id: string };

export type RoomSnapshot = {
  players: RoomPlayer[]; // 들어온 순서
  hostId: string | null;
  round: RoomRound | null; // 방의 가장 최근 판
};

/** 실시간 위치 (자주 바뀌어서 방 상태가 아니라 가벼운 broadcast로 흘려보낸다) */
export type PositionMsg = { id: string; roundNo: number; lat: number; lng: number; at: number };

/** 채팅 한 줄. system = "○○님이 항복했어요" 같은 알림 */
export type ChatMsg = { id: string; from: string; name: string; text: string; at: number; system?: boolean };
export const CHAT_MAX_LEN = 100;

export type RoomHandlers = {
  onChange: (players: RoomPlayer[]) => void;
  onPosition: (p: PositionMsg) => void;
  onChat: (m: ChatMsg) => void;
};

export interface RoomTransport {
  connect(meta: PlayerMeta, handlers: RoomHandlers): Promise<void>;
  update(meta: PlayerMeta): Promise<void>;
  sendPosition(p: PositionMsg): void;
  sendChat(m: ChatMsg): void;
  leave(): Promise<void>;
  readonly kind: 'supabase' | 'local';
}

// ---------- 방 코드·내 ID ----------
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 헷갈리는 0/O, 1/I 제외
export function newRoomCode(len = 5): string {
  let s = '';
  for (let i = 0; i < len; i++) s += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  return s;
}
export const isRoomCode = (s: string | null): s is string => !!s && /^[A-Z2-9]{4,8}$/.test(s);

/** 탭마다 다른 ID (같은 컴퓨터에서 탭 두 개로 시험할 수 있게) */
export function myPlayerId(): string {
  try {
    const saved = sessionStorage.getItem('transit-race:player-id');
    if (saved) return saved;
    const id = Math.random().toString(36).slice(2, 10);
    sessionStorage.setItem('transit-race:player-id', id);
    return id;
  } catch {
    return Math.random().toString(36).slice(2, 10);
  }
}

// ---------- 상태 계산 (순수 함수) ----------
export function snapshot(players: RoomPlayer[]): RoomSnapshot {
  const sorted = [...players].sort((a, b) => a.joinedAt - b.joinedAt || a.id.localeCompare(b.id));
  let round: RoomRound | null = null;
  for (const p of sorted) if (p.round && (!round || p.round.no > round.no)) round = p.round;
  return { players: sorted, hostId: sorted[0]?.id ?? null, round };
}

// ---------- Supabase Realtime ----------
class SupabaseTransport implements RoomTransport {
  readonly kind = 'supabase' as const;
  private channel: RealtimeChannel | null = null;
  private client: SupabaseClient | null = null;
  constructor(
    private code: string,
    private myId: string,
    private url: string,
    private key: string,
  ) {}

  async connect(meta: PlayerMeta, { onChange, onPosition, onChat }: RoomHandlers) {
    // 연결마다 따로 만든다: 같은 채널 이름을 다른 연결과 나눠 쓰지 않게 (개발 모드는 연결·해제를 두 번 한다).
    // 로그인을 쓰지 않으니 세션은 저장하지 않고, 저장소 이름도 연결마다 달리해 '같은 저장소 키' 경고를 없앤다
    const client = createClient(this.url, this.key, {
      auth: { persistSession: false, autoRefreshToken: false, storageKey: `transit-race-${this.myId}-${Date.now()}` },
    });
    this.client = client;
    const ch = client.channel(`transit-race:room:${this.code}`, {
      config: { presence: { key: this.myId }, broadcast: { self: false } },
    });
    this.channel = ch;
    ch.on('broadcast', { event: 'pos' }, ({ payload }) => onPosition(payload as PositionMsg));
    ch.on('broadcast', { event: 'chat' }, ({ payload }) => onChat(payload as ChatMsg));
    ch.on('presence', { event: 'sync' }, () => {
      const state = ch.presenceState<PlayerMeta>();
      // 같은 사람이 상태를 바꾸면 잠깐 옛 상태와 새 상태가 같이 있을 수 있다: 가장 나중 것을 쓴다
      onChange(Object.entries(state).map(([id, metas]) => ({ ...(metas[metas.length - 1] as unknown as PlayerMeta), id })));
    });
    await new Promise<void>((resolve, reject) => {
      ch.subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          await ch.track(meta);
          resolve();
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          reject(new Error('방에 연결하지 못했어요. 잠시 뒤 다시 들어와 주세요.'));
        }
      });
    });
  }
  async update(meta: PlayerMeta) {
    await this.channel?.track(meta);
  }
  sendPosition(p: PositionMsg) {
    void this.channel?.send({ type: 'broadcast', event: 'pos', payload: p });
  }
  sendChat(m: ChatMsg) {
    void this.channel?.send({ type: 'broadcast', event: 'chat', payload: m });
  }
  async leave() {
    if (!this.channel) return;
    const ch = this.channel;
    const client = this.client;
    this.channel = null;
    this.client = null;
    await ch.untrack();
    await client?.removeChannel(ch);
    client?.realtime.disconnect();
  }
}

// ---------- 같은 브라우저의 탭끼리 (개발·테스트용) ----------
type LocalMsg =
  | { type: 'meta'; id: string; meta: PlayerMeta }
  | { type: 'bye'; id: string }
  | { type: 'hello'; id: string }
  | { type: 'pos'; pos: PositionMsg }
  | { type: 'chat'; msg: ChatMsg };

class LocalTransport implements RoomTransport {
  readonly kind = 'local' as const;
  private bc: BroadcastChannel | null = null;
  private peers = new Map<string, { meta: PlayerMeta; seen: number }>();
  private me: PlayerMeta | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private onChange: ((players: RoomPlayer[]) => void) | null = null;
  private onPosition: ((p: PositionMsg) => void) | null = null;
  private onChat: ((m: ChatMsg) => void) | null = null;
  constructor(
    private code: string,
    private myId: string,
  ) {}

  private emit() {
    const now = Date.now();
    for (const [id, p] of this.peers) if (id !== this.myId && now - p.seen > 6000) this.peers.delete(id);
    this.onChange?.([...this.peers].map(([id, p]) => ({ ...p.meta, id })));
  }
  private send(msg: LocalMsg) {
    this.bc?.postMessage(msg);
  }

  async connect(meta: PlayerMeta, { onChange, onPosition, onChat }: RoomHandlers) {
    this.onChange = onChange;
    this.onPosition = onPosition;
    this.onChat = onChat;
    this.me = meta;
    this.peers.set(this.myId, { meta, seen: Date.now() });
    this.bc = new BroadcastChannel(`transit-race:room:${this.code}`);
    this.bc.onmessage = (e: MessageEvent<LocalMsg>) => {
      const m = e.data;
      if (m.type === 'pos') return this.onPosition?.(m.pos);
      if (m.type === 'chat') return this.onChat?.(m.msg);
      if (m.type === 'bye') this.peers.delete(m.id);
      else if (m.type === 'hello') {
        if (this.me) this.send({ type: 'meta', id: this.myId, meta: this.me });
      }
      else this.peers.set(m.id, { meta: m.meta, seen: Date.now() });
      this.emit();
    };
    this.send({ type: 'hello', id: this.myId });
    this.send({ type: 'meta', id: this.myId, meta });
    this.timer = setInterval(() => {
      if (this.me) this.send({ type: 'meta', id: this.myId, meta: this.me });
      this.peers.set(this.myId, { meta: this.me!, seen: Date.now() });
      this.emit();
    }, 2000);
    this.emit();
  }
  async update(meta: PlayerMeta) {
    this.me = meta;
    this.peers.set(this.myId, { meta, seen: Date.now() });
    this.send({ type: 'meta', id: this.myId, meta });
    this.emit();
  }
  sendPosition(p: PositionMsg) {
    this.send({ type: 'pos', pos: p });
  }
  sendChat(m: ChatMsg) {
    this.send({ type: 'chat', msg: m });
  }
  async leave() {
    this.send({ type: 'bye', id: this.myId });
    if (this.timer) clearInterval(this.timer);
    this.bc?.close();
    this.bc = null;
  }
}

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
const SUPABASE_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '';

/** supabase: 인터넷으로 친구와 / local: 같은 브라우저의 탭끼리만 (Supabase 설정이 없을 때) */
export const transportKind = (): RoomTransport['kind'] => (SUPABASE_URL && SUPABASE_KEY ? 'supabase' : 'local');

export function makeTransport(code: string, myId: string): RoomTransport {
  return transportKind() === 'supabase'
    ? new SupabaseTransport(code, myId, SUPABASE_URL, SUPABASE_KEY)
    : new LocalTransport(code, myId);
}
