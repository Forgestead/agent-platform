import { type ChangeEvent, type KeyboardEvent, useLayoutEffect, useRef, useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { KEYS, writeText } from '../../lib/storage.ts';
import { useAttachments } from '../../ui/attachments.tsx';
import { toast } from '../../ui/toast.tsx';
import type { Conversation } from './use-conversation.ts';
import type { InputText } from './use-input-text.ts';
import type { WorkspaceLayout } from './use-layout.ts';
import type { FinderOpen } from './use-shortcuts.ts';
import { emptyConv, hashOf } from './view.ts';
import { appendQuote, insertPath, isMention } from './view-input.ts';

/** 입력칸에 하는 일: 높이 맞추기, 인용과 경로 넣기, 보내기. */
export function useComposer(input: InputText, conversation: Conversation, layout: WorkspaceLayout, setFinder: (f: FinderOpen) => void) {
  const { text, setText, textRef, inputRef, afterText, issueRef, model } = input;
  const { cur, live, selRef, convRef, putConv, setOwnHash, loadThread, loadThreads, loadOverview } = conversation;
  const { showChat, scrollBottom } = layout;
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);
  const atts = useAttachments(api.workspace.attach);

  useLayoutEffect(() => {
    const el = inputRef.current;
    if (el === null) {
      return;
    }
    el.style.height = 'auto';
    el.style.height = `${Math.min(240, Math.max(56, el.scrollHeight + 2))}px`;
    const fn = afterText.current;
    afterText.current = null;
    fn?.(el);
  }, [text, cur?.id, inputRef, afterText]);

  const addQuote = (q: string, inline: boolean) => {
    const v = appendQuote(textRef.current, q, inline);
    setText(v);
    showChat();
    afterText.current = (el) => {
      el.focus();
      el.setSelectionRange(v.length, v.length);
      el.scrollTop = el.scrollHeight;
    };
  };
  /** 입력칸 끝에 글을 덧붙인다(적던 글은 남긴다). */
  const addText = (added: string) => {
    const before = textRef.current.trimEnd();
    setText(before === '' ? added : `${before}\n\n${added}`);
    showChat();
    afterText.current = (el) => {
      el.focus();
      el.setSelectionRange(0, 0);
      el.scrollTop = 0;
    };
  };
  const putPath = (path: string, mention: number | null) => {
    const el = inputRef.current;
    const r = insertPath(
      textRef.current,
      el?.selectionStart ?? textRef.current.length,
      el?.selectionEnd ?? textRef.current.length,
      path,
      mention,
    );
    setText(r.value);
    showChat();
    afterText.current = (x) => {
      x.focus();
      x.setSelectionRange(r.caret, r.caret);
    };
  };

  const onInput = (e: ChangeEvent<HTMLTextAreaElement>) => {
    setText(e.target.value);
    if (e.target.value.trim() === '') {
      issueRef.current = null; // 넘겨받은 글을 지웠으면 다른 요청이다
    }
    // 입력칸에서 낱말 첫 글자로 @ 를 치면 파일 찾기가 열린다(Esc 로 닫으면 @ 는 그대로 남는다)
    const ne = e.nativeEvent as InputEvent;
    if (ne.data === '@' && !ne.isComposing && selRef.current !== null) {
      const pos = e.target.selectionStart - 1;
      if (isMention(e.target.value, pos)) {
        setFinder({ mention: pos });
      }
    }
  };

  const send = async () => {
    const w = cur;
    const q = text.trim();
    if (w === null || q === '' || sendingRef.current) {
      return;
    }
    if (live) {
      toast('앞선 요청을 처리하는 중입니다. 끝난 뒤(또는 중단한 뒤) 보내세요.', 'warn');
      return;
    }
    if (atts.pending) {
      toast('이미지를 업로드하는 중입니다. 잠시 뒤 다시 보내세요.', 'warn');
      return;
    }
    sendingRef.current = true;
    setSending(true);
    try {
      const r = await api.workspace.ask(w.id, q, convRef.current.thread, model, atts.names, issueRef.current);
      if (!r.ok) {
        toast(r.result || '요청을 보내지 못했습니다.', 'err');
        return;
      }
      issueRef.current = null;
      atts.clear(); // 이름은 한 번만 쓸 수 있다
      if (selRef.current !== w.id) {
        toast(`「${w.name}」에 요청을 보냈습니다.`, 'ok'); // 보내는 사이 다른 작업 공간으로 옮겼다
        void loadOverview();
        return;
      }
      setText('');
      if (convRef.current.thread !== r.threadId) {
        putConv(emptyConv(r.threadId));
      }
      writeText(KEYS.wsThreadPrefix + w.id, String(r.threadId));
      setOwnHash(hashOf(w.id, r.threadId));
      await loadThread(false);
      scrollBottom();
      void loadOverview();
      void loadThreads();
    } catch (e) {
      toast(`요청을 보내지 못했습니다: ${errorText(e)}`, 'err');
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  const onKeyInput = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  };

  return { sending, atts, addQuote, addText, putPath, onInput, onKeyInput, send };
}
export type Composer = ReturnType<typeof useComposer>;
