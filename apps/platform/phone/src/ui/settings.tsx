import { type ReactNode, useState } from 'react';

import { errorText } from '../lib/hub.ts';
import { toast } from './toast.tsx';

export function Group({ children }: { readonly children: ReactNode }) {
  return <div className="group">{children}</div>;
}

/** 설정 한 줄: 왼쪽에 이름과 설명, 오른쪽에 값이나 버튼 */
export function Setting({
  icon,
  name,
  what,
  children,
}: {
  readonly icon?: ReactNode;
  readonly name: ReactNode;
  readonly what?: ReactNode;
  readonly children?: ReactNode;
}) {
  return (
    <div className="setting">
      {icon}
      <span className="setting-text">
        {name}
        {what !== undefined && <span className="muted">{what}</span>}
      </span>
      {children}
    </div>
  );
}

/** 켜고 끄는 설정 한 줄. 보내는 동안 잠그고, 답이 온 뒤에 새 상태를 그린다 */
export function SwitchSetting({
  name,
  what,
  on,
  disabled = false,
  change,
}: {
  readonly name: string;
  readonly what: string;
  readonly on: boolean;
  readonly disabled?: boolean;
  readonly change: (on: boolean) => Promise<string | void>;
}) {
  const [busy, setBusy] = useState(false);
  const flip = async (): Promise<void> => {
    setBusy(true);
    try {
      const done = await change(!on);
      if (typeof done === 'string') {
        toast(done);
      }
    } catch (e) {
      toast(errorText(e), 'fail');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Setting name={name} what={what}>
      <button
        className="switch"
        role="switch"
        aria-checked={on}
        aria-label={name}
        disabled={disabled || busy}
        onClick={() => void flip()}
      />
    </Setting>
  );
}
