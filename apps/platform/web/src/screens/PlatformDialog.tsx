import { CATALOG } from '@forgestead/contract/catalog.ts';
import { useState } from 'react';
import { createPortal } from 'react-dom';

import type { Module } from '../lib/platforms.ts';
import { tint } from '../ui/bits.tsx';
import { Modal } from '../ui/modal.tsx';
import { Rings, Tile } from '../ui/tile.tsx';

interface PlatformDialogProps {
  readonly m: Module;
  /** 지금 문제가 되는 것 */
  readonly why: string | null;
  readonly onClose: () => void;
  readonly ok?: { readonly label: string; readonly run: () => void };
  /** 제거할 수 있을 때만. `running` 은 제거하면 중단되는 작업의 수 */
  readonly remove?: { readonly running: number; readonly run: () => void };
}

const KEPT = '기록과 설정은 남아 있어 다시 설치하면 그대로 사용할 수 있습니다.';

/** 플랫폼 하나의 설명. 설치하기 전에도 같은 창을 본다. 카드의 글 모양이 묻지 않게 본문 바로 아래에 그린다. */
export function PlatformDialog({ m, why, onClose, ok, remove }: PlatformDialogProps) {
  const { p, update, info } = m;
  const [asking, setAsking] = useState(false);
  const latest = update?.latest ?? null;
  const facts =
    p.state === 'missing'
      ? [latest?.version, latest === null ? null : `${Math.round(latest.bytes / 1024 / 1024)}MB`]
      : [p.version ?? update?.installed, p.port === null ? null : `포트 ${p.port}`, p.external ? '외부에서 실행' : null];
  const stops = remove !== undefined && remove.running > 0 ? `실행 중인 작업 ${remove.running}개가 중단됩니다. ` : '';
  return createPortal(
    <Modal
      label={p.label}
      dirty={false}
      onClose={onClose}
      className="platform-dlg mod"
      tint={tint(p) ?? {}}
      side={
        <>
          <span className="emblem">
            <Rings />
            <Tile p={p} size="xl" />
          </span>
          <h2>{p.label}</h2>
          <p className="m">
            {p.name}
            <br />
            {facts.filter(Boolean).join(', ')}
          </p>
        </>
      }
      cancel="닫기"
      note={asking ? `${stops}${KEPT}` : undefined}
      {...(ok === undefined || asking ? {} : { ok })}
      {...(remove === undefined
        ? {}
        : { danger: asking ? { label: '제거하기', run: remove.run } : { label: '제거', run: () => setAsking(true) } })}
    >
      {why === null ? null : (
        <div>
          <p className="err-text">{why}</p>
          {p.output.length === 0 ? null : <pre className="out">{p.output.join('\n')}</pre>}
        </div>
      )}
      {info === undefined ? null : (
        <>
          <p className="about">{info.about}</p>
          <section>
            <h3>할 수 있는 일</h3>
            <ul className="does">
              {info.does.map((d) => (
                <li key={d}>{d}</li>
              ))}
            </ul>
          </section>
          {info.links.length === 0 ? null : (
            <section>
              <h3>함께 쓰면</h3>
              <ul className="links">
                {info.links.map((l) => (
                  <li key={l.id}>
                    <Tile p={CATALOG[l.id] ?? { icon: null, accent: null }} size="s" />
                    {l.text}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </Modal>,
    document.body,
  );
}
