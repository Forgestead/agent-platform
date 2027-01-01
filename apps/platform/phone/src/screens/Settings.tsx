import type { DevicePlatform, PushKind } from '@api/mobile.ts';
import { useState } from 'react';

import { count } from '../lib/format.ts';
import { usePoll } from '../lib/poll.ts';
import { disablePush, enablePush, pushBlocked } from '../lib/push.ts';
import { chooseTheme, savedTheme, THEMES } from '../lib/theme.ts';
import { useApp, useHub } from '../ui/hub-context.tsx';
import { Tile } from '../ui/icons.tsx';
import { Act, Badge, Head, Loaded, Note, Section } from '../ui/parts.tsx';
import { Group, Setting, SwitchSetting } from '../ui/settings.tsx';
import { Meter } from '../ui/Usage.tsx';

const PUSH_KINDS: readonly { readonly kind: PushKind; readonly name: string; readonly what: string }[] = [
  { kind: 'confirm', name: '확인할 일', what: '승인, 병합, 실행 확인을 기다릴 때' },
  { kind: 'done', name: '완료한 작업', what: '이슈, 계획, 실험, 영상처럼 큰 작업이 완료되거나 실패했을 때' },
  { kind: 'note', name: '오류와 안내', what: '플랫폼 오류, 예상하지 못한 병합, 루틴 접수 실패' },
];

export function Settings() {
  const { status, platforms, overview, forget } = useApp();
  const devUp = platforms?.some((p) => p.id === 'dev' && p.running) === true;
  const windows = overview?.usage?.windows ?? [];
  return (
    <>
      <Head title="설정" />
      <main>
        <Push />
        <Section title="Claude 사용량">
          <Group>
            {windows.map((w) => (
              <Meter key={w.id} w={w} />
            ))}
            {windows.length === 0 && <Setting name="구독 사용량" what="Claude 작업을 실행하면 표시됩니다." />}
          </Group>
          {devUp && <DevTokens />}
        </Section>
        <ThemePick />
        <Section title="플랫폼">
          <Group>
            {(platforms ?? []).map((p) => (
              <Platform key={p.id} p={p} />
            ))}
            {platforms?.length === 0 && <Setting name="설치한 플랫폼이 없습니다" what="설치는 PC의 「설정」에서 합니다." />}
          </Group>
        </Section>
        <Section title="이 기기">
          <Group>
            <Setting name="이름">
              <span className="muted">{status?.name ?? ''}</span>
            </Setting>
            <Setting
              name="본인 확인"
              what={
                status?.confirmRequired === false
                  ? 'PC의 「모바일」 화면에서 사용하지 않도록 설정했습니다.'
                  : status?.passkey === true
                    ? '승인하거나 작업을 요청할 때 Face ID나 지문으로 확인합니다.'
                    : '처음 승인하거나 작업을 요청할 때 Face ID나 지문을 등록합니다.'
              }
            >
              {status?.confirmRequired === false ? (
                <Badge tone="muted">사용 안 함</Badge>
              ) : status?.passkey === true ? (
                <Badge tone="done">등록됨</Badge>
              ) : (
                <Badge tone="wait">등록 전</Badge>
              )}
            </Setting>
            {overview !== null && (
              <Setting name="Forgestead">
                <span className="muted">{overview.version}</span>
              </Setting>
            )}
          </Group>
          <Act
            kind="danger"
            ask="이 기기의 등록을 해제할까요? 다시 사용하려면 PC에서 코드를 새로 받아야 합니다."
            run={() => Promise.resolve(forget())}
          >
            등록 해제
          </Act>
          <p className="hint">기기를 잃어버렸다면 PC의 「모바일」 화면에서 등록을 해제하세요.</p>
        </Section>
      </main>
    </>
  );
}

function Push() {
  const { hub, status, reload } = useApp();
  const blocked = pushBlocked();
  if (status === null) {
    return null;
  }
  const toggle = async (on: boolean): Promise<string> => {
    await (on ? enablePush(hub, status.pushKey) : disablePush(hub));
    await reload();
    return on ? '이 기기로 알림을 보냅니다.' : '이 기기로 알림을 보내지 않습니다.';
  };
  return (
    <Section title="알림">
      {!status.push && blocked !== null && <Note tone="wait">{blocked}</Note>}
      <Group>
        <SwitchSetting
          name="알림 받기"
          what="잠금 화면에 작업 이름이 표시됩니다. 숨기려면 모바일 설정에서 알림 미리보기를 끄세요."
          on={status.push}
          disabled={!status.push && blocked !== null}
          change={toggle}
        />
        {status.push &&
          PUSH_KINDS.map(({ kind, name, what }) => (
            <SwitchSetting
              key={kind}
              name={name}
              what={what}
              on={!status.pushMuted.includes(kind)}
              change={async (on) => {
                await hub.setPushMuted(on ? status.pushMuted.filter((k) => k !== kind) : [...status.pushMuted, kind]);
                await reload();
              }}
            />
          ))}
        {status.push && (
          <Setting name="테스트 알림" what="알림이 오는지 확인합니다.">
            <Act
              run={async () => {
                await hub.testPush();
                return '테스트 알림을 보냈습니다. 몇 초 뒤에도 보이지 않으면 모바일 설정에서 이 앱의 알림과 집중 모드를 확인하세요.';
              }}
            >
              보내기
            </Act>
          </Setting>
        )}
      </Group>
    </Section>
  );
}

function ThemePick() {
  const [theme, setTheme] = useState(savedTheme);
  return (
    <Section title="테마">
      <div className="segments" role="radiogroup" aria-label="테마">
        {THEMES.map(({ value, label }) => (
          <button
            key={value}
            role="radio"
            aria-checked={theme === value}
            onClick={() => {
              chooseTheme(value);
              setTheme(value);
            }}
          >
            {label}
          </button>
        ))}
      </div>
    </Section>
  );
}

function Platform({ p }: { readonly p: DevicePlatform }) {
  return (
    <Setting icon={<Tile platform={p.id} />} name={p.name} {...(p.version === null ? {} : { what: p.version })}>
      <Badge tone={p.running ? 'done' : 'muted'}>{p.running ? '실행 중' : '중지됨'}</Badge>
    </Setting>
  );
}

interface Totals {
  readonly calls: number;
  readonly in: number;
  readonly out: number;
}
interface UsageView {
  readonly windows: { readonly '5h': Totals; readonly '24h': Totals; readonly '7d': Totals };
  readonly limit: { readonly active: boolean; readonly untilText: string | null };
}

/** 개발 플랫폼이 쓴 토큰(개발만 센다). 한도에 걸리면 접지 않고 알린다 */
function DevTokens() {
  const hub = useHub();
  const usage = usePoll<UsageView>('usage', () => hub.get('dev', '/api/usage'), 60_000);
  return (
    <Loaded from={usage}>
      {(u) => (
        <>
          {u.limit.active && (
            <Note tone="fail">사용량 한도로 중지되었습니다{u.limit.untilText === null ? '' : `(${u.limit.untilText}에 초기화)`}.</Note>
          )}
          <details>
            <summary>개발 플랫폼의 토큰</summary>
            <div className="card">
              <table className="tokens">
                <thead>
                  <tr>
                    <th>기간</th>
                    <th>호출</th>
                    <th>입력</th>
                    <th>출력</th>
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
          </details>
        </>
      )}
    </Loaded>
  );
}
