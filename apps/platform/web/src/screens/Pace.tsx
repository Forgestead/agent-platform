import type { OverviewView } from '@api/overview.ts';
import type { PaceRules } from '@api/pace.ts';

import { api } from '../lib/api.ts';
import { choices, DAILY, DEFAULT_ORDER, FIVE_HOUR, limited, raise, resting } from '../lib/pace.ts';
import { usePolled } from '../lib/use-polled.ts';
import { Waiting } from '../ui/bits.tsx';
import { useAction } from '../ui/use-action.ts';

const EVERY_MS = 10_000;

function usePace() {
  const pace = usePolled(api.pace.view, EVERY_MS);
  const action = useAction(pace.reload);
  const view = pace.value;
  const save = (patch: Partial<PaceRules>): void => {
    if (view !== null) {
      action.run(() => api.pace.set({ ...view.rules, ...patch }));
    }
  };
  return { view, save, busy: action.busy, error: action.error, problem: pace.error };
}

/** 켜져 있지만 배분을 따르지 않는 옛 버전의 플랫폼 */
function deaf(view: OverviewView): string[] {
  return view.platforms.filter((p) => p.status !== null && p.status.hold === undefined).map((p) => p.label);
}

function PauseButton({ paused, busy, onClick }: { readonly paused: boolean; readonly busy: boolean; readonly onClick: () => void }) {
  return (
    <button type="button" className={`btn sm${paused ? ' primary' : ''}`} disabled={busy} onClick={onClick}>
      {paused ? '재개' : '모두 일시정지'}
    </button>
  );
}

/** 홈: 모든 플랫폼의 자동 진행을 한 번에 멈추고, 지금 쉬는 이유를 본다. */
export function PaceCard({ view }: { readonly view: OverviewView }) {
  const { view: pace, save, busy, error } = usePace();
  if (pace === null) {
    return null;
  }
  const { rules } = pace;
  const label = (id: string): string => view.platforms.find((p) => p.id === id)?.label ?? id;
  const rests = resting(pace);
  const old = deaf(view);
  return (
    <section className="card pace">
      <h2>
        자동 진행
        {rules.paused ? <span className="badge warn">일시정지</span> : rests.length > 0 ? <span className="badge">대기 중</span> : null}
        <a href="/settings">설정</a>
      </h2>
      {rules.paused ? (
        <p className="m">새 자동 작업을 시작하지 않습니다. 실행 중인 작업은 끝까지 진행합니다.</p>
      ) : rests.length > 0 ? (
        rests.map((r) => (
          <p key={r.text} className="m">
            <b>{r.ids.map(label).join(', ')}</b> {r.text}
          </p>
        ))
      ) : (
        <p className="m">
          {limited(rules)
            ? '정해 둔 사용량과 순서 안에서 진행합니다.'
            : '플랫폼마다 정한 대로 진행합니다. 사용량 한도와 순서는 설정에서 정합니다.'}
        </p>
      )}
      {old.length > 0 && (rules.paused || limited(rules)) ? (
        <p className="m">{old.join(', ')} 플랫폼은 새 버전으로 업데이트해야 적용됩니다.</p>
      ) : null}
      <PauseButton paused={rules.paused} busy={busy} onClick={() => save({ paused: !rules.paused })} />
      {error === null ? null : <p className="err-text">{error}</p>}
    </section>
  );
}

/** 설정: 사용량 한도와 플랫폼 순서. 고르면 바로 적용한다. */
export function PaceSettings({ view }: { readonly view: OverviewView }) {
  const { view: pace, save, busy, error, problem } = usePace();
  if (pace === null) {
    return <Waiting title="자동 진행" error={problem} />;
  }
  const { rules, today } = pace;
  return (
    <section className="card">
      <h2>
        자동 진행
        {rules.paused ? <span className="badge warn">일시정지</span> : null}
      </h2>
      <p className="m">사용자가 직접 시작한 작업과 이미 실행 중인 작업에는 적용되지 않습니다.</p>
      <dl className="facts">
        <dt>전체</dt>
        <dd>
          <PauseButton paused={rules.paused} busy={busy} onClick={() => save({ paused: !rules.paused })} />
        </dd>
        <dt>5시간 사용량</dt>
        <dd>
          <Limit
            label="5시간 사용량"
            value={rules.fiveHour}
            list={FIVE_HOUR}
            text={(n) => `${n}%까지`}
            busy={busy}
            onChange={(fiveHour) => save({ fiveHour })}
          />
        </dd>
        <dt>하루 사용량</dt>
        <dd>
          <Limit
            label="하루 사용량"
            value={rules.daily}
            list={DAILY}
            text={(n) => `주간 한도의 ${n}%까지`}
            busy={busy}
            onChange={(daily) => save({ daily })}
          />
          {today === null ? null : <span className="m">오늘 {Math.round(today)}% 사용</span>}
        </dd>
        <dt>플랫폼 순서</dt>
        <dd className="order">
          <span className="seg" role="radiogroup" aria-label="플랫폼 순서">
            {[null, rules.order ?? DEFAULT_ORDER].map((order) => (
              <button
                key={String(order === null)}
                type="button"
                role="radio"
                aria-checked={(rules.order === null) === (order === null)}
                className={`tab ${(rules.order === null) === (order === null) ? 'sel' : ''}`}
                disabled={busy}
                onClick={() => save({ order })}
              >
                {order === null ? '함께 진행' : '순서대로'}
              </button>
            ))}
          </span>
          {rules.order === null ? null : (
            <ol>
              {rules.order.map((id, i) => {
                const label = view.platforms.find((p) => p.id === id)?.label ?? id;
                return (
                  <li key={id}>
                    <b>{label}</b>
                    {i === 0 ? null : (
                      <button
                        type="button"
                        className="btn sm"
                        aria-label={`${label} 순서 올리기`}
                        disabled={busy}
                        onClick={() => save({ order: raise(rules.order!, id) })}
                      >
                        올리기
                      </button>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
        </dd>
      </dl>
      <p className="m">
        사용량은 Claude 계정 전체의 값이라 플랫폼 밖에서 쓴 것도 포함하며, 최대 10분 늦게 반영됩니다. 「순서대로」를 선택하면 앞선 플랫폼에
        Claude 작업이 없을 때만 다음 플랫폼이 새 자동 작업을 시작합니다.
      </p>
      {error === null ? null : <p className="err-text">{error}</p>}
    </section>
  );
}

interface LimitProps {
  readonly label: string;
  readonly value: number | null;
  readonly list: readonly number[];
  readonly text: (n: number) => string;
  readonly busy: boolean;
  readonly onChange: (value: number | null) => void;
}

function Limit({ label, value, list, text, busy, onChange }: LimitProps) {
  return (
    <select
      aria-label={label}
      value={value ?? ''}
      disabled={busy}
      onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}
    >
      <option value="">제한 없음</option>
      {choices(list, value).map((n) => (
        <option key={n} value={n}>
          {text(n)}
        </option>
      ))}
    </select>
  );
}
