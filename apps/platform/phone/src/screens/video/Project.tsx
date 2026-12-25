import { useCallback, useEffect, useState } from 'react';

import { type Polled, usePoll } from '../../lib/poll.ts';
import { href } from '../../lib/route.ts';
import {
  productionWaiting,
  type StageName,
  stageOfView,
  videoJobKind,
  type VideoProjectDetail,
  type VideoView,
  viewOf,
  viewOfStage,
} from '../../lib/video.ts';
import { useHub } from '../../ui/hub-context.tsx';
import { Act, Head, Loaded, Row, Section, Tabs } from '../../ui/parts.tsx';
import { VideoChat } from './Chat.tsx';
import { LectureView, SingleView } from './Lecture.tsx';
import { Stages } from './Stages.tsx';
import { uploadFiles } from './upload.ts';

/** 영상 프로젝트: 결과물(강의 편 또는 기획, 대본, 장면)과 채팅 */
export function VideoProjectScreen({ id, tab }: { readonly id: number; readonly tab: string | null }) {
  const hub = useHub();
  const poll = usePoll<VideoProjectDetail>(
    `vproject:${id}`,
    () => hub.get('video', `/api/projects/${id}`),
    (d) => (d?.project.activeJob === null ? 12_000 : 5000),
  );
  // 마지막에 본 보기. 채팅에 함께 보내고(「3번째 장면」이 무엇인지 가린다), 채팅에서 돌아올 때 다시 연다
  const [seen, setSeen] = useState<VideoView | null>(() => viewOf(tab));
  const home = href('video', id);
  const chat = href('video', id, 'chat');
  return (
    <>
      <Head title={poll.data?.project.name ?? '영상'} back="#/video" />
      <Tabs
        items={[
          { href: home, label: '영상' },
          { href: chat, label: '채팅' },
        ]}
        current={tab === 'chat' ? chat : home}
      />
      {tab === 'chat' ? (
        <VideoChat project={id} seen={seen} />
      ) : (
        <Results key={tab ?? ''} id={id} poll={poll} first={viewOf(tab) ?? seen} onSeen={setSeen} />
      )}
    </>
  );
}

function Results({
  id,
  poll,
  first,
  onSeen,
}: {
  readonly id: number;
  readonly poll: Polled<VideoProjectDetail>;
  readonly first: VideoView | null;
  readonly onSeen: (v: VideoView) => void;
}) {
  const project = poll.data?.project ?? null;
  // 강의도 기획, 대본, 장면을 쓸 수 있으므로 판이 있으면 둘 다 고를 수 있게 한다
  const [picked, setPicked] = useState<'lecture' | 'stages' | null>(first === null ? null : first === 'lecture' ? 'lecture' : 'stages');
  const hasStages = project !== null && Object.values(project.stages).some((s) => s !== null);
  const lecture = project?.category === 'LECTURE';
  // 대본을 승인하면 볼 것은 영상이다(제작 방식 고르기, 만든 영상)
  const made = project !== null && (productionWaiting(project) || (project.lecture?.episodes ?? 0) > 0);
  const view = picked ?? (lecture || made ? 'lecture' : 'stages');
  const onStage = useCallback((s: StageName) => onSeen(viewOfStage(s)), [onSeen]);
  useEffect(() => {
    if (project !== null && view === 'lecture') {
      onSeen('lecture');
    }
  }, [project !== null, view, onSeen]);
  return (
    <main>
      <Loaded from={poll}>
        {(d) => (
          <>
            {d.project.activeJob !== null && (
              <Row
                href={href('video', 'job', d.project.activeJob.id)}
                title={videoJobKind(d.project.activeJob.kind)}
                meta="눌러서 진행 보기"
                label="실행 중"
                tone="run"
              />
            )}
            {(!lecture || hasStages) && (
              <div className="segments" role="radiogroup" aria-label="보기">
                <button role="radio" aria-checked={view === 'lecture'} onClick={() => setPicked('lecture')}>
                  {lecture ? '강의 편' : '영상'}
                </button>
                <button role="radio" aria-checked={view === 'stages'} onClick={() => setPicked('stages')}>
                  기획, 대본, 장면
                </button>
              </div>
            )}
            {view === 'lecture' && (!lecture || productionWaiting(d.project)) ? (
              <SingleView project={d.project} reloadProject={poll.reload} />
            ) : view === 'lecture' ? (
              <LectureView project={id} notes={d.briefs.length} busy={d.project.activeJob !== null} reloadProject={poll.reload} />
            ) : (
              <Stages project={d.project} first={first === null ? null : stageOfView(first)} onStage={onStage} />
            )}
            <Files detail={d} reload={poll.reload} />
          </>
        )}
      </Loaded>
    </main>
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
    <Section title="노트와 자료" count={all.length}>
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
