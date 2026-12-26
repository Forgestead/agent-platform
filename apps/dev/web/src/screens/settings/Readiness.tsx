import type { AutomationReadiness, IssueAutomationView, ReadinessCount } from '@api/settings.ts';
import { useCallback, useEffect, useState } from 'react';

import { api } from '../../lib/api.ts';
import { useOnShow } from '../../lib/changes.ts';
import { STACK_NAMES } from './SkillsCard.tsx';

/** 묶음 하나의 기록 한 줄. */
export function readinessText(c: ReadinessCount, needed: number, known: boolean): string {
  if (c.total === 0) {
    return '기록 없음';
  }
  const changed = c.total - c.asIs;
  if (changed > 0) {
    return `최근 ${c.total}건 중 ${changed}건은 그대로 넘기지 않음`;
  }
  if (c.total < needed) {
    return `${c.total}건 모두 그대로 넘김 · ${needed - c.total}건 더 필요`;
  }
  return `최근 ${c.total}건 모두 그대로 넘김${known ? '' : ' · 스택을 찾지 못해 추천하지 않음'}`;
}

/** 설정 하나의 추천. 설정은 모든 프로젝트에 함께 적용되므로 기준을 넘지 못한 묶음이 있으면 추천하지 않는다. */
export function readinessAdvice(name: string, on: boolean, ready: boolean): string {
  if (on) {
    return `${name}: 이미 켜져 있습니다.`;
  }
  return ready ? `${name}: 켜는 것을 추천합니다.` : `${name}: 아직 추천하지 않습니다.`;
}

/** 「자동화 추천」: 사람이 한 확인의 기록으로 설계 확인 자동과 자동 병합을 켜도 될지 보여 준다. 켜는 것은 위의 칸에서 사람이 한다. */
export function Readiness({ info }: { readonly info: IssueAutomationView | null }) {
  const [view, setView] = useState<AutomationReadiness | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    try {
      setView(await api.automationReadiness());
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  useOnShow(load);

  return (
    <div className="amSec" id="readySec">
      <h3 className="autoSub">자동화 추천</h3>
      {failed ? <div className="hint">추천을 불러오지 못했습니다. 페이지를 새로고침해 주세요.</div> : null}
      {view === null || info === null ? null : (
        <>
          <div className="hint">
            자동이었다면 묻지 않고 넘겼을 설계안과 PR을 직접 확인했을 때 그대로 넘겼는지 봅니다. 스택마다 최근 {view.needed}건이 모두
            그대로면 추천합니다(최근 {view.days}일). 두 설정은 모든 프로젝트에 함께 적용되므로 기준을 넘지 못한 스택이 하나라도 있으면
            추천하지 않습니다. 자동 병합의 기록은 「관찰」일 때 쌓입니다.
          </div>
          {view.groups.length === 0 ? (
            <div className="rdRow" id="readyEmpty">
              아직 기록이 없습니다. 이슈 에이전트의 설계안을 승인하거나 PR을 병합하면 쌓입니다.
            </div>
          ) : (
            <>
              <div className="rdRow" id="readyAdvice">
                <div>
                  <b>{readinessAdvice('설계 확인 자동', info.autoDesign, view.design)}</b>
                </div>
                <div>
                  <b>{readinessAdvice('자동 병합', info.autoMerge === 'on', view.merge)}</b>
                </div>
              </div>
              {view.groups.map((g) => {
                const known = g.stacks.length > 0;
                return (
                  <div className="rdRow" key={g.stacks.join(',')} data-stacks={g.stacks.join(',')}>
                    <b>{known ? g.stacks.map((s) => STACK_NAMES[s] ?? s).join(' · ') : '스택을 찾지 못한 프로젝트'}</b>
                    <div className="hint">{g.projects.join(', ')}</div>
                    <div>설계안: {readinessText(g.design, view.needed, known)}</div>
                    <div>PR 병합: {readinessText(g.merge, view.needed, known)}</div>
                  </div>
                );
              })}
            </>
          )}
        </>
      )}
    </div>
  );
}
