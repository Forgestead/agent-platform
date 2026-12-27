import { useEffect, useState } from 'react';

import { keepSeen, lastSeen, pickProject } from '../../lib/pick.ts';
import { usePoll } from '../../lib/poll.ts';
import { go, href, idOf } from '../../lib/route.ts';
import { stageOfView, videoJobKind, type VideoProject, type VideoProjectDetail, type VideoView, viewOf } from '../../lib/video.ts';
import { useHub } from '../../ui/hub-context.tsx';
import { Act, Blank, Head, Loaded } from '../../ui/parts.tsx';
import { type Choice, Picker } from '../../ui/Picker.tsx';
import { EpisodeScreen } from './Episode.tsx';
import { VideoJobScreen } from './Job.tsx';
import { type ProjectTab, VideoProjectScreen } from './Project.tsx';
import { StageScreen } from './Stage.tsx';
import { uploadFiles } from './upload.ts';

export function VideoScreens({ path }: { readonly path: readonly string[] }) {
  const [a, b, c] = path;
  // 마지막에 본 결과물. 채팅에 함께 보낸다(「3번째 장면」이 무엇인지 가린다)
  const [seen, setSeen] = useState<VideoView | null>(null);
  const id = idOf(a);
  const second = idOf(b);
  const view = viewOf(b);
  useEffect(() => {
    if (b !== 'chat') {
      setSeen(b === 'episode' ? 'lecture' : view);
    }
  }, [b, view]);
  if (a === 'job' && second !== null) {
    return <VideoJobScreen key={second} id={second} />;
  }
  if (a === 'new') {
    return <NewLecture />;
  }
  const stage = view === null ? null : stageOfView(view);
  if (id !== null && stage !== null) {
    return <StageScreen key={`${id}/${stage}`} project={id} stage={stage} />;
  }
  const episode = idOf(c);
  if (id !== null && b === 'episode' && episode !== null) {
    return <EpisodeScreen key={episode} project={id} id={episode} />;
  }
  return <Project id={id} tab={b === 'chat' || b === 'files' ? b : 'overview'} seen={seen} />;
}

/** 영상 하나. 목록을 거치지 않고 바로 열고, 위의 이름을 눌러 바꾸거나 새로 만든다 */
function Project({ id, tab, seen }: { readonly id: number | null; readonly tab: ProjectTab; readonly seen: VideoView | null }) {
  const hub = useHub();
  const list = usePoll<readonly VideoProject[]>('video', () => hub.get('video', '/api/projects'), 30_000);
  const all = list.data ?? [];
  const project = pickProject(all, id ?? lastSeen('video'));
  useEffect(() => {
    if (project !== null) {
      keepSeen('video', project.id);
    }
  }, [project?.id]);
  if (project === null) {
    return (
      <>
        <Head title="영상" />
        <main>
          <Loaded from={list}>
            {() => (
              <>
                <Blank icon="video">아직 만든 영상이 없습니다. 강의 노트를 업로드해 시작하세요.</Blank>
                <a className="btn main wide" href="#/video/new">
                  새 강의 영상
                </a>
              </>
            )}
          </Loaded>
        </main>
      </>
    );
  }
  const choice = (p: VideoProject): Choice => ({ id: p.id, name: p.name, note: noteOf(p), href: href('video', p.id) });
  return (
    <>
      <Picker
        title="영상 바꾸기"
        current={choice(project)}
        choices={all.map(choice)}
        create={{ label: '새 강의 영상 만들기', href: '#/video/new' }}
      />
      <VideoProjectScreen key={project.id} id={project.id} tab={tab} seen={seen} />
    </>
  );
}

function noteOf(p: VideoProject): string {
  if (p.activeJob !== null) {
    return `${videoJobKind(p.activeJob.kind)} 진행 중`;
  }
  return p.reviewPending ? '승인 대기' : p.openQuestions > 0 ? '답할 질문 있음' : p.closed === true ? '마침' : '';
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
