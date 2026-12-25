import type { ItemKey } from '@api/stage-data.ts';
import { type ReactNode, useSyncExternalStore } from 'react';

import { Comment } from '../ui/icons.tsx';
import { PrevFields } from './Compare.tsx';
import { drafts, useDrafts, useReview } from './review-context.tsx';

const DIFF_LABELS = { added: '새로', changed: '바뀜', removed: '빠짐' } as const;

/**
 * 검토 항목 카드(기획의 메타·핵심 메시지·구성, 대본의 구성, 장면). 앞 판과 다르면 「새로」·「바뀜」 표시,
 * 현재 판이면 항목 코멘트를 쓸 수 있고, 지난 판이면 그 판에 남긴 코멘트를 보여 준다.
 */
export function Item(props: {
  readonly itemKey: ItemKey;
  readonly title: ReactNode;
  readonly aside?: ReactNode;
  readonly className?: string;
  readonly children?: ReactNode;
}) {
  const review = useReview();
  const state = review.diff.items[props.itemKey];
  const badge = state === undefined || state === 'removed' ? null : DIFF_LABELS[state];
  return (
    <div className={`itm ${state ?? ''} ${props.className ?? ''}`}>
      <div className="ih">
        {props.title}
        <span className="sp" />
        {badge !== null && <span className={`badge ${state === 'added' ? 'ok' : 'info'}`}>{badge}</span>}
        {props.aside}
        <CommentToggle itemKey={props.itemKey} />
      </div>
      {props.children}
      {state === 'changed' && <PrevFields itemKey={props.itemKey} />}
      <CommentBox itemKey={props.itemKey} />
    </div>
  );
}

/** 코멘트 단추와 칸은 같은 열림 상태를 나눈다(카드 안에서만). */
const openKeys = new Set<string>();
const openListeners = new Set<() => void>();

function useOpen(id: string): [boolean, (v: boolean) => void] {
  const open = useSyncExternalStore(
    (fn) => {
      openListeners.add(fn);
      return () => openListeners.delete(fn);
    },
    () => openKeys.has(id),
    () => openKeys.has(id),
  );
  const set = (v: boolean) => {
    if (v) {
      openKeys.add(id);
    } else {
      openKeys.delete(id);
    }
    openListeners.forEach((fn) => fn());
  };
  return [open, set];
}

function CommentToggle({ itemKey }: { readonly itemKey: ItemKey }) {
  const review = useReview();
  const draft = useDrafts(review.version.id).get(itemKey);
  const [open, setOpen] = useOpen(`${review.version.id}:${itemKey}`);
  if (!review.editable) {
    return null;
  }
  return (
    <button
      className={`cmt-btn ${draft !== undefined || open ? 'on' : ''}`}
      onClick={() => setOpen(!open)}
      aria-expanded={open}
      title="이 항목에 코멘트"
    >
      <Comment /> {draft !== undefined ? '코멘트 1' : '코멘트'}
    </button>
  );
}

function CommentBox({ itemKey }: { readonly itemKey: ItemKey }) {
  const review = useReview();
  const draft = useDrafts(review.version.id).get(itemKey) ?? '';
  const [open, setOpen] = useOpen(`${review.version.id}:${itemKey}`);
  // 내용 검증의 지적을 반영하면 한 항목에 여럿일 수 있다
  const saved = review.version.feedback?.comments.filter((c) => c.item === itemKey) ?? [];
  if (!review.editable) {
    return saved.length === 0 ? null : (
      <div className="cmt">
        {saved.map((c, i) => (
          <div key={i} className="saved">
            코멘트: {c.text}
          </div>
        ))}
      </div>
    );
  }
  if (!open) {
    return draft === '' ? null : (
      <div className="cmt">
        <div className="saved" onClick={() => setOpen(true)} style={{ cursor: 'text' }}>
          {draft}
        </div>
      </div>
    );
  }
  return (
    <div className="cmt">
      <textarea
        className="in"
        autoFocus
        value={draft}
        onChange={(e) => drafts.set(review.version.id, itemKey, e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}
        placeholder="이 항목을 어떻게 수정하면 좋을지 입력하세요. 검토 막대의 「피드백 보내기」로 함께 보냅니다."
        aria-label="항목 코멘트"
      />
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        {draft !== '' && (
          <button className="btn sm" onClick={() => drafts.set(review.version.id, itemKey, '')}>
            삭제
          </button>
        )}
        <button className="btn sm" onClick={() => setOpen(false)}>
          접기
        </button>
      </div>
    </div>
  );
}
