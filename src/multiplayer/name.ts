// 내 닉네임: 브라우저에 저장해 두고 첫 화면(역 이름판)과 방에서 같이 쓴다
export const NAME_KEY = 'transit-race:name';
export const NAME_MAX = 16;
const CHANGE_EVENT = 'transit-race:name-change';

export const defaultName = () => `대중교통 레이스 ${Math.floor(1000 + Math.random() * 9000)}`;
// 예전 기본 닉네임 ("플레이어 1234")은 새 기본 닉네임으로 바꾼다
const OLD_DEFAULT = /^플레이어 \d{4}$/;

// 저장소를 못 쓰는 브라우저에서도 같은 값을 돌려주도록 기억해 둔다
let memo: string | null = null;

/** 저장된 닉네임. 없으면 기본 닉네임을 만들어 저장한다 (부를 때마다 같은 값) */
export function loadName(): string {
  try {
    const saved = localStorage.getItem(NAME_KEY);
    if (saved && !OLD_DEFAULT.test(saved)) return saved;
    const d = memo ?? defaultName();
    localStorage.setItem(NAME_KEY, d);
    return d;
  } catch {
    memo ??= defaultName();
    return memo;
  }
}

/** 닉네임 저장. 다듬은 값을 돌려준다 (빈 값이면 저장하지 않고 null) */
export function saveName(name: string): string | null {
  const n = name.trim().slice(0, NAME_MAX);
  if (!n) return null;
  memo = n;
  try {
    localStorage.setItem(NAME_KEY, n);
  } catch {
    /* 저장소를 못 쓰는 브라우저: memo만 쓴다 */
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
  return n;
}

/** 닉네임이 바뀌면 알려 준다 (다른 탭에서 바꿔도) */
export function subscribeName(onChange: () => void): () => void {
  window.addEventListener('storage', onChange);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener('storage', onChange);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}
