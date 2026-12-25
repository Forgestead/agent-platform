import './plan.css';

import type { PlanList, PlanView } from '@api/plan.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { useEffect, useRef, useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { useEvery } from '../../lib/awake.tsx';
import { useRefresh } from '../../lib/changes.ts';
import { ago } from '../../lib/format.ts';
import type { ScreenProps } from '../../shell/screen-views.tsx';
import { shell } from '../../shell/shell.ts';
import { ListTree } from '../../ui/icons.tsx';
import { PlanTabs } from '../../ui/PlanTabs.tsx';
import { SplitBody } from '../../ui/SplitBody.tsx';
import { toast } from '../../ui/toast.tsx';
import { Detail } from './Detail.tsx';
import { PLAN_BADGE, planId, progressLine } from './view.ts';

/**
 * 계획 화면: 왼쪽 새 목표와 계획 목록, 오른쪽 고른 계획(주소 `#p=<id>`).
 * 목표를 적으면 저장소를 조사해 이슈로 나누고, 승인하면 이슈 에이전트가 순서대로 진행한다.
 */
const SCREEN = 'plan';
const POLL_MS = 10_000;

export function Plan({ hash }: ScreenProps) {
  const [list, setList] = useState<PlanList | null>(null);
  const [sel, setSel] = useState<number | null>(() => planId(hash));
  const selRef = useRef(sel);
  const [plan, setPlan] = useState<PlanView | null>(null);
  const [missing, setMissing] = useState(false);

  const loadPlan = async () => {
    const id = selRef.current;
    if (id === null) {
      return;
    }
    try {
      const p = await api.plans.view(id);
      if (selRef.current === id) {
        setPlan(p);
        setMissing(p === null);
      }
    } catch {
      // 다음 주기에 다시
    }
  };
  const select = (id: number) => {
    if (selRef.current !== id) {
      selRef.current = id;
      setSel(id);
      setPlan(null);
      setMissing(false);
      shell.setHash(SCREEN, `#p=${id}`);
    }
    void loadPlan();
  };
  const load = async () => {
    try {
      const l = await api.plans.list();
      setList(l);
      const first = l.plans[0];
      if (selRef.current === null && first !== undefined) {
        select(first.id);
        return;
      }
    } catch {
      // 다음 주기에 다시
    }
    await loadPlan();
  };
  useEvery(load, POLL_MS);
  useRefresh(['projects'], load);
  useEffect(() => {
    const id = planId(hash);
    if (id !== null && id !== selRef.current) {
      select(id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 주소가 바뀔 때만
  }, [hash]);

  return (
    <>
      <PlanTabs active="plan" />
      <SplitBody storageKey={SCREEN} def={360} className="scr-plan">
        <aside className="panel-card sidebar">
          <GoalForm
            list={list}
            onCreated={async (id) => {
              select(id);
              await load();
            }}
          />
          <div className="sec">
            <span>
              계획
              <span className="n">{list?.plans.length ?? 0}</span>
            </span>
          </div>
          <div className="plist" id="planList">
            {list === null ? (
              <div className="skel" />
            ) : list.plans.length === 0 ? (
              <div className="md-empty">아직 계획이 없습니다.</div>
            ) : (
              list.plans.map((p) => {
                const [cls, label] = PLAN_BADGE[p.state];
                return (
                  <button key={p.id} type="button" className={`pitem ${p.id === sel ? 'sel' : ''}`} onClick={() => select(p.id)}>
                    <span className="r1">
                      <span className="pr">{p.project}</span>
                      <span className={`badge ${cls}`}>{label}</span>
                    </span>
                    <span className="q">{p.title}</span>
                    <span className="r3">{[progressLine(p), ago(p.updatedAt)].filter((x) => x !== '').join(' · ')}</span>
                  </button>
                );
              })
            )}
          </div>
        </aside>
        <main className="panel-card content">
          {plan !== null ? (
            <Detail key={plan.id} plan={plan} reload={load} />
          ) : sel !== null && !missing ? (
            <div className="skel" />
          ) : (
            <div className="empty">
              <div className="art">
                <ListTree size={30} />
              </div>
              <h3>{missing ? `계획 #${sel}을 찾을 수 없습니다` : '목표를 입력하면 계획을 만듭니다'}</h3>
              <p>저장소를 조사해 목표를 이슈로 나눕니다. 승인하면 이슈 에이전트가 앞에서부터 하나씩 진행합니다.</p>
            </div>
          )}
        </main>
      </SplitBody>
    </>
  );
}

function GoalForm({ list, onCreated }: { readonly list: PlanList | null; readonly onCreated: (id: number) => Promise<void> }) {
  const [picked, setPicked] = useState('');
  const [goal, setGoal] = useState('');
  const [busy, setBusy] = useState(false);
  const projects = list?.projects ?? [];
  const project = projects.includes(picked) ? picked : (projects[0] ?? '');

  if (list !== null && (!list.enabled || projects.length === 0)) {
    return (
      <div className="callout info">
        <span>
          {list.enabled ? '대상 프로젝트를 추가하면 계획을 만들 수 있습니다.' : 'GitHub를 연결하면 계획을 만들 수 있습니다.'}{' '}
          <a href={appUrl(list.enabled ? '/settings#s=projects' : '/settings#s=github')}>설정 열기</a>
        </span>
      </div>
    );
  }
  const submit = async () => {
    setBusy(true);
    try {
      const r = await api.plans.create(project, goal);
      toast(r.result, r.ok ? 'ok' : 'err');
      if (r.ok) {
        setGoal('');
        await onCreated(r.id);
      }
    } catch (e) {
      toast(`요청 실패: ${errorText(e)}`, 'err');
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="goal"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <select className="in" aria-label="프로젝트" value={project} onChange={(e) => setPicked(e.target.value)}>
        {projects.map((p) => (
          <option key={p} value={p}>
            {p}
          </option>
        ))}
      </select>
      <textarea
        className="in"
        id="goalIn"
        aria-label="목표"
        rows={4}
        value={goal}
        placeholder="이루고 싶은 목표를 입력하세요. 예) 주문 목록에 기간 검색과 엑셀 다운로드 추가"
        onChange={(e) => setGoal(e.target.value)}
      />
      <button className="btn primary" type="submit" disabled={busy || project === '' || goal.trim() === ''}>
        이슈로 나누기
      </button>
    </form>
  );
}
