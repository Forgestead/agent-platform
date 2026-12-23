import { itemFields } from '@api/item-fields.ts';
import { type ProjectScreen, screenPath } from '@api/screens.ts';
import { type PlanData, type ScenesData, type ScriptData, STAGE_LABELS, type StageName } from '@api/stage-data.ts';
import type { JobView, ProjectDetail, StageView, VersionView } from '@api/types.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';

import { api } from '../lib/api.ts';
import { elapsed } from '../lib/format.ts';
import { onLink } from '../lib/router.ts';
import { aboutProject, useLoad } from '../lib/use-load.ts';
import { PlanBody } from '../screens/plan/PlanBody.tsx';
import { SettingsNotice } from '../screens/plan/SettingsNotice.tsx';
import { ScenesBody } from '../screens/scenes/ScenesBody.tsx';
import { ScriptBody } from '../screens/script/ScriptBody.tsx';
import { drawer } from '../shell/drawer-store.ts';
import { ProjectSettingsBar } from '../shell/ProjectSettings.tsx';
import { SCREEN_ICONS } from '../ui/icons.tsx';
import { toast, toastError } from '../ui/toast.tsx';
import { RemovedItems } from './Compare.tsx';
import { jobNoticeOf } from './job-notice.ts';
import { Questions } from './Questions.tsx';
import { type Review, ReviewContext } from './review-context.tsx';
import { ReviewBar } from './ReviewBar.tsx';

const STAGE_OF: Readonly<Record<Exclude<ProjectScreen, 'materials' | 'finish' | 'lecture'>, StageName>> = {
  plan: 'PLAN',
  script: 'SCRIPT',
  scenes: 'SCENES',
};
const UPSTREAM: Readonly<Record<StageName, ProjectScreen>> = { PLAN: 'materials', SCRIPT: 'plan', SCENES: 'script' };
const SUBTITLES: Readonly<Record<StageName, string>> = {
  PLAN: '제목, 대상, 목표, 길이, 말투, 핵심 메시지, 구성(초와 쓸 자료)',
  SCRIPT: '구성마다 내레이션과 화면 글, 읽는 시간(프로젝트의 말하기 속도)',
  SCENES: '장면마다 화면 설명, 내레이션, 자료 출처, 촬영/화면 종류',
};

/** ③ 기획 ④ 대본 ⑤ 장면 공통: 검토 막대 + 「확인할 것」 + 단계 본문. 판이 없으면 만들기 안내. */
export function StageScreen({
  detail,
  screen,
}: {
  readonly detail: ProjectDetail;
  readonly screen: Exclude<ProjectScreen, 'materials' | 'finish' | 'lecture'>;
}) {
  const stage = STAGE_OF[screen];
  const projectId = detail.project.id;
  const view = useLoad(`stage:${projectId}:${stage}`, () => api.stage(projectId, stage), aboutProject(projectId));
  const v = view.data;
  const [selected, setSelected] = useState<number | null>(null);
  const lastCurrent = useRef<number | null>(null);
  // 새 판이 나오면 현재 판을 보던 사람은 새 판으로 옮긴다(지난 판을 골라 보던 중이면 그대로)
  useEffect(() => {
    if (v === null) {
      return;
    }
    if (selected === null || selected === lastCurrent.current || !v.versions.some((x) => x.id === selected)) {
      setSelected(v.currentId);
    }
    lastCurrent.current = v.currentId;
  }, [v, selected]);
  const assetNames = useMemo(() => new Map(detail.materials.map((m) => [m.id, m.file])), [detail.materials]);

  const Icon = SCREEN_ICONS[screen];
  const head = (
    <div className="head">
      <h1>{STAGE_LABELS[stage]}</h1>
      <span className="sub">{SUBTITLES[stage]}</span>
      <span className="sp" />
      <ProjectSettingsBar project={detail.project} />
    </div>
  );
  if (v === null) {
    return (
      <>
        {head}
        {view.error !== null ? (
          <div className="callout err">{view.error}</div>
        ) : (
          <div className="card">
            <div className="skel" style={{ width: '45%' }} />
          </div>
        )}
      </>
    );
  }
  const version = v.versions.find((x) => x.id === selected) ?? v.versions.find((x) => x.id === v.currentId) ?? null;
  const review = version === null ? null : reviewOf(v, version, assetNames);
  return (
    <>
      {head}
      {version === null ? (
        <EmptyStage view={v} icon={<Icon />} />
      ) : (
        <>
          <ReviewBar key={version.id} view={v} version={version} onSelect={setSelected} />
          <JobNotice view={v} version={version} />
          {stage === 'SCENES' && version.id === v.currentId && version.status === 'APPROVED' && (
            <div className="callout info">
              <span style={{ flex: 1 }}>장면을 승인했습니다. 마무리 화면에 요약과 내보내기, 촬영 준비 목록이 있습니다.</span>
              <a className="btn sm primary" href={appUrl(screenPath({ screen: 'finish', projectId }))} onClick={onLink}>
                마무리 보기
              </a>
            </div>
          )}
          <SettingsNotice project={detail.project} view={v} version={version} />
          <Questions projectId={projectId} questions={v.questions} />
          <ReviewContext.Provider value={review}>
            <Body stage={stage} version={version} view={v} />
            <RemovedItems />
          </ReviewContext.Provider>
        </>
      )}
    </>
  );
}

function reviewOf(v: StageView, version: VersionView, assetNames: ReadonlyMap<number, string>): Review {
  const editable = version.id === v.currentId && v.actions.feedback === null;
  // 비교하는 앞 판은 검토 막대의 「N판 대비」와 같다(판 번호로 찾는다)
  const before = version.diff.fromVersion === null ? undefined : v.versions.find((x) => x.version === version.diff.fromVersion);
  return {
    projectId: v.projectId,
    version,
    editable,
    diff: version.diff,
    assetNames,
    fields: itemFields(v.stage, version.data),
    beforeFields: before === undefined ? null : itemFields(v.stage, before.data),
  };
}

function Body({ stage, version, view }: { readonly stage: StageName; readonly version: VersionView; readonly view: StageView }) {
  if (stage === 'PLAN') {
    return <PlanBody data={version.data as PlanData} />;
  }
  if (stage === 'SCRIPT') {
    return <ScriptBody data={version.data as ScriptData} plan={(view.upstream.plan?.data as PlanData | undefined) ?? null} />;
  }
  return <ScenesBody data={version.data as ScenesData} script={(view.upstream.script?.data as ScriptData | undefined) ?? null} />;
}

/** 판이 아직 없다: 도는 중이면 진행, 시작할 수 있으면 만들기, 못 하면 이유와 앞 단계로 가는 길. */
function EmptyStage({ view, icon }: { readonly view: StageView; readonly icon: ReactNode }) {
  const label = STAGE_LABELS[view.stage];
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      await api.run(view.projectId, view.stage);
      toast(`${label}을 만들기 시작했습니다.`, 'ok');
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  const failed = view.activeJob === null && view.lastJob?.status === 'FAILED' ? view.lastJob : null;
  const askedOnly = view.activeJob === null && view.lastJob?.status === 'DONE' && view.questions.some((q) => q.status === 'OPEN');
  return (
    <>
      <div className="card empty">
        <div className="big">{icon}</div>
        {view.activeJob !== null ? (
          <>
            <b>
              {label}을 만드는 중입니다 <span className="spin" />
            </b>
            <RunningLine job={view.activeJob} />
            <span className="hint">끝나면 이 화면에 {label} 1판이 나타납니다. 다른 화면을 봐도 됩니다.</span>
            <button className="btn" onClick={() => drawer.open(view.activeJob!.id)}>
              실시간 활동 보기
            </button>
          </>
        ) : view.actions.run === null ? (
          <>
            <b>{askedOnly ? '「확인할 것」에 답한 뒤 다시 만드세요' : `아직 ${label}이 없습니다`}</b>
            <span className="hint">
              {askedOnly
                ? 'Claude 가 판을 저장하기 전에 확인할 것을 남겼습니다.'
                : `${label}을 만들면 판마다 검수하고 승인하거나 피드백을 줄 수 있습니다.`}
            </span>
            <button className="btn primary" onClick={run} disabled={busy}>
              {label} 만들기
            </button>
          </>
        ) : (
          <>
            <b>아직 {label}을 만들 수 없습니다</b>
            <span className="hint">{view.actions.run}</span>
            <a className="btn" href={appUrl(screenPath({ screen: UPSTREAM[view.stage], projectId: view.projectId }))} onClick={onLink}>
              앞 단계로
            </a>
          </>
        )}
      </div>
      {failed !== null && <FailedCallout job={failed} />}
      <Questions projectId={view.projectId} questions={view.questions} />
    </>
  );
}

function RunningLine({ job }: { readonly job: JobView }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <span className="hint num">{job.status === 'QUEUED' ? '줄에서 차례를 기다립니다.' : `${elapsed(job.startedAt ?? now, now)} 째`}</span>
  );
}

function FailedCallout({ job }: { readonly job: JobView }) {
  return (
    <div className="callout err">
      <span>
        <b>{job.title}</b> 이(가) 실패했습니다: {job.error ?? '이유를 알 수 없습니다.'}{' '}
        <button className="link-btn" onClick={() => drawer.open(job.id)}>
          활동 보기
        </button>
      </span>
    </div>
  );
}

/** 판이 있을 때의 작업 알림(`jobNoticeOf`): 도는 중, 질문만 남긴 다시 하기, 낡은 판, 마지막 작업 실패. */
function JobNotice({ view, version }: { readonly view: StageView; readonly version: VersionView }) {
  const label = STAGE_LABELS[view.stage];
  const [busy, setBusy] = useState(false);
  const notice = jobNoticeOf(view, version);
  const act = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await work();
      toast(done, 'ok');
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  switch (notice?.kind) {
    case undefined:
      return null;
    case 'running':
      return (
        <div className="callout info">
          <span className="spin" />
          <span style={{ flex: 1 }}>
            <b>{notice.job.title}</b> {notice.job.status === 'RUNNING' ? '도는 중' : '줄 서는 중'}입니다. 끝나면 새 판이 나타납니다.
          </span>
          <button className="btn sm" onClick={() => drawer.open(notice.job.id)}>
            활동 보기
          </button>
        </div>
      );
    case 'asked': {
      const { feedback, versionId, resendBlocked } = notice;
      const blocked = resendBlocked ?? view.actions.feedback;
      const resend = () =>
        act(() => api.feedback(view.projectId, view.stage, versionId, feedback.text, feedback.comments), '피드백을 다시 보냈습니다.');
      return (
        <div className="callout warn">
          <span style={{ flex: 1 }}>
            {notice.text}
            {resendBlocked !== null && (
              <>
                {' '}
                <b>{resendBlocked}</b>
              </>
            )}
          </span>
          <button className="btn sm primary" onClick={resend} disabled={busy || blocked !== null} title={blocked ?? ''}>
            피드백 다시 보내기
          </button>
        </div>
      );
    }
    case 'stale':
      return (
        <div className="callout warn">
          <span style={{ flex: 1 }}>{notice.text}</span>
          <button
            className="btn sm primary"
            onClick={() => act(() => api.run(view.projectId, view.stage), `${label}을 다시 만들기 시작했습니다.`)}
            disabled={busy || notice.blocked !== null}
            title={notice.blocked ?? ''}
          >
            다시 만들기
          </button>
        </div>
      );
    case 'failed':
      return <FailedCallout job={notice.job} />;
  }
}
