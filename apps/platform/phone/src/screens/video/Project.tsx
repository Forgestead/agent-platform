import { useState } from 'react';

import { todoOf } from '../../lib/home.ts';
import { usePoll } from '../../lib/poll.ts';
import { href } from '../../lib/route.ts';
import {
  looseNotes,
  productionWaiting,
  STAGES,
  VERSION_STATUS,
  videoJobKind,
  type VideoProject,
  type VideoProjectDetail,
  type VideoView,
  viewOfStage,
} from '../../lib/video.ts';
import { Steps } from '../../ui/Decide.tsx';
import { useApp, useHub } from '../../ui/hub-context.tsx';
import { Act, Loaded, Row, Section, Tabs } from '../../ui/parts.tsx';
import { TodoFirst, TodoRow } from '../../ui/Todo.tsx';
import { VideoChat } from './Chat.tsx';
import { Auto, LectureView, Production, SingleView } from './Lecture.tsx';
import { uploadFiles } from './upload.ts';

export type ProjectTab = 'overview' | 'chat' | 'files';

/** 영상 프로젝트: 현황(정할 것과 결과물), 채팅, 자료와 진행 방식 */
export function VideoProjectScreen({ id, tab, seen }: { readonly id: number; readonly tab: ProjectTab; readonly seen: VideoView | null }) {
  const hub = useHub();
  const poll = usePoll<VideoProjectDetail>(
    `vproject:${id}`,
    () => hub.get('video', `/api/projects/${id}`),
    (d) => (d?.project.activeJob === null ? 12_000 : 5000),
  );
  const at = (t: ProjectTab): string => (t === 'overview' ? href('video', id) : href('video', id, t));
  return (
    <>
      <Tabs
        items={[
          { href: at('overview'), label: '현황' },
          { href: at('chat'), label: '채팅' },
          { href: at('files'), label: '자료와 설정' },
        ]}
        current={at(tab)}
      />
      {tab === 'chat' ? (
        <VideoChat project={id} seen={seen} />
      ) : (
        <main>
          <Loaded from={poll}>
            {(d) =>
              tab === 'files' ? (
                <>
                  <Files detail={d} reload={poll.reload} />
                  <Auto project={id} />
                </>
              ) : (
                <Overview d={d} reload={poll.reload} />
              )
            }
          </Loaded>
        </main>
      )}
    </>
  );
}

function Overview({ d: { project, briefs }, reload }: { readonly d: VideoProjectDetail; readonly reload: () => Promise<void> }) {
  const { overview } = useApp();
  const home = overview?.home.video;
  const production = productionWaiting(project);
  // 제작 방식은 아래에서 바로 고른다. 할 일의 `place` 는 이름이라 겹칠 수 있어 주소로 가린다
  const todo = todoOf('video', {
    turns: (home?.turns ?? []).filter((t) => new RegExp(`^/projects/${project.id}(/|$)`).test(t.href) && !t.id.startsWith('production-')),
    projects: [],
    jobs: [],
    done: [],
  });
  const flow = home?.projects.find((p) => p.id === `project-${project.id}`);
  const job = project.activeJob;
  const [first, ...rest] = todo;
  // 기획부터 만드는 영상이 아니면 재생목록이다. 둘 다 있으면 영상을 모두 보인다
  const made = Object.values(project.stages).some((s) => s !== null);
  const list = (!made && !production) || (project.lecture?.episodes ?? 0) > 1;
  return (
    <>
      {first !== undefined && (
        <Section title={`확인할 것 ${todo.length}`}>
          <TodoFirst item={first} />
          {rest.map((t) => (
            <TodoRow key={t.id} item={t} />
          ))}
        </Section>
      )}
      {production && <Production project={project.id} reload={reload} />}
      {(flow !== undefined || job !== null) && (
        <Section
          title="진행"
          aside={
            flow !== undefined && flow.step !== null && <span className="muted">{`${flow.steps.length}단계 중 ${flow.step + 1}단계`}</span>
          }
        >
          {flow !== undefined && flow.step !== null && (
            <div className="card">
              <p className="stage-now">{flow.steps[flow.step]}</p>
              <Steps steps={flow.steps} step={flow.step} labels />
              {job === null && todo.length === 0 && flow.next !== null && <p className="card-note">다음: {flow.next.text}</p>}
            </div>
          )}
          {job !== null && (
            <Row href={href('video', 'job', job.id)} title={videoJobKind(job.kind)} meta="진행 상황 보기" label="실행 중" tone="run" />
          )}
        </Section>
      )}
      {list ? (
        <LectureView project={project.id} notes={looseNotes(briefs)} busy={job !== null} reloadProject={reload} />
      ) : (
        !production && <SingleView project={project} />
      )}
      {made && (
        <Section title="기획, 대본, 장면">
          {STAGES.map((s) => (
            <StageRow key={s.name} project={project} name={s.name} label={s.label} />
          ))}
        </Section>
      )}
    </>
  );
}

function StageRow({
  project,
  name,
  label,
}: {
  readonly project: VideoProject;
  readonly name: (typeof STAGES)[number]['name'];
  readonly label: string;
}) {
  const v = project.stages[name];
  const st =
    v === null ? { label: '시작 전', tone: 'muted' as const } : (VERSION_STATUS[v.status] ?? { label: v.status, tone: 'muted' as const });
  return (
    <Row href={href('video', project.id, viewOfStage(name))} title={label} {...(v === null ? {} : { meta: `버전 ${v.version}` })} {...st} />
  );
}

function Files({ detail, reload }: { readonly detail: VideoProjectDetail; readonly reload: () => Promise<void> }) {
  const hub = useHub();
  const [files, setFiles] = useState<readonly File[]>([]);
  const [round, setRound] = useState(0);
  const all = [...detail.briefs, ...detail.materials];
  const send = async (kind: 'briefs' | 'materials'): Promise<string> => {
    const done = await uploadFiles(hub, detail.project.id, kind, files);
    setFiles([]);
    setRound((n) => n + 1);
    await reload();
    return done;
  };
  return (
    <Section title="노트와 자료" {...(all.length === 0 ? {} : { count: all.length })}>
      {all.map((a) => (
        <Row
          key={a.id}
          title={a.file}
          {...(a.status === 'ANALYZING'
            ? { label: '분석 중', tone: 'run' as const }
            : a.status === 'FAILED'
              ? { label: '실패', tone: 'fail' as const }
              : {})}
        />
      ))}
      <label className="field">
        파일 추가(노트 md, txt / 자료 PDF, PPTX, 그림)
        <input
          key={round}
          type="file"
          multiple
          accept=".md,.txt,.pdf,.pptx,image/*"
          onChange={(e) => setFiles([...(e.target.files ?? [])])}
        />
      </label>
      <div className="actions">
        <Act disabled={files.length === 0 || !files.every((f) => /\.(md|txt)$/i.test(f.name))} run={() => send('briefs')}>
          노트로 업로드
        </Act>
        <Act disabled={files.length === 0 || files.some((f) => /\.(md|txt)$/i.test(f.name))} run={() => send('materials')}>
          자료로 업로드
        </Act>
      </div>
      <p className="hint">모바일에서는 한 번에 30MB까지 업로드합니다.</p>
    </Section>
  );
}
