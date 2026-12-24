import { useState } from 'react';

import { usePoll } from '../../lib/poll.ts';
import { go, href, idOf } from '../../lib/route.ts';
import { videoJobKind, type VideoProject, type VideoProjectDetail } from '../../lib/video.ts';
import { useHub } from '../../ui/hub-context.tsx';
import { Act, Blank, Head, Loaded, Row } from '../../ui/parts.tsx';
import { VideoJobScreen } from './Job.tsx';
import { VideoProjectScreen } from './Project.tsx';
import { uploadFiles } from './upload.ts';

export function VideoScreens({ path }: { readonly path: readonly string[] }) {
  const [a, b] = path;
  const second = idOf(b);
  if (a === 'job' && second !== null) {
    return <VideoJobScreen key={second} id={second} />;
  }
  if (a === 'new') {
    return <NewLecture />;
  }
  const id = idOf(a);
  return id === null ? <Projects /> : <VideoProjectScreen key={id} id={id} tab={b ?? null} />;
}

function labelOf(p: VideoProject): { readonly label: string; readonly tone: 'run' | 'wait' } | Record<string, never> {
  if (p.activeJob !== null) {
    return { label: videoJobKind(p.activeJob.kind), tone: 'run' };
  }
  return p.reviewPending ? { label: '버전 승인', tone: 'wait' } : p.openQuestions > 0 ? { label: '질문', tone: 'wait' } : {};
}

function Projects() {
  const hub = useHub();
  const list = usePoll<readonly VideoProject[]>('video', () => hub.get('video', '/api/projects'), 10_000);
  return (
    <>
      <Head title="영상" />
      <main>
        <div className="actions top">
          <a className="btn main" href="#/video/new">
            새 강의 영상
          </a>
        </div>
        <Loaded from={list}>
          {(d) =>
            d.length === 0 ? (
              <Blank icon="video">아직 만든 영상이 없습니다. 강의 노트를 업로드해 시작하세요.</Blank>
            ) : (
              d.map((p) => (
                <Row
                  key={p.id}
                  href={href('video', p.id)}
                  title={p.name}
                  meta={p.category === 'LECTURE' ? '강의' : p.category === 'TALK' ? '발표' : '분류 없음'}
                  {...labelOf(p)}
                  at={p.createdAt}
                />
              ))
            )
          }
        </Loaded>
      </main>
    </>
  );
}

const NAME_MAX = 80;

/** 노트를 올려 강의 영상을 시작한다: 프로젝트 만들기, 노트 올리기, 주제 나누기를 차례로 한다 */
function NewLecture() {
  const hub = useHub();
  const [name, setName] = useState('');
  const [files, setFiles] = useState<readonly File[]>([]);
  const [text, setText] = useState('');
  // 중간에 실패해 다시 눌러도 프로젝트를 또 만들지 않는다
  const [made, setMade] = useState<{ readonly id: number; readonly notes: boolean } | null>(null);
  const run = async (): Promise<string> => {
    let now = made;
    if (now === null) {
      const d = await hub.act<VideoProjectDetail>('video', 'POST', '/api/projects', { name: name.trim(), category: 'LECTURE' });
      now = { id: d.project.id, notes: false };
      setMade(now);
    }
    if (!now.notes) {
      if (files.length > 0) {
        await uploadFiles(hub, now.id, 'briefs', files);
      }
      if (text.trim() !== '') {
        await hub.act('video', 'POST', `/api/projects/${now.id}/briefs/text`, { name: '노트', text });
      }
      now = { ...now, notes: true };
      setMade(now);
    }
    await hub.act('video', 'POST', `/api/projects/${now.id}/lecture/topics`);
    go(href('video', now.id));
    return '노트를 읽고 주제를 나누기 시작했습니다.';
  };
  return (
    <>
      <Head title="새 강의 영상" back="#/video" />
      <main>
        <label className="field">
          이름
          <input
            value={name}
            maxLength={NAME_MAX}
            disabled={made !== null}
            placeholder="예: 운영체제 3주차"
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label className="field">
          강의 노트 파일(md, txt)
          <input type="file" multiple accept=".md,.txt,text/plain,text/markdown" onChange={(e) => setFiles([...(e.target.files ?? [])])} />
        </label>
        <label className="field">
          또는 노트 붙여 넣기
          <textarea rows={8} value={text} onChange={(e) => setText(e.target.value)} />
        </label>
        <Act kind="main" disabled={name.trim() === '' || (files.length === 0 && text.trim() === '')} run={run}>
          {made === null ? '주제 나누기 시작' : '이어서 하기'}
        </Act>
      </main>
    </>
  );
}
