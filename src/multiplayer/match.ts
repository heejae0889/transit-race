// 랜덤 매칭: 대기열(방 하나를 대기실로 쓴다)에 들어온 사람들을 몇 명씩 묶어 같은 방으로 보낸다.
//
//  - 대기열에서 가장 먼저 들어온 사람(맨 앞)이 묶는 역할을 한다. 맨 앞이 나가면 다음 사람이 이어받는다.
//  - 2명이 모이면 잠깐(MATCH_WAIT_MS) 더 기다려 사람을 더 모으고, 최대 MATCH_MAX명이면 바로 묶는다.
//  - 묶은 결과는 맨 앞 사람의 상태(meta.match)에 적는다. 각자 자기 ID가 있으면 그 방으로 간다.
import type { MatchPlan, RoomPlayer } from './room';

/** 대기열로 쓰는 방 이름 (방 코드로는 만들어지지 않는 모양) */
export const MATCH_QUEUE = 'MATCH-QUEUE';
export const MATCH_MAX = 4;
export const MATCH_WAIT_MS = 5000;
/** 매칭이 정해지고 첫 판이 출발하기까지 (방으로 옮겨 가 로드뷰를 불러올 시간) */
export const MATCH_START_DELAY_MS = 6000;

/** 이미 누군가의 매칭에 들어간 사람을 뺀, 들어온 순서대로의 대기 명단 */
export function waitingPlayers(players: RoomPlayer[]): RoomPlayer[] {
  const taken = new Set(players.flatMap((p) => p.match?.ids ?? []));
  return players
    .filter((p) => !taken.has(p.id))
    .sort((a, b) => a.joinedAt - b.joinedAt || a.id.localeCompare(b.id));
}

/** 누가 나를 넣은 매칭이 있으면 그것 (출발 시각이 지난 옛 매칭은 무시) */
export function myMatch(players: RoomPlayer[], myId: string, now: number): MatchPlan | null {
  for (const p of players) if (p.match?.ids.includes(myId) && p.match.startAt > now) return p.match;
  return null;
}

/** 매칭 결과는 상태(presence)와 함께 바로 알림(broadcast)으로도 보낸다. 그 알림의 글 */
export const MATCH_MSG_PREFIX = 'MATCH ';
export function parseMatchMsg(text: string): MatchPlan | null {
  if (!text.startsWith(MATCH_MSG_PREFIX)) return null;
  try {
    const m = JSON.parse(text.slice(MATCH_MSG_PREFIX.length)) as MatchPlan;
    return typeof m.code === 'string' && Array.isArray(m.ids) && Number.isInteger(m.seed) && Number.isInteger(m.startAt) ? m : null;
  } catch {
    return null;
  }
}

/**
 * 내가 대기열 맨 앞일 때, 지금 묶을 사람들 (아직 아니면 null)
 * pairSince = 2명 이상이 된 시각 (그때부터 MATCH_WAIT_MS 기다린다)
 */
export function pickMatch(players: RoomPlayer[], myId: string, now: number, pairSince: number | null): string[] | null {
  const waiting = waitingPlayers(players);
  if (waiting.length < 2 || waiting[0].id !== myId) return null;
  if (waiting.length < MATCH_MAX && (pairSince === null || now - pairSince < MATCH_WAIT_MS)) return null;
  return waiting.slice(0, MATCH_MAX).map((p) => p.id);
}
