import { useState } from 'react';
import { usePoll } from '../../lib/poll.ts';
import { href } from '../../lib/route.ts';
import { videoJobKind, type VideoProjectDetail } from '../../lib/video.ts';
import { useHub } from '../../ui/hub-context.tsx';
import { Act, Head, Loaded, Row, Section, Tabs } from '../../ui/parts.tsx';
import { LectureView } from './Lecture.tsx';
import { Stages } from './Stages.tsx';
import { uploadFiles } from './upload.ts';

/** 영상 프로젝트: 강의면 편 목록, 아니면 기획, 대본, 장면 */
export function VideoProjectScreen({ id }: { readonly id: number }) {
  const hub = useHub();
  const poll = usePoll<VideoProjectDetail>(
    `vproject:${id}`,
    () => hub.get('video', `/api/projects/${id}`),
    (d) => (d?.project.activeJob === null ? 12_000 : 5000),
  );
  const project = poll.data?.project ?? null;
  // 강의도 기획, 대본, 장면을 쓸 수 있으므로 판이 있으면 둘 다 고를 수 있게 한다
  const [picked, setPicked] = useState<'lecture' | 'stages' | null>(null);
  const hasStages = project !== null && Object.values(project.stages).some((s) => s !== null);
  const view = picked ?? (project?.category === 'LECTURE' ? 'lecture' : 'stages');
  return (
    <>
      <Head title={project?.name ?? '영상'} back="#/video" />
      <main>
        <Loaded from={poll}>
          {(d) => (
            <>
              {d.project.activeJob !== null && (
                <Row href={href('video', 'job', d.project.activeJob.id)} title={videoJobKind(d.project.activeJob.kind)} meta="눌러서 진행 보기" label="도는 중" tone="run" />
              )}
              {(d.project.category !== 'LECTURE' || hasStages) && (
                <div className="segments" role="radiogroup" aria-label="보기">
                  <button role="radio" aria-checked={view === 'lecture'} onClick={() => setPicked('lecture')}>
                    강의 편
                  </button>
                  <button role="radio" aria-checked={view === 'stages'} onClick={() => setPicked('stages')}>
                    기획, 대본, 장면
                  </button>
                </div>
              )}
              {view === 'lecture' ? <LectureView project={id} notes={d.briefs.length} busy={d.project.activeJob !== null} reloadProject={poll.reload} /> : <Stages project={d.project} />}
              <Files detail={d} reload={poll.reload} />
            </>
          )}
        </Loaded>
      </main>
    </>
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
    <Section title={`노트와 자료 ${all.length}`}>
      {all.map((a) => (
        <Row key={a.id} title={a.file} {...(a.status === 'ANALYZING' ? { label: '분석 중', tone: 'run' as const } : a.status === 'FAILED' ? { label: '실패', tone: 'fail' as const } : {})} />
      ))}
      <label className="field">
        파일 더하기(노트 md, txt / 자료 PDF, PPTX, 그림)
        <input key={round} type="file" multiple accept=".md,.txt,.pdf,.pptx,image/*" onChange={(e) => setFiles([...(e.target.files ?? [])])} />
      </label>
      <div className="actions">
        <Act disabled={files.length === 0 || !files.every((f) => /\.(md|txt)$/i.test(f.name))} run={() => send('briefs')}>
          노트로 올리기
        </Act>
        <Act disabled={files.length === 0 || files.some((f) => /\.(md|txt)$/i.test(f.name))} run={() => send('materials')}>
          자료로 올리기
        </Act>
      </div>
      <p className="muted">폰에서는 한 번에 30MB 까지 올립니다.</p>
    </Section>
  );
}
