import { useEffect, useRef } from 'react';

import type { ProjectChips } from './view-tasks.ts';

/** 위쪽 한 줄의 프로젝트 고르기. 넘치면 옆으로 넘긴다. 프로젝트마다 확인할 일과 진행 중인 작업 수를 보인다. */
export function ProjectBar({ view, onPick }: { readonly view: ProjectChips; readonly onPick: (path: string) => void }) {
  const on = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    on.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [view.value]);
  if (view.chips.length === 0) {
    return null;
  }
  return (
    <nav className="projbar" id="projBar" aria-label="프로젝트">
      {view.chips.map((c) => {
        const sel = c.path === view.value;
        return (
          <button
            key={c.path}
            ref={sel ? on : undefined}
            type="button"
            className={`pchip ${sel ? 'on' : ''}`}
            data-p={c.path}
            title={c.path || undefined}
            aria-pressed={sel}
            onClick={() => onPick(c.path)}
          >
            <span>{c.name}</span>
            {c.ask > 0 ? <span className="badge wait">확인 {c.ask}</span> : null}
            {c.run > 0 ? <span className="badge run">진행 {c.run}</span> : null}
          </button>
        );
      })}
    </nav>
  );
}
