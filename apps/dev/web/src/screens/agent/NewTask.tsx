import { appUrl } from '@forgestead/contract/base.ts';
import { useEffect, useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { toast } from '../../ui/toast.tsx';
import { IssuePicker } from './IssuePicker.tsx';

/**
 * 「새 작업」: 직접 입력하거나 GitHub 이슈에서 고른다. 직접 입력은 세 가지다.
 * - split: 저장소를 조사해 이슈로 나눈다(계획). 나눈 것을 승인하면 시작한다.
 * - start: 이슈 하나를 등록하고 바로 시작한다.
 * - register: GitHub 에 이슈만 등록한다.
 * 입력하던 내용은 다른 작업을 보고 와도 남는다(`draft` 는 `Agent.tsx` 가 들고 있다).
 */
export type NewMode = 'split' | 'start' | 'register';

export interface NewDraft {
  readonly from: 'input' | 'github';
  readonly mode: NewMode;
  readonly project: string;
  readonly title: string;
  readonly text: string;
}

export const EMPTY_DRAFT: NewDraft = { from: 'input', mode: 'split', project: '', title: '', text: '' };

/** 등록 뒤 목록을 다시 읽기까지(서버가 세션을 만들 틈) */
const AFTER_CREATE_MS = 700;

const MODES: readonly { readonly id: NewMode; readonly label: string; readonly desc: string; readonly go: string }[] = [
  {
    id: 'split',
    label: '이슈로 나누기',
    desc: '저장소를 조사해 이슈 여러 개로 나눕니다. 나눈 결과를 확인한 뒤 시작합니다.',
    go: '이슈로 나누기',
  },
  { id: 'start', label: '바로 시작', desc: '작은 작업입니다. 이슈 하나를 등록하고 설계부터 시작합니다.', go: '작업 시작' },
  { id: 'register', label: '이슈만 등록', desc: 'GitHub에 이슈만 등록합니다. 시작은 나중에 합니다.', go: '이슈 등록' },
];

export interface NewTaskProps {
  readonly draft: NewDraft;
  readonly setDraft: (d: NewDraft) => void;
  /** GitHub 이 연결되어 이슈 에이전트가 켜져 있다 */
  readonly enabled: boolean;
  /** 이슈로 나눌 수 있다(조사도 켜져 있다) */
  readonly canSplit: boolean;
  readonly projects: readonly string[];
  /** 프로젝트 줄에서 고른 것 */
  readonly projFilter: string;
  readonly loadProjects: () => Promise<boolean>;
  readonly onTargets: (paths: readonly string[]) => void;
  readonly reloadOverview: () => Promise<void>;
  readonly onPlan: (id: number) => void;
  readonly onSession: (id: number) => void;
  /** 방금 시작한 이슈(`owner/repo#번호`)의 작업을 연다 */
  readonly onStarted: (ref: string) => void;
}

export function NewTask(props: NewTaskProps) {
  const { draft, setDraft, projects, projFilter, loadProjects, onTargets, onSession, reloadOverview } = props;
  useEffect(() => {
    void loadProjects(); // 다른 창에서 바뀌었을 수 있다(실패하면 이전 목록)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 열 때만
  }, []);
  const tab = (from: NewDraft['from'], id: string, label: string) => (
    <button
      type="button"
      className={`tab ${draft.from === from ? 'sel' : ''}`}
      id={id}
      aria-pressed={draft.from === from}
      onClick={() => setDraft({ ...draft, from })}
    >
      {label}
    </button>
  );
  return (
    <div className="newtask" id="newTask">
      <h1>새 작업</h1>
      <div className="seg">
        {tab('input', 'ntInput', '직접 입력')}
        {tab('github', 'ntGithub', 'GitHub 이슈에서 선택')}
      </div>
      {draft.from === 'github' ? (
        <IssuePicker
          key={projFilter}
          projects={projects}
          projFilter={projFilter}
          onTargets={onTargets}
          onGoto={onSession}
          reloadOverview={() => void reloadOverview()}
        />
      ) : !props.enabled || projects.length === 0 ? (
        <div className="callout info">
          <span>
            {props.enabled ? '대상 프로젝트를 추가하면 작업을 시작할 수 있습니다.' : 'GitHub를 연결하면 작업을 시작할 수 있습니다.'}{' '}
            <a href={appUrl(props.enabled ? '/settings#s=projects' : '/settings#s=github')}>설정 열기</a>
          </span>
        </div>
      ) : (
        <InputForm {...props} />
      )}
    </div>
  );
}

function InputForm({ draft, setDraft, canSplit, projects, projFilter, reloadOverview, onPlan, onStarted }: NewTaskProps) {
  const [busy, setBusy] = useState(false);
  const project = [draft.project, projFilter].find((p) => projects.includes(p)) ?? projects[0]!;
  const mode = MODES.find((m) => m.id === (draft.mode === 'split' && !canSplit ? 'start' : draft.mode))!;
  const split = mode.id === 'split';
  const missing = (split ? draft.text : draft.title).trim() === '';

  const submit = async () => {
    if (busy || missing) {
      return;
    }
    setBusy(true);
    try {
      const r = split
        ? await api.plans.create(project, draft.text)
        : await api.issues.create(project, draft.title.trim(), draft.text, mode.id === 'start');
      toast(r.result, r.ok ? 'ok' : 'err');
      if (!r.ok) {
        return;
      }
      setDraft({ ...draft, title: '', text: '' });
      if ('id' in r) {
        await reloadOverview();
        onPlan(r.id);
      } else if (mode.id === 'start') {
        const { ref } = r;
        setTimeout(() => onStarted(ref), AFTER_CREATE_MS);
      }
    } catch (e) {
      toast(`${split ? '요청' : '등록'} 실패: ${errorText(e)}`, 'err');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <label className="l" htmlFor="ntProj">
        프로젝트
      </label>
      <select className="in" id="ntProj" value={project} onChange={(e) => setDraft({ ...draft, project: e.target.value })}>
        {projects.map((p) => (
          <option key={p} value={p}>
            {p}
          </option>
        ))}
      </select>
      {split ? null : (
        <>
          <label className="l" htmlFor="ntTitle">
            제목
          </label>
          <input
            className="in"
            id="ntTitle"
            maxLength={255}
            autoComplete="off"
            placeholder="예) 주문 목록에 기간 검색 추가"
            value={draft.title}
            onChange={(e) => setDraft({ ...draft, title: e.target.value })}
          />
        </>
      )}
      <label className="l" htmlFor="ntText">
        {split ? '무엇을 만들거나 고칠까요?' : '내용'}
      </label>
      <textarea
        className="in"
        id="ntText"
        rows={6}
        placeholder={
          split
            ? '예) 주문 목록에 기간 검색과 엑셀 다운로드 추가'
            : '현상, 기대 동작, 재현 방법, 참고할 화면이나 파일을 입력하세요(마크다운)'
        }
        value={draft.text}
        onChange={(e) => setDraft({ ...draft, text: e.target.value })}
      />
      <fieldset className="modes">
        <legend className="l">시작 방법</legend>
        {MODES.map((m) => (
          <label key={m.id} className={`mode ${m.id === mode.id ? 'on' : ''}`}>
            <input
              type="radio"
              name="ntMode"
              value={m.id}
              checked={m.id === mode.id}
              disabled={m.id === 'split' && !canSplit}
              onChange={() => setDraft({ ...draft, mode: m.id })}
            />
            <span>
              <b>{m.label}</b>
              <span className="d">{m.desc}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <button type="submit" className="btn primary" id="ntGo" disabled={busy || missing}>
        {mode.go}
      </button>
    </form>
  );
}
