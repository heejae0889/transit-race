import { describe, expect, it } from 'vitest';
import { isRoomCode, newRoomCode, snapshot, type RoomPlayer } from './room';

const p = (id: string, joinedAt: number, round: RoomPlayer['round'] = null): RoomPlayer => ({ id, name: id, joinedAt, round, result: null });

describe('방', () => {
  it('방장은 가장 먼저 들어온 사람, 나가면 다음 사람', () => {
    expect(snapshot([p('b', 20), p('a', 10), p('c', 30)]).hostId).toBe('a');
    expect(snapshot([p('b', 20), p('c', 30)]).hostId).toBe('b');
    expect(snapshot([]).hostId).toBeNull();
  });
  it('방의 판은 누군가 알고 있는 가장 최근 판 (방장이 나가도 남는다)', () => {
    const r1 = { no: 1, seed: 11, startAt: 100 };
    const r2 = { no: 2, seed: 22, startAt: 200 };
    expect(snapshot([p('a', 10, r1), p('b', 20, r2)]).round).toEqual(r2);
    expect(snapshot([p('b', 20, r1)]).round).toEqual(r1);
    expect(snapshot([p('a', 10)]).round).toBeNull();
  });
  it('방 코드는 헷갈리는 글자 없이 5자', () => {
    for (let i = 0; i < 50; i++) {
      const c = newRoomCode();
      expect(isRoomCode(c)).toBe(true);
      expect(c).not.toMatch(/[01OI]/);
    }
    expect(isRoomCode('new')).toBe(false);
  });
});
