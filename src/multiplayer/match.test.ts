import { describe, expect, it } from 'vitest';
import { MATCH_MAX, MATCH_MSG_PREFIX, MATCH_WAIT_MS, myMatch, parseMatchMsg, pickMatch, waitingPlayers } from './match';
import type { RoomPlayer } from './room';

const p = (id: string, joinedAt: number, match: RoomPlayer['match'] = null): RoomPlayer => ({
  id,
  name: id,
  joinedAt,
  round: null,
  result: null,
  match,
});

describe('랜덤 매칭', () => {
  it('맨 앞 사람만 묶고, 2명이면 잠깐 기다렸다가 묶는다', () => {
    const q = [p('b', 2), p('a', 1)];
    expect(pickMatch(q, 'b', 10, 0)).toBeNull(); // 맨 앞이 아님
    expect(pickMatch(q, 'a', 10, null)).toBeNull(); // 방금 2명이 됨
    expect(pickMatch(q, 'a', MATCH_WAIT_MS - 1, 0)).toBeNull();
    expect(pickMatch(q, 'a', MATCH_WAIT_MS, 0)).toEqual(['a', 'b']);
    expect(pickMatch([p('a', 1)], 'a', 99999, 0)).toBeNull(); // 혼자면 안 묶음
  });

  it('최대 인원이면 바로 묶고, 남는 사람은 다음 묶음으로', () => {
    const q = Array.from({ length: MATCH_MAX + 1 }, (_, i) => p(`p${i}`, i));
    expect(pickMatch(q, 'p0', 0, null)).toEqual(q.slice(0, MATCH_MAX).map((x) => x.id));
  });

  it('이미 매칭된 사람은 대기 명단에서 빠지고, 자기 매칭을 찾는다', () => {
    const plan = { code: 'ABCDE', ids: ['a', 'b'], seed: 1, startAt: 100 };
    const q = [p('a', 1, plan), p('b', 2), p('c', 3)];
    expect(waitingPlayers(q).map((x) => x.id)).toEqual(['c']);
    expect(myMatch(q, 'b', 50)?.code).toBe('ABCDE');
    expect(myMatch(q, 'c', 50)).toBeNull();
    expect(myMatch(q, 'b', 101)).toBeNull(); // 출발 시각이 지난 옛 매칭
    expect(parseMatchMsg(MATCH_MSG_PREFIX + JSON.stringify(plan))).toEqual(plan);
    expect(parseMatchMsg('안녕')).toBeNull();
  });
});
