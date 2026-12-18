'use client';

// 첫 화면 역 이름판 가운데: 내 닉네임. 더블클릭하면 바꿀 수 있다
import { useState, useSyncExternalStore } from 'react';
import { loadName, NAME_MAX, saveName, subscribeName } from '@/multiplayer/name';

// 서버에서 그릴 때(닉네임을 아직 모를 때) 보이는 글자
const SERVER_NAME = '대중교통 레이스';

/** 글자 수가 많으면 글씨를 줄여 이름판 한 줄에 들어가게 */
function nameSize(text: string) {
  const len = Math.max(8, [...text].length);
  return `clamp(30px, ${(64 / len).toFixed(2)}vw, ${Math.round(736 / len)}px)`;
}

export default function NameSign({ className }: { className: string }) {
  const name = useSyncExternalStore(subscribeName, loadName, () => SERVER_NAME);
  const [draft, setDraft] = useState<string | null>(null); // 고치는 중이면 입력 중인 글자

  const start = () => setDraft(name);
  const finish = (save: boolean) => {
    if (save && draft !== null) saveName(draft);
    setDraft(null);
  };

  if (draft !== null)
    return (
      <input
        autoFocus
        aria-label="닉네임"
        value={draft}
        maxLength={NAME_MAX}
        onChange={(e) => setDraft(e.target.value)}
        onFocus={(e) => e.target.select()}
        onBlur={() => finish(true)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') finish(false);
          else if (e.key === 'Enter' && !e.nativeEvent.isComposing) finish(true);
        }}
        className={className}
        style={{
          fontSize: nameSize(draft || name),
          width: '100%',
          background: 'transparent',
          border: 'none',
          borderBottom: '3px dashed currentColor',
          color: 'inherit',
          textAlign: 'center',
          outline: 'none',
        }}
      />
    );

  return (
    <h1
      className={className}
      style={{ fontSize: nameSize(name), cursor: 'text', userSelect: 'none' }}
      title="더블클릭해서 닉네임 바꾸기"
      tabIndex={0}
      onDoubleClick={start}
      onKeyDown={(e) => e.key === 'Enter' && start()}
    >
      {name}
    </h1>
  );
}
