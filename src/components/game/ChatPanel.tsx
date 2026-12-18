'use client';

import { memo, useEffect, useRef, useState } from 'react';
import { CHAT_MAX_LEN } from '@/multiplayer/room';

export type ChatLine = {
  id: string;
  at: number;
  text: string;
  name?: string;
  mine?: boolean;
  /** "○○님이 항복했어요" 같은 방 알림 */
  system?: boolean;
  /** 나에게만 보이는 안내 (명령어 결과 등) */
  hint?: boolean;
};

type Props = {
  lines: ChatLine[];
  onSubmit: (text: string) => void;
};

const isTyping = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);

/** 오른쪽 아래 채팅창 (카카오 로드뷰의 확대·나침반 버튼 자리). Enter로 입력 시작, Esc로 빠져나오기, '/'로 명령어 바로 입력 */
export default memo(function ChatPanel({ lines, onSubmit }: Props) {
  const [text, setText] = useState('');
  const [focused, setFocused] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // 새 줄이 오면 맨 아래로
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines.length]);

  // 게임 중 아무 데서나 Enter → 채팅 입력, '/' → 명령어 입력
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'Enter') {
        e.preventDefault();
        inputRef.current?.focus();
      } else if (e.key === '/') {
        e.preventDefault();
        setText('/');
        inputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const send = () => {
    const t = text.trim();
    if (!t) {
      inputRef.current?.blur(); // 빈 채로 Enter → 게임으로 돌아가기
      return;
    }
    onSubmit(t);
    setText('');
  };

  return (
    <div className="absolute bottom-4 right-4 z-20 flex w-80 flex-col gap-1.5">
      {lines.length > 0 && (
        <div
          ref={listRef}
          className={`max-h-52 overflow-y-auto rounded-xl px-3 py-2 text-sm leading-snug backdrop-blur transition-colors ${
            focused ? 'bg-black/65' : 'bg-black/40'
          }`}
        >
          {lines.map((l) => (
            <p key={l.id} className="break-words py-0.5">
              {l.system ? (
                <span className="text-yellow-300">{l.text}</span>
              ) : l.hint ? (
                <span className="text-white/55">{l.text}</span>
              ) : (
                <>
                  <span className={`font-semibold ${l.mine ? 'text-sky-300' : 'text-rose-300'}`}>{l.name}</span>
                  <span className="text-white/90"> {l.text}</span>
                </>
              )}
            </p>
          ))}
        </div>
      )}
      <input
        ref={inputRef}
        value={text}
        maxLength={CHAT_MAX_LEN}
        aria-label="채팅"
        placeholder={focused ? '' : 'Enter로 채팅'}
        onChange={(e) => setText(e.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onKeyDown={(e) => {
          if (e.key === 'Tab') {
            e.currentTarget.blur(); // Tab은 그대로 큰 지도를 연다
            return;
          }
          e.stopPropagation(); // 입력하는 글자가 게임 조작으로 가지 않게
          if (e.key === 'Escape') e.currentTarget.blur();
          else if (e.key === 'Enter') {
            // 한글 입력 중(조합 중)의 Enter는 글자를 확정하는 것이라 보내지 않는다
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            e.preventDefault();
            send();
          }
        }}
        className={`w-full shrink-0 rounded-full px-4 py-2 text-sm text-white outline-none backdrop-blur placeholder:text-white/35 ${
          focused ? 'bg-black/75 ring-1 ring-white/40' : 'bg-black/45'
        }`}
      />
    </div>
  );
});
