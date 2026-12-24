import type { PushKind } from '@api/mobile.ts';

import { count } from '../lib/format.ts';
import { usePoll } from '../lib/poll.ts';
import { disablePush, enablePush, pushBlocked } from '../lib/push.ts';
import { useApp, useHub } from '../ui/hub-context.tsx';
import { Act, Head, Loaded, Note, Section } from '../ui/parts.tsx';

const PUSH_KINDS: readonly { readonly kind: PushKind; readonly name: string; readonly what: string }[] = [
  { kind: 'confirm', name: '확인할 일', what: '승인, 병합, 실행 확인을 기다릴 때' },
  { kind: 'done', name: '끝난 작업', what: '이슈, 질의, 작업 공간, 연구, 영상이 끝나거나 실패했을 때' },
  { kind: 'note', name: '오류와 안내', what: '플랫폼 오류, Claude 사용량 한도, 설정 변경' },
];

export function Settings() {
  const { hub, status, platforms, reload, forget } = useApp();
  const blocked = pushBlocked();
  return (
    <>
      <Head title="설정" />
      <main>
        <Section title="알림">
          {status === null ? null : status.push ? (
            <>
              <p>이 기기로 알립니다. 잠금 화면에는 건수만 보입니다.</p>
              {PUSH_KINDS.map(({ kind, name, what }) => {
                const off = status.pushMuted.includes(kind);
                return (
                  <div className="setting" key={kind}>
                    <span>
                      {name}
                      <span className="muted">{what}</span>
                    </span>
                    <Act
                      run={async () => {
                        await hub.setPushMuted(off ? status.pushMuted.filter((k) => k !== kind) : [...status.pushMuted, kind]);
                        await reload();
                      }}
                    >
                      {off ? '켜기' : '끄기'}
                    </Act>
                  </div>
                );
              })}
              <Act
                run={async () => {
                  await hub.testPush();
                  return '테스트 알림을 보냈습니다. 몇 초 뒤에도 보이지 않으면 모바일 설정에서 이 앱의 알림과 집중 모드를 확인하세요.';
                }}
              >
                테스트 알림 보내기
              </Act>
              <Act
                run={async () => {
                  await disablePush(hub);
                  await reload();
                  return '알림을 껐습니다.';
                }}
              >
                알림 모두 끄기
              </Act>
            </>
          ) : blocked !== null ? (
            <Note tone="wait">{blocked}</Note>
          ) : (
            <>
              <p>확인할 일이 생기거나 작업이 끝나면 알려 줍니다. 잠금 화면에는 건수만 보입니다.</p>
              <Act
                kind="main"
                run={async () => {
                  await enablePush(hub, status.pushKey);
                  await reload();
                  return '알림을 켰습니다.';
                }}
              >
                알림 켜기
              </Act>
            </>
          )}
        </Section>
        {platforms?.some((p) => p.id === 'dev' && p.running) === true && <Usage />}
        <Section title="본인 확인">
          <p>
            {status?.confirmRequired === false
              ? 'PC의 「모바일 연동」 화면에서 본인 확인을 꺼 두었습니다.'
              : status?.passkey === true
                ? '등록했습니다. 승인하거나 일을 시킬 때 Face ID나 지문을 묻습니다.'
                : '처음 승인하거나 일을 시킬 때 등록합니다.'}
          </p>
        </Section>
        <Section title="이 기기">
          <p>{status?.name ?? ''}</p>
          <p className="muted">
            플랫폼: {(platforms ?? []).map((p) => `${p.name} ${p.running ? (p.version ?? '켜짐') : '꺼짐'}`).join(', ') || '없음'}
          </p>
          <Act
            kind="danger"
            ask="이 기기의 등록을 해제할까요? 다시 쓰려면 PC에서 코드를 새로 받아야 합니다."
            run={() => Promise.resolve(forget())}
          >
            이 기기에서 등록 해제
          </Act>
          <p className="muted">잃어버린 모바일은 PC의 「모바일 연동」 화면에서 해제하세요.</p>
        </Section>
      </main>
    </>
  );
}

interface Totals {
  readonly calls: number;
  readonly in: number;
  readonly out: number;
}
interface PlanWindow {
  readonly percent: number;
  readonly resetsAtText: string | null;
}
interface UsageView {
  readonly windows: { readonly '5h': Totals; readonly '24h': Totals; readonly '7d': Totals };
  readonly byModel24h: readonly (Totals & { readonly model: string })[];
  readonly limit: { readonly active: boolean; readonly untilText: string | null };
  readonly plan: { readonly fiveHour: PlanWindow; readonly sevenDay: PlanWindow | null; readonly stale?: boolean } | null;
  readonly planError: string | null;
}

/** Claude 사용량. 구독 사용률은 PC 의 계정 전체, 토큰은 개발 플랫폼이 쓴 것이다. */
function Usage() {
  const hub = useHub();
  const usage = usePoll<UsageView>('usage', () => hub.get('dev', '/api/usage'), 60_000);
  return (
    <Section title="Claude 사용량">
      <Loaded from={usage}>
        {(u) => (
          <>
            {u.limit.active && (
              <Note tone="fail">한도에 걸려 멈춰 있습니다{u.limit.untilText === null ? '' : `(${u.limit.untilText}에 초기화)`}.</Note>
            )}
            {u.plan !== null ? (
              <>
                <Meter name="5시간" w={u.plan.fiveHour} />
                {u.plan.sevenDay !== null && <Meter name="7일" w={u.plan.sevenDay} />}
                {u.plan.stale === true && <p className="muted">방금 값이 아닌 이전 값입니다.</p>}
              </>
            ) : (
              <p className="muted">{u.planError ?? '구독 사용률을 아직 불러오지 못했습니다.'}</p>
            )}
            <div className="table">
              <table>
                <thead>
                  <tr>
                    <th>개발 플랫폼</th>
                    <th>호출</th>
                    <th>입력 토큰</th>
                    <th>출력 토큰</th>
                  </tr>
                </thead>
                <tbody>
                  {(
                    [
                      ['5시간', u.windows['5h']],
                      ['24시간', u.windows['24h']],
                      ['7일', u.windows['7d']],
                    ] as const
                  ).map(([name, t]) => (
                    <tr key={name}>
                      <th>{name}</th>
                      <td>{t.calls.toLocaleString('ko-KR')}</td>
                      <td>{count(t.in)}</td>
                      <td>{count(t.out)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Loaded>
    </Section>
  );
}

function Meter({ name, w }: { readonly name: string; readonly w: PlanWindow }) {
  const percent = Math.min(100, Math.max(0, Math.round(w.percent)));
  return (
    <div className="meter">
      <span>
        {name} 구독 사용률 <b>{percent}%</b>
      </span>
      {w.resetsAtText !== null && <span className="muted">{w.resetsAtText} 초기화</span>}
      <div className="meter-bar" role="img" aria-label={`${name} ${percent}%`}>
        <i className={percent >= 90 ? 'high' : ''} style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}
