// 내 닉네임: 브라우저에 저장해 두고 첫 화면(역 이름판)과 방에서 같이 쓴다
//  - 직접 정한 닉네임이 있으면 그것
//  - 없으면 게임에서는 "대중교통 레이스 1234" 같은 기본 닉네임 (숫자는 이 브라우저에서 계속 같다)
//    첫 화면 역 이름판에는 그냥 "대중교통 레이스"라고만 보인다
export const NAME_KEY = 'transit-race:name';
const DEFAULT_KEY = 'transit-race:default-name';
export const NAME_MAX = 16;
export const BRAND_NAME = '대중교통 레이스';
const CHANGE_EVENT = 'transit-race:name-change';

const makeDefault = () => `${BRAND_NAME} ${Math.floor(1000 + Math.random() * 9000)}`;
// 직접 정한 닉네임이 아닌 것: 기본 닉네임 모양, 예전 기본 닉네임("플레이어 1234"), 이름판 글자 그대로
const NOT_CUSTOM = /^(대중교통 레이스|플레이어)( \d{4})?$/;

// 저장소를 못 쓰는 브라우저에서도 같은 값을 돌려주도록 기억해 둔다
let memoCustom: string | null = null;
let memoDefault: string | null = null;

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** 직접 정한 닉네임 (없으면 null) */
export function customName(): string | null {
  const saved = read(NAME_KEY) ?? memoCustom;
  return saved && !NOT_CUSTOM.test(saved) ? saved : null;
}

/** 이 브라우저의 기본 닉네임 ("대중교통 레이스 1234") */
function defaultName(): string {
  const saved = read(DEFAULT_KEY) ?? memoDefault;
  if (saved) return saved;
  memoDefault = makeDefault();
  try {
    localStorage.setItem(DEFAULT_KEY, memoDefault);
  } catch {
    /* 저장소를 못 쓰는 브라우저 */
  }
  return memoDefault;
}

/** 게임에서 쓰는 닉네임 */
export function loadName(): string {
  return customName() ?? defaultName();
}

/** 닉네임 저장. 비우거나 기본 닉네임 모양이면 직접 정한 닉네임을 지운다. 게임에서 쓸 닉네임을 돌려준다 */
export function saveName(name: string): string {
  const n = name.trim().slice(0, NAME_MAX);
  const custom = n && !NOT_CUSTOM.test(n) ? n : null;
  memoCustom = custom;
  try {
    if (custom) localStorage.setItem(NAME_KEY, custom);
    else localStorage.removeItem(NAME_KEY);
  } catch {
    /* 저장소를 못 쓰는 브라우저: memo만 쓴다 */
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
  return loadName();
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
