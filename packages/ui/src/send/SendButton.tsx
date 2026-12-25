import type { TransferKind } from '@forgestead/contract/transfer.ts';
import { type ReactNode, useState } from 'react';

import { type Draft, useReceivers } from './send.ts';
import { SendDialog } from './SendDialog.tsx';

export interface SendButtonProps {
  readonly kind: TransferKind;
  /** 단추의 이름이자 창의 제목(`이슈 후보로 보내기`) */
  readonly label: string;
  /** 보낼 내용. 단추를 누를 때 부른다 */
  readonly draft: () => Draft | Promise<Draft>;
  readonly className?: string;
  /** 단추에 보일 것. 없으면 이름을 보인다 */
  readonly children?: ReactNode;
  /** 스크린 리더와 도움말에 쓸 이름. 같은 단추가 여럿일 때 무엇을 보내는지 적는다 */
  readonly describe?: string;
}

/** 다른 플랫폼으로 보내기. 받을 플랫폼이 설치되어 실행 중일 때만 보인다. */
export function SendButton({ kind, label, draft, className = 'btn sm', children, describe }: SendButtonProps) {
  const receivers = useReceivers(kind);
  const [open, setOpen] = useState<{ readonly draft: Draft } | { readonly error: string } | null>(null);
  const [busy, setBusy] = useState(false);
  if (receivers.length === 0) {
    return null;
  }
  const start = async () => {
    setBusy(true);
    try {
      setOpen({ draft: await draft() });
    } catch (e) {
      setOpen({ error: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <button type="button" className={className} disabled={busy} aria-label={describe} title={describe} onClick={() => void start()}>
        {children ?? label}
      </button>
      {open === null ? null : <SendDialog kind={kind} title={label} receivers={receivers} start={open} onClose={() => setOpen(null)} />}
    </>
  );
}
