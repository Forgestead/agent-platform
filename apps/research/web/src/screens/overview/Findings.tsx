import { FINDING_MAX, FINDING_SOURCE_LABELS } from '@api/research.ts';
import type { FindingView } from '@api/views.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { type FormEvent, useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { useFlash } from '../../lib/flash.ts';
import { ago, fullTime } from '../../lib/format.ts';
import { navigate } from '../../lib/router.ts';
import { Empty } from '../../ui/bits.tsx';
import { Book, Bulb, Chat, Edit, Flask, Layers, Plus, Trash } from '../../ui/icons.tsx';
import { confirmAsk } from '../../ui/Modal.tsx';
import { CheckBadge } from '../../ui/team.tsx';
import { toast } from '../../ui/toast.tsx';

/** 발견의 출처로 가는 주소: 논문 -> 서재의 그 줄 펼침, 실험 -> 실험 상세, 대화 -> 대화 탭의 그 대화, 검증한 작업 -> 작업 상세. 출처가 없으면 null. */
export function findingHref(f: FindingView): string | null {
  if (f.sourceId === null || f.sourceId === '') {
    // 대화에서 남긴 발견은 출처 id 가 없어도 남긴 작업(대화)으로 간다
    return f.sourceKind === 'CHAT' && f.jobId !== null ? `/chat?job=${f.jobId}` : null;
  }
  const id = encodeURIComponent(f.sourceId);
  switch (f.sourceKind) {
    case 'PAPER':
      return `/literature?tab=library&ref=${id}`;
    case 'EXPERIMENT':
      return `/experiments?id=${id}`;
    case 'CHAT':
      return `/chat?job=${id}`;
    case 'TASK':
      return `/?task=${id}`;
    case 'USER':
      return null;
  }
}

const SOURCE_ICON = { PAPER: Book, EXPERIMENT: Flask, CHAT: Chat, USER: Edit, TASK: Layers } as const;

/** 접었을 때 보이는 발견 수. 글도 두 줄까지만 보인다. */
const SHOWN = 4;

/** 핵심 발견 카드(최근 8개): 한 줄 발견 + 출처 칩. 누르면 출처로 간다. 면담이나 직접 읽고 얻은 결론은 직접 적는다(출처 「직접」). */
export function FindingsCard({
  projectId,
  findings,
  total,
}: {
  readonly projectId: number;
  readonly findings: readonly FindingView[];
  readonly total: number;
}) {
  const flashOn = useFlash(['finding']);
  const [more, setMore] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);

  const add = async (e: FormEvent) => {
    e.preventDefault();
    const v = text.trim();
    if (v === '') {
      return;
    }
    setBusy(true);
    try {
      // 카드는 기록 알림으로 다시 읽는다
      await api.findings.add(projectId, v);
      setText('');
    } catch (e2) {
      toast(errorText(e2), 'err');
    } finally {
      setBusy(false);
    }
  };

  const remove = async (f: FindingView) => {
    const yes = await confirmAsk({ title: '발견 삭제', body: <p>이 발견을 삭제합니다: 「{f.text}」</p>, ok: '삭제', danger: true });
    if (!yes) {
      return;
    }
    try {
      await api.findings.remove(f.id);
      toast('발견을 삭제했습니다.', 'ok');
    } catch (e) {
      toast(errorText(e), 'err');
    }
  };

  return (
    <section className={`card${flashOn ? ' flash' : ''}`} id="ov-findings" aria-labelledby="ov-find-h">
      <h2 className="card-h" id="ov-find-h">
        <span className="ic">
          <Bulb size={14} />
        </span>
        핵심 발견
        <span className="n">{total}</span>
        {total > findings.length ? <span className="sub">최근 {findings.length}개</span> : null}
      </h2>
      <form className="todo-add" onSubmit={(e) => void add(e)}>
        <label className="sr-only" htmlFor={`find-in-${projectId}`}>
          발견 직접 입력
        </label>
        <input
          id={`find-in-${projectId}`}
          className="in sm"
          value={text}
          maxLength={FINDING_MAX}
          onChange={(e) => setText(e.target.value)}
          placeholder="발견 직접 입력 (Enter)"
          autoComplete="off"
        />
        <button type="submit" className="btn sm" disabled={busy || text.trim() === ''} aria-label="내 발견 추가">
          <Plus size={13} /> 추가
        </button>
      </form>
      {findings.length === 0 ? (
        <Empty small title="아직 발견이 없습니다">
          <p>논문 분석, 실험, 대화에서 Claude가 한 줄 발견을 남기거나, 위에 직접 입력하면 여기에 표시됩니다.</p>
        </Empty>
      ) : (
        <ul className={`finds${more ? ' all' : ''}`}>
          {(more ? findings : findings.slice(0, SHOWN)).map((f) => (
            <FindingItem key={f.id} f={f} onRemove={() => void remove(f)} />
          ))}
        </ul>
      )}
      {findings.length === 0 ? null : (
        <button type="button" className="more-btn" aria-expanded={more} onClick={() => setMore(!more)}>
          {more ? '접기' : `모두 펼치기 (${findings.length}개)`}
        </button>
      )}
    </section>
  );
}

function FindingItem({ f, onRemove }: { readonly f: FindingView; readonly onRemove: () => void }) {
  const flashOn = useFlash([`finding:${f.id}`]);
  const href = findingHref(f);
  const Icon = SOURCE_ICON[f.sourceKind];
  const source = `${FINDING_SOURCE_LABELS[f.sourceKind]}${f.sourceLabel === null ? '' : ` · ${f.sourceLabel}`}`;
  const body = (
    <>
      <span className="fd-text">{f.text}</span>
      <span className="fd-meta">
        <span className={`chip sm src-${f.sourceKind.toLowerCase()}`} title={source}>
          <Icon size={11} />
          <span>{source}</span>
        </span>
        <span className="muted" title={fullTime(f.createdAt)}>
          {ago(f.createdAt)}
        </span>
        {f.sourceKind === 'TASK' ? <CheckBadge label="검증 통과" tone="ok" /> : null}
        {f.sourceKind === 'USER' ? <CheckBadge label="직접 기록" tone="plain" /> : null}
      </span>
    </>
  );
  return (
    <li className={`fd${flashOn ? ' flash-row' : ''}`}>
      {href === null ? (
        <div className="fd-main">{body}</div>
      ) : (
        <a
          className="fd-main"
          href={appUrl(href)}
          onClick={(e) => {
            if (e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
              e.preventDefault();
              navigate(href);
            }
          }}
          aria-label={`${f.text.replace(/[.。]\s*$/, '')}. 출처 보기: ${source}`}
        >
          {body}
        </a>
      )}
      <button type="button" className="icon-btn bare sm danger fd-x" aria-label={`발견 「${f.text}」 삭제`} onClick={onRemove}>
        <Trash size={13} />
      </button>
    </li>
  );
}
