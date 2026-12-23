import type { MaintainOverview } from '@api/maintain.ts';

import { ago } from '../lib/format.ts';
import { Plus, Tool, X } from './icons.tsx';

const cut = (s: string) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > 42 ? `${t.slice(0, 42)}…` : t;
};

/** 플랫폼 관리 창의 머리줄: 대화와 모델 고르기, 새 대화, 닫기. */
export function MaintainHead({
  info,
  thread,
  model,
  onThread,
  onNew,
  onModel,
  onClose,
}: {
  readonly info: MaintainOverview | null;
  readonly thread: number | null;
  readonly model: string;
  readonly onThread: (id: number | null) => void;
  readonly onNew: () => void;
  readonly onModel: (model: string) => void;
  readonly onClose: () => void;
}) {
  const threads = info?.enabled === true ? info.threads : [];
  const models = info?.enabled === true ? info.models : [];
  const defaultModel = info?.enabled === true ? info.defaultModel : '';
  const shownModel = models.includes(model) ? model : '';
  return (
    <div className="mhead">
      <span className="mic">
        <Tool />
      </span>
      <b>플랫폼 관리</b>
      <select
        className="in"
        id="mtThread"
        title="대화 선택"
        value={String(thread ?? '')}
        onChange={(e) => onThread(Number(e.target.value) || null)}
      >
        <option value="">새 대화</option>
        {threads.map((t) => (
          <option key={t.id} value={String(t.id)}>
            {t.state === 'RUNNING' || t.state === 'NEW' ? '● ' : ''}
            {cut(t.title)} · {ago(t.updatedAt)}
          </option>
        ))}
      </select>
      <button type="button" className="btn sm" id="mtNew" title="새 대화(새 Claude 세션)" onClick={onNew}>
        <Plus />새 대화
      </button>
      <span className="sp" />
      <select className="in" id="mtModel" title="이 요청에 쓸 모델" value={shownModel} onChange={(e) => onModel(e.target.value)}>
        <option value="">기본 ({defaultModel})</option>
        {models.map((m) => (
          <option key={m} value={m}>
            {m}
          </option>
        ))}
      </select>
      <button type="button" className="icon-btn" id="mtClose" title="닫기 (Esc) — 닫아도 작업은 계속됩니다" onClick={onClose}>
        <X />
      </button>
    </div>
  );
}
