import { type FlowName, type ProjectScreen, screenPath } from '@api/screens.ts';
import type { ProjectSummary } from '@api/types.ts';
import { appUrl } from '@forgestead/contract/base.ts';

import { api } from '../lib/api.ts';
import { entryScreen, FLOW_LABELS, flowChoices, flowOf, lockNotice, type Step, steps } from '../lib/flow.ts';
import { go, onLink } from '../lib/router.ts';
import { useLoad } from '../lib/use-load.ts';
import { Check, Lock } from '../ui/icons.tsx';
import { Menu } from '../ui/Menu.tsx';
import { toast } from '../ui/toast.tsx';
import { ProjectSettingsBar } from './ProjectSettings.tsx';

/**
 * 프로젝트 화면의 머리: 「보드 > 프로젝트 이름」(누르면 다른 프로젝트로), 설정, 그 아래 단계. 상단바의 탭은 어느 화면에서나
 * 같으므로 이 프로젝트의 단계는 여기에만 있다.
 */
export function ProjectHead({ project, screen }: { readonly project: ProjectSummary; readonly screen: ProjectScreen }) {
  const flow = flowOf(project, screen);
  const choices = flowChoices(project, screen);
  const list = steps(project, flow);
  const notice = lockNotice(list);
  return (
    <section className="phead" aria-label="프로젝트">
      <div className="phrow">
        <a className="crumb" href={appUrl('/')} onClick={onLink}>
          보드
        </a>
        <span className="crumb-sep" aria-hidden>
          /
        </span>
        <ProjectSwitch project={project} />
        <span className="sp" />
        {choices.length > 1 && <FlowSwitch project={project} choices={choices} flow={flow} />}
        <ProjectSettingsBar project={project} />
      </div>
      <nav className="steps" aria-label="단계">
        <ol>
          {list.map((s, i) => (
            <li key={s.screen} className={s.state}>
              <StepLink step={s} no={i + 1} projectId={project.id} here={s.screen === screen} />
            </li>
          ))}
        </ol>
      </nav>
      {notice !== null && (
        <p className="hint steps-note">
          <Lock /> {notice}
        </p>
      )}
    </section>
  );
}

function StepLink({
  step,
  no,
  projectId,
  here,
}: {
  readonly step: Step;
  readonly no: number;
  readonly projectId: number;
  readonly here: boolean;
}) {
  const body = (
    <>
      <span className="sn" aria-hidden>
        {step.state === 'done' ? <Check /> : step.state === 'locked' ? <Lock /> : no}
      </span>
      <span className="sx">
        <b>{step.label}</b>
        <span>{step.note}</span>
      </span>
    </>
  );
  // 잠긴 단계도 초점은 받는다: 왜 못 여는지 키보드와 화면 읽기로도 알 수 있게
  return step.lock !== null && !here ? (
    <button type="button" className="step" aria-disabled title={step.lock} onClick={() => toast(step.lock!)}>
      {body}
    </button>
  ) : (
    <a
      className="step"
      href={appUrl(screenPath({ screen: step.screen, projectId }))}
      title={`${step.label} (Alt+${no + 3})`}
      aria-current={here ? 'step' : undefined}
      onClick={onLink}
    >
      {body}
    </a>
  );
}

/** 프로젝트 이름. 누르면 다른 프로젝트를 고른다. */
function ProjectSwitch({ project }: { readonly project: ProjectSummary }) {
  const projects = useLoad(
    'projects',
    () => api.projects(),
    (e) => e.type === 'record' && e.change.what === 'project',
  );
  const others = (projects.data ?? []).filter((p) => p.id !== project.id);
  if (others.length === 0) {
    return (
      <b className="pswitch-name" title={project.name}>
        {project.name}
      </b>
    );
  }
  return (
    <Menu
      label={<span className="pswitch-name">{project.name}</span>}
      title={`${project.name}: 다른 프로젝트로 이동`}
      className="pswitch-btn"
      align="left"
      items={others.map((p) => {
        const at = steps(p, flowOf(p, 'materials')).find((s) => s.screen === entryScreen(p))!;
        return {
          key: String(p.id),
          label: p.name,
          hint: `${at.label}: ${at.note}`,
          onSelect: () => go({ screen: at.screen, projectId: p.id }),
        };
      })}
    />
  );
}

/** 만든 것이 두 흐름에 있을 때만 보인다. */
function FlowSwitch({
  project,
  choices,
  flow,
}: {
  readonly project: ProjectSummary;
  readonly choices: readonly FlowName[];
  readonly flow: FlowName;
}) {
  return (
    <div className="seg flows" role="group" aria-label="제작 방식">
      {choices.map((f) => (
        <button
          key={f}
          type="button"
          className="tab"
          aria-pressed={f === flow}
          onClick={() => f !== flow && go({ screen: flowEntry(project, f), projectId: project.id })}
        >
          {FLOW_LABELS[f]}
        </button>
      ))}
    </div>
  );
}

/** 다른 흐름으로 갈 때는 자료(두 흐름이 함께 쓴다)가 아니라 그 흐름의 화면으로 간다. */
function flowEntry(project: ProjectSummary, flow: FlowName): ProjectScreen {
  const at = entryScreen(project, flow);
  return at === 'materials' ? (flow === 'lecture' ? 'topics' : 'plan') : at;
}
