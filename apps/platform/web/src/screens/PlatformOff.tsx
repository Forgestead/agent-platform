import type { PlatformOverview } from '@api/overview.ts';
import { useEffect } from 'react';

import { api } from '../lib/api.ts';
import { PLAIN_ICON, STATE_LABEL } from '../lib/overview.ts';
import { Icon } from '../ui/bits.tsx';
import { useAction } from '../ui/use-action.ts';

/** 꺼져 있는 플랫폼의 주소를 열었을 때 그 자리에 보인다. 켜지면 같은 주소를 다시 읽어 플랫폼의 화면이 뜬다. */
export function PlatformOff({ p }: { readonly p: PlatformOverview }) {
  const { busy, error, run } = useAction();
  useEffect(() => {
    if (p.state === 'running') {
      location.reload();
    }
  }, [p.state]);
  const waiting = busy || p.state === 'starting' || p.state === 'running';
  const why = error ?? p.error;
  return (
    <section className="card off">
      <div className="mark">
        <Icon d={p.icon ?? PLAIN_ICON} />
      </div>
      <h1>
        {p.label} 플랫폼 {STATE_LABEL[p.state]}
      </h1>
      <p>
        {why ??
          (p.state === 'missing'
            ? '이 PC 에 설치되어 있지 않습니다.'
            : waiting
              ? '다 켜지면 저절로 열립니다.'
              : '켜면 보던 화면이 바로 열립니다.')}
      </p>
      {p.state === 'missing' ? null : (
        <button
          type="button"
          className="btn primary"
          disabled={waiting || p.state === 'stopping'}
          onClick={() => run(() => api.power(p.id, 'start'))}
        >
          {waiting ? '켜는 중' : '켜기'}
        </button>
      )}
      {p.output.length === 0 ? null : <pre className="out">{p.output.join('\n')}</pre>}
    </section>
  );
}
