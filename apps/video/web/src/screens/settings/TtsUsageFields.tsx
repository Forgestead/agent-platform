import type { TtsUsagePatch, TtsUsageView } from '@api/tts.ts';
import { useEffect, useState } from 'react';

import { api } from '../../lib/api.ts';
import { useLoad } from '../../lib/use-load.ts';
import { confirmAsk } from '../../ui/confirm.tsx';
import { toast, toastError } from '../../ui/toast.tsx';

const BILLING_REPORTS = 'https://console.cloud.google.com/billing/reports';

const n = (value: number) => value.toLocaleString('ko-KR');

/** 넣은 글자 수. 쉼표는 넣어도 된다. 숫자가 아니면 null. */
function parseChars(text: string): number | null {
  const digits = text.replace(/[,\s]/g, '');
  return /^\d{1,9}$/.test(digits) ? Number(digits) : null;
}

/** AI 목소리의 이번 달 글자 수, 월 한도, Google 보고서 값으로 맞추기. */
export function TtsUsageFields() {
  const usage = useLoad(
    'tts-usage',
    () => api.ttsUsage(),
    (e) => e.type === 'job',
  );
  const save = async (patch: TtsUsagePatch, done: string): Promise<boolean> => {
    try {
      await api.saveTtsUsage(patch);
      toast(done, 'ok');
      usage.reload();
      return true;
    } catch (e) {
      toastError(e);
      return false;
    }
  };
  if (usage.error !== null) {
    return <div className="callout err">{usage.error}</div>;
  }
  return usage.data === null ? null : <Fields view={usage.data} save={save} />;
}

function Fields({ view, save }: { readonly view: TtsUsageView; readonly save: (patch: TtsUsagePatch, done: string) => Promise<boolean> }) {
  const { label, freeChars, limitChars, defaultLimitChars, usedChars, resetsAt } = view;
  const [limit, setLimit] = useState(n(limitChars));
  const [reported, setReported] = useState('');
  useEffect(() => setLimit(n(limitChars)), [limitChars]);
  const nextLimit = parseChars(limit);
  const nextReported = parseChars(reported);
  const full = usedChars >= limitChars;
  const reset = new Date(resetsAt).toLocaleString('ko-KR', { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });

  const saveLimit = async (value: number) => {
    if (
      value > freeChars &&
      !(await confirmAsk(
        '무료 한도보다 크게 설정할까요?',
        `${label} 목소리의 무료 한도는 매달 ${n(freeChars)}자입니다. 넘은 만큼 Google에서 요금을 청구합니다.`,
        '설정',
      ))
    ) {
      return;
    }
    await save({ limit: value }, '월 한도를 저장했습니다.');
  };

  return (
    <>
      <div className="fld">
        <span className="set-label">이번 달 사용량</span>
        <div className="meter tts-meter">
          <span className="mn">{label}</span>
          <div className="mt">
            <i
              className={full ? 'over' : ''}
              style={{ width: `${limitChars === 0 ? 100 : Math.min(100, (usedChars / limitChars) * 100)}%` }}
            />
          </div>
          <span className="mv">
            {n(usedChars)} / {n(limitChars)}자
          </span>
        </div>
        <span className="hint">
          {freeChars === 0
            ? `${view.voice} 목소리는 무료 한도를 확인할 수 없어, 월 한도를 정하기 전에는 사용하지 않습니다.`
            : `${label} 목소리는 매달 ${n(freeChars)}자까지 무료입니다. 월 한도를 넘게 되면 목소리를 만들지 않고 작업을 실패로 알립니다.`}{' '}
          {reset}에 초기화됩니다.
        </span>
      </div>
      <div className="fld">
        <label className="set-label" htmlFor="tts-limit">
          월 한도(글자 수)
        </label>
        <div className="row set-row">
          <input id="tts-limit" className="in" inputMode="numeric" value={limit} onChange={(e) => setLimit(e.target.value)} />
          <button
            className="btn sm primary"
            disabled={nextLimit === null || nextLimit === limitChars}
            onClick={() => nextLimit !== null && void saveLimit(nextLimit)}
          >
            저장
          </button>
          {limitChars !== defaultLimitChars && (
            <button className="btn sm" onClick={() => void save({ limit: null }, '월 한도를 기본값으로 바꿨습니다.')}>
              기본값({n(defaultLimitChars)}자)
            </button>
          )}
        </div>
      </div>
      <div className="fld">
        <label className="set-label" htmlFor="tts-reported">
          Google 보고서의 이번 달 사용량
        </label>
        <div className="row set-row">
          <input
            id="tts-reported"
            className="in"
            inputMode="numeric"
            value={reported}
            placeholder="예: 120,000"
            onChange={(e) => setReported(e.target.value)}
          />
          <button
            className="btn sm primary"
            disabled={nextReported === null}
            onClick={() =>
              nextReported !== null &&
              void save({ reported: nextReported }, '사용량을 맞췄습니다.').then((ok) => {
                if (ok) {
                  setReported('');
                }
              })
            }
          >
            맞추기
          </button>
        </div>
        <span className="hint">
          다른 곳에서도 같은 Google 계정을 쓰면{' '}
          <a href={BILLING_REPORTS} target="_blank" rel="noopener noreferrer">
            결제 보고서
          </a>
          에서 이번 달을 SKU별로 묶어 보고, 이 목소리의 사용량을 넣으세요. 보고서는 늦게 반영되므로 여기서 센 것보다 작은 값은 적용하지
          않습니다.
        </span>
      </div>
    </>
  );
}
