import {
  cleanTags,
  PROJECT_NAME_MAX_CHARS,
  SPEECH_RATE_MAX,
  SPEECH_RATE_MIN,
  SPEECH_RATE_PRESETS,
  TAG_MAX_CHARS,
  TAGS_MAX,
  TARGET_MAX_SEC,
  TARGET_MIN_SEC,
  TARGET_PRESET_MINUTES,
  TARGET_TOLERANCE_PERCENT,
} from '@api/limits.ts';
import type { LookName, MusicName } from '@api/looks.ts';
import { CHARS_PER_SECOND } from '@api/reading.ts';
import { CATEGORIES, type Category, CATEGORY_HINTS } from '@api/stage-data.ts';
import type { TopicView } from '@api/topic.ts';
import type { ProjectSummary } from '@api/types.ts';
import { NEW_PROJECT_VOICE } from '@api/voices.ts';
import { type FormEvent, useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { api } from '../lib/api.ts';
import { allTags } from '../lib/board.ts';
import {
  AUTO_TARGET,
  categoryLabel,
  type SpeechChoice,
  speechChoiceOf,
  speechOf,
  type TargetChoice,
  targetChoiceOf,
  targetMinutesText,
  targetToSave,
} from '../lib/project-settings.ts';
import { go } from '../lib/router.ts';
import { useLoad } from '../lib/use-load.ts';
import { toast, toastError } from '../ui/toast.tsx';
import { StylePicker } from './StylePicker.tsx';
import { VoicePicker } from './VoicePicker.tsx';

/**
 * 프로젝트 만들기와 설정 창(이름, 태그, 분류, 목표 길이). 확인 창(`ui/confirm.tsx`)과 같은 꼴의 dialog 하나를 셸에 두고,
 * 프로젝트 목록의 「새 프로젝트」, 카드와 프로젝트 화면 머리의 「설정」이 연다.
 */
type Ask = { readonly mode: 'create'; readonly topic: TopicView | null } | { readonly mode: 'edit'; readonly project: ProjectSummary };

const listeners = new Set<() => void>();
let current: Ask | null = null;
let seq = 0;

function set(next: Ask | null): void {
  current = next;
  seq++;
  listeners.forEach((fn) => fn());
}

export const projectDialog = {
  /** 새 프로젝트. 주제 후보로 만들면 이름을 후보에서 가져오고, 후보의 메모가 설명 파일이 된다. */
  create: (topic: TopicView | null = null): void => set({ mode: 'create', topic }),
  edit: (project: ProjectSummary): void => set({ mode: 'edit', project }),
};

const CATEGORY_OPTIONS: readonly (Category | null)[] = [...CATEGORIES, null];
const TARGET_OPTIONS: readonly TargetChoice[] = ['auto', ...TARGET_PRESET_MINUTES, 'custom'];
const NO_CATEGORY_HINT = '분류 지침 없이 설명과 자료만 보고 구성합니다.';
const SPEECH_OPTIONS: readonly SpeechChoice[] = [
  'default',
  ...SPEECH_RATE_PRESETS.filter((p) => p.rate !== CHARS_PER_SECOND).map((p) => p.rate),
  'custom',
];

function speechOptionLabel(c: SpeechChoice): string {
  if (c === 'default') {
    return `보통(초당 ${CHARS_PER_SECOND}자)`;
  }
  if (c === 'custom') {
    return '직접 입력';
  }
  return `${SPEECH_RATE_PRESETS.find((p) => p.rate === c)?.label ?? ''}(${c}자)`;
}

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
  const topic = ask.mode === 'create' ? ask.topic : null;
  // 설정을 지금 바꿀 수 없는 이유(단계 작업이 줄에 있거나 도는 중). 이름은 그래도 바꿀 수 있다
  const blocked = before?.settingsBlocked ?? null;
  const [name, setName] = useState(before?.name ?? topic?.title ?? '');
  // 새 프로젝트의 기본 선택은 강의
  const [category, setCategory] = useState<Category | null>(before === null ? 'LECTURE' : before.category);
  const [choice, setChoice] = useState<TargetChoice>(targetChoiceOf(before?.targetSec ?? null));
  const [custom, setCustom] = useState(choice === 'custom' ? targetMinutesText(before?.targetSec ?? null) : '');
  const [targetError, setTargetError] = useState<string | null>(null);
  // 목표 칸(고르기, 직접 입력)을 건드렸는가. 안 건드렸으면 저장된 값을 그대로 쓴다(`targetToSave`)
  const [touched, setTouched] = useState(false);
  const [speech, setSpeech] = useState<SpeechChoice>(speechChoiceOf(before?.speechRate ?? null));
  const [speechCustom, setSpeechCustom] = useState(speech === 'custom' ? String(before?.speechRate ?? '') : '');
  const [speechError, setSpeechError] = useState<string | null>(null);
  const [voice, setVoice] = useState<string | null>(before === null ? NEW_PROJECT_VOICE : before.voice);
  const [look, setLook] = useState<LookName | null>(before?.look ?? null);
  const [music, setMusic] = useState<MusicName | null>(before?.music ?? null);
  const heard = speechOf(speech, speechCustom);
  const [tagText, setTagText] = useState((before?.tags ?? []).join(', '));
  const [tagError, setTagError] = useState<string | null>(null);
  const projects = useLoad(
    'projects',
    () => api.projects(),
    () => false,
  );
  const typed = tagText.split(',');
  const known = allTags(projects.data ?? []).filter((t) => !typed.some((x) => x.trim().toLowerCase() === t.toLowerCase()));
  const [busy, setBusy] = useState(false);
  const customRef = useRef<HTMLInputElement>(null);
  const speechRef = useRef<HTMLInputElement>(null);
  const tagRef = useRef<HTMLInputElement>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const target = targetToSave({ before: before?.targetSec, touched, choice, custom });
    if (!target.ok) {
      setTargetError(target.reason);
      customRef.current?.focus();
      return;
    }
    const rate = speechOf(speech, speechCustom);
    if (!rate.ok) {
      setSpeechError(rate.reason);
      speechRef.current?.focus();
      return;
    }
    const tags = cleanTags(typed);
    if (!tags.ok) {
      setTagError(tags.reason);
      tagRef.current?.focus();
      return;
    }
    setBusy(true);
    try {
      if (before === null) {
        const d = await api.createProject(name, {
          category,
          targetSec: target.targetSec,
          speechRate: rate.speechRate,
          voice,
          ...(look === null ? {} : { look }),
          ...(music === null ? {} : { music }),
          tags: tags.tags,
          ...(topic === null ? {} : { topicId: topic.id }),
        });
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
        ...(tags.tags.join(',') !== before.tags.join(',') ? { tags: tags.tags } : {}),
        ...(rate.speechRate !== before.speechRate ? { speechRate: rate.speechRate } : {}),
        ...(voice !== before.voice ? { voice } : {}),
        ...(look !== null && look !== before.look ? { look } : {}),
        ...(music !== null && music !== before.music ? { music } : {}),
      };
      if (Object.keys(patch).length > 0) {
        await api.updateProject(before.id, patch);
        const hasPlan = before.stages.PLAN !== null;
        toast(
          settingsChanged && hasPlan ? '설정을 저장했습니다. 기획 화면에서 바뀐 설정으로 다시 생성할 수 있습니다.' : '설정을 저장했습니다.',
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
      ? '설명과 자료를 보고 Claude가 길이를 정합니다.'
      : `기획의 길이와 구성 초의 합계를 목표의 ±${TARGET_TOLERANCE_PERCENT}% 안으로 맞춥니다.`;
  return (
    <form onSubmit={submit} noValidate>
      <b id="pdlg-title" style={{ fontSize: 15 }}>
        {before === null ? '새 프로젝트' : '프로젝트 설정'}
      </b>
      {topic !== null && <p className="hint">주제 후보의 제목과 메모를 자료 화면의 「설명」에 넣습니다.</p>}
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
      <div className="fld">
        <label className="lab" htmlFor="pdlg-tags">
          태그
        </label>
        <input
          id="pdlg-tags"
          ref={tagRef}
          className="in"
          value={tagText}
          onChange={(e) => {
            setTagText(e.target.value);
            setTagError(null);
          }}
          placeholder="예: 운영체제, 2학기"
          aria-invalid={tagError !== null}
          aria-describedby="pdlg-tags-hint"
        />
        {known.length > 0 && (
          <div className="tagrow" role="group" aria-label="쓰던 태그 추가">
            {known.map((t) => (
              <button
                key={t}
                type="button"
                className="tagchip"
                onClick={() => {
                  setTagText([...typed.map((x) => x.trim()).filter((x) => x !== ''), t].join(', '));
                  setTagError(null);
                }}
              >
                + {t}
              </button>
            ))}
          </div>
        )}
        <p id="pdlg-tags-hint" className={tagError === null ? 'hint' : 'hint bad'} role={tagError === null ? undefined : 'alert'}>
          {tagError ??
            `쉼표로 나눠 ${TAGS_MAX}개까지, 하나에 ${TAG_MAX_CHARS}자까지 적습니다. 프로젝트 목록에서 태그별로 모아 볼 수 있습니다.`}
        </p>
      </div>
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
      <VoicePicker
        voice={voice}
        onChange={setVoice}
        speechRate={heard.ok ? heard.speechRate : null}
        withDefault={before !== null && before.voice === null}
      />
      <fieldset className="fld" disabled={blocked !== null}>
        <legend className="lab">말하기 속도</legend>
        <div className="seg">
          {SPEECH_OPTIONS.map((c) => (
            <label key={c} className="tab opt">
              <input
                type="radio"
                name="pdlg-speech"
                checked={speech === c}
                onChange={() => {
                  setSpeech(c);
                  setSpeechError(null);
                }}
              />
              {speechOptionLabel(c)}
            </label>
          ))}
        </div>
        {speech === 'custom' && (
          <label className="row custom">
            <span>초당</span>
            <input
              ref={speechRef}
              className="in"
              inputMode="decimal"
              value={speechCustom}
              onChange={(e) => {
                setSpeechCustom(e.target.value);
                setSpeechError(null);
              }}
              placeholder="예: 7.5"
              aria-label={`말하기 속도(초당 글자, ${SPEECH_RATE_MIN}~${SPEECH_RATE_MAX})`}
              aria-invalid={speechError !== null}
              aria-describedby="pdlg-speech-hint"
            />
            <span>자</span>
            <span className="hint">
              {SPEECH_RATE_MIN}~{SPEECH_RATE_MAX}, 0.5 단위
            </span>
          </label>
        )}
        <p id="pdlg-speech-hint" className={speechError === null ? 'hint' : 'hint bad'} role={speechError === null ? undefined : 'alert'}>
          {speechError ??
            '공백을 뺀 글자 기준입니다. AI 목소리, 대본의 읽는 시간, 프롬프터에 적용됩니다. 바꾸면 기존 대본의 시간도 다시 계산합니다.'}
        </p>
      </fieldset>
      <StylePicker look={look} music={music} onLook={setLook} onMusic={setMusic} withAuto={before === null} />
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
