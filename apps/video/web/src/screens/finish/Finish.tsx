import { screenPath } from '@api/screens.ts';
import {
  type PlanData,
  type ScenesData,
  type ScriptData,
  SHOT_LABELS,
  SHOT_TYPES,
  STAGE_LABELS,
  type StageName,
  STAGES,
} from '@api/stage-data.ts';
import type { ProjectDetail, StageView, VersionView } from '@api/types.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { useMemo } from 'react';

import { api, type ExportFormat, exportUrl } from '../../lib/api.ts';
import { seconds } from '../../lib/format.ts';
import { onLink } from '../../lib/router.ts';
import { aboutProject, useLoad } from '../../lib/use-load.ts';
import { ReviewContext } from '../../review/review-context.tsx';
import { ProjectSettingsBar } from '../../shell/ProjectSettings.tsx';
import { Check, Flag } from '../../ui/icons.tsx';
import { PrompterButton } from '../prompter/Prompter.tsx';
import { ChapterCopy } from '../script/ScriptBody.tsx';
import { PrepList } from './PrepList.tsx';

const STAGE_SCREEN = { PLAN: 'plan', SCRIPT: 'script', SCENES: 'scenes' } as const;

/**
 * ⑥ 마무리: 장면을 승인하면 오는 화면. 승인한 기획, 대본, 장면의 요약, 내보내기 모음(문서, 낭독 글, 장면표, 챕터 복사,
 * 프롬프터), 준비 목록(종류별 묶음과 체크). 아직 승인하지 않은 단계가 있으면 남은 단계로 가는 길을 보인다.
 */
export function Finish({ detail }: { readonly detail: ProjectDetail }) {
  const projectId = detail.project.id;
  const view = useLoad(`stage:${projectId}:SCENES`, () => api.stage(projectId, 'SCENES'), aboutProject(projectId));
  const assetNames = useMemo(() => new Map(detail.materials.map((m) => [m.id, m.file])), [detail.materials]);
  const head = (
    <div className="head">
      <h1>마무리</h1>
      <span className="sub">승인한 기획, 대본, 장면의 요약과 내보내기, 촬영 준비 목록</span>
      <span className="sp" />
      <ProjectSettingsBar project={detail.project} />
    </div>
  );
  const v = view.data;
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
  const scenes = v.versions.find((x) => x.id === v.currentId) ?? null;
  const plan = v.upstream.plan;
  const script = v.upstream.script;
  if (scenes === null || scenes.status !== 'APPROVED' || plan === null || script === null) {
    return (
      <>
        {head}
        <NotYet detail={detail} />
      </>
    );
  }
  return (
    <>
      {head}
      <ReviewContext.Provider
        value={{ projectId, version: scenes, editable: false, diff: scenes.diff, assetNames, fields: new Map(), beforeFields: null }}
      >
        <Summary plan={plan} script={script} scenes={scenes} />
        <Exports view={v} plan={plan} script={script} scenes={scenes} />
        <PrepList versionId={scenes.id} scenes={(scenes.data as ScenesData).scenes} />
      </ReviewContext.Provider>
    </>
  );
}

/** 아직 마무리 전: 단계마다 현재 판 상태와, 승인하지 않은 첫 단계로 가는 단추. */
function NotYet({ detail }: { readonly detail: ProjectDetail }) {
  const p = detail.project;
  const next = STAGES.find((s) => p.stages[s]?.status !== 'APPROVED') ?? 'SCENES';
  return (
    <div className="card empty">
      <div className="big">
        <Flag />
      </div>
      <b>아직 마무리 전입니다</b>
      <span className="hint">기획, 대본, 장면을 모두 승인하면 이 화면에 요약과 내보내기, 준비 목록이 나옵니다.</span>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap', justifyContent: 'center' }}>
        {STAGES.map((s) => {
          const st = p.stages[s];
          return (
            <span key={s} className={`badge ${st?.status === 'APPROVED' ? 'ok' : st === null ? 'gray' : 'wait'}`}>
              {st?.status === 'APPROVED' && <Check />}
              {STAGE_LABELS[s]} {st === null ? '없음' : `v${st.version} ${st.status === 'APPROVED' ? '승인' : '검토 전'}`}
            </span>
          );
        })}
      </div>
      <a className="btn primary" href={appUrl(screenPath({ screen: STAGE_SCREEN[next], projectId: p.id }))} onClick={onLink}>
        {STAGE_LABELS[next]} 단계로 이동
      </a>
    </div>
  );
}

function Summary({ plan, script, scenes }: { readonly plan: VersionView; readonly script: VersionView; readonly scenes: VersionView }) {
  const p = plan.data as PlanData;
  const sc = script.data as ScriptData;
  const sn = scenes.data as ScenesData;
  const used = SHOT_TYPES.filter((t) => sn.scenes.some((s) => s.shot === t));
  return (
    <section className="card fin">
      <h2>
        <span className="badge ok">
          <Check /> 완료
        </span>
        <span className="ftitle">{p.title}</span>
      </h2>
      <div className="hint">
        {p.audience} · {p.goal}
      </div>
      <div className="stats">
        <div className="stat">
          <div className="l">영상 길이(장면 합)</div>
          <div className="v">{seconds(sn.totalSec)}</div>
        </div>
        <div className="stat">
          <div className="l">기획 목표</div>
          <div className="v">{seconds(p.durationSec)}</div>
        </div>
        <div className="stat">
          <div className="l">구성</div>
          <div className="v">{sc.sections.length}개</div>
        </div>
        <div className="stat">
          <div className="l">장면</div>
          <div className="v">{sn.scenes.length}개</div>
        </div>
        <div className="stat" title="내레이션을 읽는 데 드는 시간의 합입니다.">
          <div className="l">낭독</div>
          <div className="v">{seconds(sc.readingTotalSec)}</div>
        </div>
      </div>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        {[plan, script, scenes].map((x) => (
          <span key={x.id} className="badge gray">
            {STAGE_LABELS[x.stage]} v{x.version}
          </span>
        ))}
        <span className="sp" />
        {used.map((t) => (
          <span key={t} className="badge">
            <span className="swatch" style={{ background: `var(--series-${SHOT_TYPES.indexOf(t) + 1})`, width: 8, height: 8 }} />
            {SHOT_LABELS[t]} {sn.scenes.filter((s) => s.shot === t).length}
          </span>
        ))}
      </div>
    </section>
  );
}

interface ExportRow {
  readonly stage: StageName;
  readonly version: VersionView;
  readonly format: ExportFormat;
  readonly label: string;
  readonly hint: string;
}

/** 내보내기 모음: 단계마다 받을 파일과 복사, 프롬프터. 파일은 서버가 기록에서 그때 만든다. */
function Exports(props: {
  readonly view: StageView;
  readonly plan: VersionView;
  readonly script: VersionView;
  readonly scenes: VersionView;
}) {
  const { plan, script, scenes } = props;
  const rows: readonly ExportRow[] = [
    { stage: 'PLAN', version: plan, format: 'md', label: '기획 문서 (.md)', hint: '제목, 대상, 목표, 구성' },
    { stage: 'SCRIPT', version: script, format: 'md', label: '대본 문서 (.md)', hint: '구성마다 내레이션과 화면 텍스트' },
    { stage: 'SCRIPT', version: script, format: 'txt', label: '낭독용 대본 (.txt)', hint: '녹음할 때 읽는 글(구성 제목과 내레이션)' },
    { stage: 'SCENES', version: scenes, format: 'md', label: '장면 문서 (.md)', hint: '스토리보드' },
    { stage: 'SCENES', version: scenes, format: 'csv', label: '장면표 (.csv)', hint: '편집할 때 스프레드시트로(시작, 끝, 화면, 자료)' },
  ];
  const sc = script.data as ScriptData;
  return (
    <section className="card">
      <h2>내보내기</h2>
      <div className="exps">
        {rows.map((r) => (
          <a
            key={`${r.stage}-${r.format}`}
            className="exp"
            href={appUrl(exportUrl(props.view.projectId, r.stage, r.version.id, r.format))}
            download=""
          >
            <b>{r.label}</b>
            <span className="hint">
              {STAGE_LABELS[r.stage]} v{r.version.version} · {r.hint}
            </span>
          </a>
        ))}
      </div>
      <div className="row" style={{ gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
        <PrompterButton className="btn" title={(plan.data as PlanData).title} sections={sc.sections} charsPerSec={sc.charsPerSec} />
        <ChapterCopy sections={sc.sections} />
      </div>
    </section>
  );
}
