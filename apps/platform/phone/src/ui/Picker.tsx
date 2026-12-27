import { useState } from 'react';

import { Icon } from './icons.tsx';
import { Sheet } from './Sheet.tsx';

export interface Choice {
  readonly id: number;
  readonly name: string;
  readonly note: string;
  readonly href: string;
}

/** 머리의 프로젝트 이름. 누르면 다른 프로젝트로 바꾼다. 하나뿐이고 새로 만들 수도 없으면 이름만 보인다 */
export function Picker({
  title,
  current,
  choices,
  create,
}: {
  readonly title: string;
  readonly current: Choice;
  readonly choices: readonly Choice[];
  readonly create?: { readonly label: string; readonly href: string };
}) {
  const [open, setOpen] = useState(false);
  const fixed = choices.length < 2 && create === undefined;
  return (
    <header className="head">
      {fixed ? (
        <div className="head-text">
          <h1>{current.name}</h1>
        </div>
      ) : (
        <button className="picker" aria-haspopup="dialog" onClick={() => setOpen(true)}>
          <h1>{current.name}</h1>
          <Icon name="down" />
        </button>
      )}
      {open && (
        <Sheet title={title} close={() => setOpen(false)}>
          <div className="choices">
            {choices.map((c) => (
              <a key={c.id} href={c.href} aria-current={c.id === current.id ? 'true' : undefined} onClick={() => setOpen(false)}>
                <span>
                  {c.name}
                  {c.note !== '' && <small>{c.note}</small>}
                </span>
                {c.id === current.id && <Icon name="check" />}
              </a>
            ))}
          </div>
          {create !== undefined && (
            <a className="btn plain wide" href={create.href}>
              {create.label}
            </a>
          )}
        </Sheet>
      )}
    </header>
  );
}
