import { PROJECT_NAME_MAX_CHARS, TARGET_MAX_SEC, TARGET_MIN_SEC, TARGET_PRESET_MINUTES, TARGET_TOLERANCE_PERCENT } from '@api/limits.ts';
import { CATEGORIES, type Category, CATEGORY_HINTS } from '@api/stage-data.ts';
import type { ProjectSummary } from '@api/types.ts';
import { type FormEvent, useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { api } from '../lib/api.ts';
import { AUTO_TARGET, categoryLabel, type TargetChoice, targetChoiceOf, targetMinutesText, targetToSave } from '../lib/project-settings.ts';
import { go } from '../lib/router.ts';
import { toast, toastError } from '../ui/toast.tsx';

/**
 * 프로젝트 만들기와 설정 창(이름, 분류, 목표 길이). 확인 창(`ui/confirm.tsx`)과 같은 꼴의 dialog 하나를 셸에 두고,
 * 보드의 「새 프로젝트」, 카드와 프로젝트 화면 머리의 「설정」이 연다.
 */
type Ask = { readonly mode: 'create' } | { readonly mode: 'edit'; readonly project: ProjectSummary };

const listeners = new Set<() => void>();
let current: Ask | null = null;
let seq = 0;

function set(next: Ask | null): void {
  current = next;
  seq++;
  listeners.forEach((fn) => fn());
}

export const projectDialog = {
  create: (): void => set({ mode: 'create' }),
  edit: (project: ProjectSummary): void => set({ mode: 'edit', project }),
};

const CATEGORY_OPTIONS: readonly (Category | null)[] = [...CATEGORIES, null];
const TARGET_OPTIONS: readonly TargetChoice[] = ['auto', ...TARGET_PRESET_MINUTES, 'custom'];
const NO_CATEGORY_HINT = '분류 지침 없이 설명과 자료만 보고 짭니다.';

export function ProjectDialogHost() {
  const ask = useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => current,
    () => current,
  );
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d === null) {
      return;
    }
    if (ask !== null && !d.open) {
      d.showModal();
    }
    if (ask === null && d.open) {
      d.close();
    }
  }, [ask]);
  return (
    <dialog
      ref={ref}
      className="confirm pdlg"
      aria-labelledby="pdlg-title"
      onCancel={() => set(null)}
      onClose={() => current !== null && set(null)}
    >
      {ask !== null && <ProjectForm key={seq} ask={ask} onDone={() => set(null)} />}
    </dialog>
  );
}

function ProjectForm({ ask, onDone }: { readonly ask: Ask; readonly onDone: () => void }) {
  const before = ask.mode === 'edit' ? ask.project : null;
  // 설정을 지금 바꿀 수 없는 이유(단계 작업이 줄에 있거나 도는 중). 이름은 그래도 바꿀 수 있다
  const blocked = before?.settingsBlocked ?? null;
  const [name, setName] = useState(before?.name ?? '');
  // 새 프로젝트의 기본 선택은 강의
  const [category, setCategory] = useState<Category | null>(before === null ? 'LECTURE' : before.category);
  const [choice, setChoice] = useState<TargetChoice>(targetChoiceOf(before?.targetSec ?? null));
  const [custom, setCustom] = useState(choice === 'custom' ? targetMinutesText(before?.targetSec ?? null) : '');
  const [targetError, setTargetError] = useState<string | null>(null);
  // 목표 칸(고르기, 직접 입력)을 건드렸는가. 안 건드렸으면 저장된 값을 그대로 쓴다(`targetToSave`)
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const customRef = useRef<HTMLInputElement>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const target = targetToSave({ before: before?.targetSec, touched, choice, custom });
    if (!target.ok) {
      setTargetError(target.reason);
      customRef.current?.focus();
      return;
    }
    setBusy(true);
    try {
      if (before === null) {
        const d = await api.createProject(name, { category, targetSec: target.targetSec });
        toast(`「${d.project.name}」 프로젝트를 만들었습니다. 자료와 설명을 올리세요.`, 'ok');
        onDone();
        go({ screen: 'materials', projectId: d.project.id });
        return;
      }
      const settingsChanged = category !== before.category || target.targetSec !== before.targetSec;
      const patch = {
        ...(name.trim() !== before.name ? { name } : {}),
        ...(category !== before.category ? { category } : {}),
        ...(target.targetSec !== before.targetSec ? { targetSec: target.targetSec } : {}),
      };
      if (Object.keys(patch).length > 0) {
        await api.updateProject(before.id, patch);
        const hasPlan = before.stages.PLAN !== null;
        toast(
          settingsChanged && hasPlan ? '설정을 저장했습니다. 기획 화면에서 지금 설정에 맞춰 다시 할 수 있습니다.' : '설정을 저장했습니다.',
          'ok',
        );
      }
      onDone();
    } catch (err) {
      toastError(err);
    } finally {
      setBusy(false);
    }
  };

  const range = `${TARGET_MIN_SEC / 60}~${TARGET_MAX_SEC / 60}분`;
  const targetHint =
    choice === 'auto'
      ? '설명과 자료를 보고 Claude 가 길이를 정합니다.'
      : `기획의 길이와 구성 초의 합계를 목표의 ±${TARGET_TOLERANCE_PERCENT}% 안으로 맞춥니다.`;
  return (
    <form onSubmit={submit} noValidate>
      <b id="pdlg-title" style={{ fontSize: 15 }}>
        {before === null ? '새 프로젝트' : '프로젝트 설정'}
      </b>
      <label className="fld">
        <span className="lab">이름</span>
        <input
          className="in"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="새 영상 이름 (예: 신제품 소개 3분 영상)"
          maxLength={PROJECT_NAME_MAX_CHARS}
          autoFocus
          required
        />
      </label>
      {blocked !== null && (
        <div className="callout warn" role="note">
          분류와 목표 길이는 지금 바꿀 수 없습니다. {blocked}
        </div>
      )}
      <fieldset className="fld" disabled={blocked !== null}>
        <legend className="lab">분류</legend>
        <div className="seg">
          {CATEGORY_OPTIONS.map((c) => (
            <label key={c ?? 'none'} className="tab opt">
              <input type="radio" name="pdlg-category" checked={category === c} onChange={() => setCategory(c)} />
              {categoryLabel(c)}
            </label>
          ))}
        </div>
        <p className="hint">{category === null ? NO_CATEGORY_HINT : CATEGORY_HINTS[category]}</p>
      </fieldset>
      <fieldset className="fld" disabled={blocked !== null}>
        <legend className="lab">목표 길이</legend>
        <div className="seg">
          {TARGET_OPTIONS.map((t) => (
            <label key={t} className="tab opt">
              <input
                type="radio"
                name="pdlg-target"
                checked={choice === t}
                onChange={() => {
                  setChoice(t);
                  setTouched(true);
                  setTargetError(null);
                }}
              />
              {t === 'auto' ? AUTO_TARGET : t === 'custom' ? '직접 입력' : `${t}분`}
            </label>
          ))}
        </div>
        {choice === 'custom' && (
          <label className="row custom">
            <input
              ref={customRef}
              className="in"
              inputMode="decimal"
              value={custom}
              onChange={(e) => {
                setCustom(e.target.value);
                setTouched(true);
                setTargetError(null);
              }}
              placeholder="예: 7"
              aria-label={`목표 길이(분, ${range})`}
              aria-invalid={targetError !== null}
              aria-describedby="pdlg-target-hint"
            />
            <span>분</span>
            <span className="hint">{range}</span>
          </label>
        )}
        <p id="pdlg-target-hint" className={targetError === null ? 'hint' : 'hint bad'} role={targetError === null ? undefined : 'alert'}>
          {targetError ?? targetHint}
        </p>
      </fieldset>
      <div className="row">
        <button type="button" className="btn sm" onClick={onDone}>
          취소
        </button>
        <button type="submit" className="btn sm primary" disabled={busy || name.trim() === ''}>
          {before === null ? '만들기' : '저장'}
        </button>
      </div>
    </form>
  );
}
