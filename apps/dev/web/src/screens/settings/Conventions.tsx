import type { ConventionDraftView } from '@api/settings.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { useCallback, useEffect, useState } from 'react';

import { api } from '../../lib/api.ts';
import { toast } from '../../ui/toast.tsx';

const POLL_MS = 5_000;
/** 서버의 `CONVENTIONS_MAX` 와 같다. */
const MAX = 6_000;

/** 프로젝트 설정의 「코드 관례」 줄: 조사가 만든 초안을 불러와 고친다. 저장은 설정 창의 「저장」이 한다. */
export function Conventions({
  path,
  value,
  disabled,
  onChange,
}: {
  readonly path: string;
  readonly value: string;
  readonly disabled: boolean;
  readonly onChange: (text: string) => void;
}) {
  const [draft, setDraft] = useState<ConventionDraftView | null>(null);
  const [asking, setAsking] = useState(false);
  const running = draft?.state === 'running';

  const load = useCallback(async () => {
    try {
      setDraft(await api.projectSettings.conventions(path));
    } catch {
      // 다음 확인 때 다시 본다
    }
  }, [path]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (!running) {
      return;
    }
    const timer = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(timer);
  }, [running, load]);

  const start = async () => {
    setAsking(true);
    try {
      const r = await api.projectSettings.draftConventions(path);
      toast(r.result, r.ok ? 'ok' : 'err');
    } catch {
      toast('초안 만들기를 요청하지 못했습니다', 'err');
    }
    setAsking(false);
    void load();
  };
  const fill = (text: string) => {
    if (value.trim() === '' || confirm('입력한 코드 관례를 초안으로 바꿀까요?')) {
      onChange(text);
    }
  };

  const text = draft?.state === 'done' ? draft.text : null;
  const drafted = draft !== null && draft.state !== 'none';
  return (
    <>
      <label htmlFor="psConv">코드 관례</label>
      <div className="psConv">
        <textarea
          id="psConv"
          className="in"
          rows={value === '' ? 3 : 12}
          spellCheck={false}
          value={value}
          placeholder={'새 코드가 지킬 규칙을 한 줄에 하나씩\n- 업무 오류는 BusinessException으로 던진다'}
          onChange={(e) => onChange(e.target.value)}
        />
        <div className="psGate">
          <button type="button" className="btn sm" id="psConvDraft" disabled={disabled || asking || running} onClick={() => void start()}>
            {running ? '초안 만드는 중' : drafted ? '초안 다시 만들기' : '초안 만들기'}
          </button>
          {text !== null ? (
            <button type="button" className="btn sm" id="psConvFill" disabled={disabled} onClick={() => fill(text)}>
              초안 불러오기
            </button>
          ) : null}
          {draft !== null && draft.jobId !== null ? <a href={appUrl(`/research#r=${draft.jobId}`)}>조사 보기</a> : null}
          <span className={`hint${value.length > MAX ? ' pserr' : ''}`} id="psConvChars">
            {value.length.toLocaleString()} / {MAX.toLocaleString()}자
          </span>
        </div>
        {draft?.state === 'failed' ? <div className="hint pserr">초안을 만들지 못했습니다: {draft.error ?? '알 수 없는 오류'}</div> : null}
      </div>
      <span className="hint">
        이슈의 분석·수정·검증에서 항상 따르고, 어긴 변경은 다시 고치게 합니다 · 초안은 조사가 저장소를 읽어 만들며 Claude 사용량이 듭니다 ·
        초안은 내용을 확인하고 저장해야 적용됩니다 · 구성 묶음에 싣지 않습니다
      </span>
    </>
  );
}
