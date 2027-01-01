import { useEffect, useState } from 'react';

import { dateTime, duration } from '../../lib/format.ts';
import { usePoll } from '../../lib/poll.ts';
import { href } from '../../lib/route.ts';
import {
  type Episode,
  episodeBusy,
  episodeLabel,
  episodeTitle,
  episodeTone,
  grouped,
  isSingle,
  type Lecture,
  type LectureSettings,
  PRIVACY,
  type Production as Method,
  splitBlocked,
  topicsWaiting,
  type VideoProject,
} from '../../lib/video.ts';
import { Callout, Options } from '../../ui/Decide.tsx';
import { useHub } from '../../ui/hub-context.tsx';
import { Act, Empty, Loaded, Row, Section } from '../../ui/parts.tsx';
import { Group, SwitchSetting } from '../../ui/settings.tsx';

export function LectureView({
  project,
  notes,
  busy,
  reloadProject,
}: {
  readonly project: number;
  readonly notes: number;
  /** 이 프로젝트의 작업이 줄에 있거나 돈다 */
  readonly busy: boolean;
  readonly reloadProject: () => Promise<void>;
}) {
  const hub = useHub();
  const at = `/api/projects/${project}/lecture`;
  const poll = usePoll<Lecture>(
    `lecture:${project}`,
    () => hub.get('video', at),
    (l) => (busy || l?.episodes.some(episodeBusy) === true ? 5000 : 10_000),
  );
  const start = async (path: string, done: string): Promise<string> => {
    await hub.act('video', 'POST', path);
    await Promise.all([poll.reload(), reloadProject()]);
    return done;
  };
  // 작업이 시작되거나 끝난 때에 영상 목록을 바로 다시 읽는다
  useEffect(() => void poll.reload(), [busy, poll.reload]);
  return (
    <Loaded from={poll}>
      {(l) => {
        const blocked = splitBlocked(l, notes, busy);
        const waiting = topicsWaiting(l);
        // 묶음이 없는 옛 판에서는 다시 나누면 목록을 새로 만든다
        const again = l.groups === undefined && l.episodes.length > 0;
        const parts = grouped(l);
        return (
          <>
            {waiting && (
              <Callout kind="wait" title="나눈 영상을 만들까요?">
                <p>아래 제목과 목표를 확인하세요. 일부만 만들려면 PC 화면에서 선택합니다.</p>
                <Act kind="main" run={() => start(`${at}/write`, '대본 작성을 시작했습니다.')}>
                  모두 대본 만들기
                </Act>
              </Callout>
            )}
            {parts.map(({ group, list }) => (
              <Section
                key={group?.id ?? 0}
                title={group?.name ?? (parts.length > 1 ? '자료 없이 추가한 영상' : '영상')}
                {...(list.length === 0 ? {} : { count: list.length })}
              >
                {group?.splitting === true && <Empty>자료를 읽고 영상으로 나누고 있습니다.</Empty>}
                {group?.splitting === false && list.length === 0 && <Empty>{group.error ?? '아직 영상이 없습니다.'}</Empty>}
                {list.map((e) => (
                  <EpisodeRow
                    key={e.id}
                    project={project}
                    e={e}
                    goal={group === null ? waiting && l.groups === undefined : group.waiting}
                  />
                ))}
              </Section>
            ))}
            {(parts.length === 0 || (blocked === null && (again || l.groups !== undefined))) && (
              <Section title={parts.length === 0 ? '영상' : '새로 올린 노트'}>
                {parts.length === 0 && <Empty>{blocked ?? '노트를 읽고 영상 여러 개로 나눕니다.'}</Empty>}
                <Act
                  kind={parts.length === 0 ? 'main' : 'plain'}
                  disabled={blocked !== null}
                  {...(again ? { ask: '다시 나눌까요? 지금 영상 목록은 삭제됩니다.' } : {})}
                  run={() => start(`${at}/topics`, '노트를 영상으로 나누고 있습니다.')}
                >
                  {again ? '다시 나누기' : '영상으로 나누기'}
                </Act>
              </Section>
            )}
          </>
        );
      }}
    </Loaded>
  );
}

const PRODUCTIONS: readonly { readonly key: Method; readonly label: string; readonly effect: string }[] = [
  { key: 'AI', label: 'AI 제작', effect: '화면을 코드로 그리고 AI 음성을 입힙니다.' },
  { key: 'SHOOT', label: '직접 촬영', effect: '장면과 촬영 준비 목록을 만듭니다. 완성 파일은 PC 화면에서 업로드합니다.' },
];

/** 대본을 승인한 뒤 어떻게 만들지 고른다 */
export function Production({ project, reload }: { readonly project: number; readonly reload: () => Promise<void> }) {
  const hub = useHub();
  const [picked, setPicked] = useState<number | null>(null);
  const label = picked === null ? null : PRODUCTIONS[picked]!.label;
  return (
    <Callout kind="wait" title="제작 방식을 선택하세요">
      <Options options={PRODUCTIONS} picked={picked} pick={setPicked} />
      <Act
        kind="main"
        disabled={picked === null}
        run={async () => {
          await hub.act('video', 'PUT', `/api/projects/${project}/production`, { production: PRODUCTIONS[picked!]!.key });
          await reload();
          return `「${label}」을 선택했습니다.`;
        }}
      >
        {label === null ? '방식을 선택하세요' : `「${label}」으로 진행`}
      </Act>
    </Callout>
  );
}

/** 승인한 대본으로 만드는 영상 하나 */
export function SingleView({ project }: { readonly project: VideoProject }) {
  const hub = useHub();
  const busy = project.activeJob !== null;
  const poll = usePoll<Lecture>(
    `lecture:${project.id}`,
    () => hub.get('video', `/api/projects/${project.id}/lecture`),
    (l) => (busy || l?.episodes.some(episodeBusy) === true ? 5000 : 10_000),
  );
  useEffect(() => void poll.reload(), [busy, poll.reload]);
  return (
    <Loaded from={poll}>
      {(l) => {
        const list = l.episodes.filter(isSingle);
        return (
          <Section title="영상">
            {list.length === 0 && (
              <Empty>
                {project.stages.SCRIPT?.status === 'APPROVED'
                  ? '아직 영상이 없습니다. 직접 촬영한 완성 파일은 PC 화면에서 업로드합니다.'
                  : '대본을 승인하면 영상을 만들 수 있습니다.'}
              </Empty>
            )}
            {list.map((e) => (
              <EpisodeRow key={e.id} project={project.id} e={e} />
            ))}
          </Section>
        );
      }}
    </Loaded>
  );
}

/** 영상 한 줄. 할 일과 대본은 눌러서 본다. 만들지 정하는 중에는 목표까지 보인다 */
function EpisodeRow({ project, e, goal = false }: { readonly project: number; readonly e: Episode; readonly goal?: boolean }) {
  return (
    <Row
      href={href('video', project, 'episode', e.id)}
      title={episodeTitle(e)}
      meta={goal ? e.goal : metaOf(e)}
      long={goal}
      label={episodeLabel(e)}
      tone={episodeTone(e)}
    />
  );
}

/** 길이와 유튜브 상태 한 줄 */
export function metaOf(e: Episode): string {
  const length = e.videoSec === null ? `목표 ${duration(e.targetSec)}` : duration(e.videoSec);
  return e.youtube === null
    ? length
    : `${length}, 유튜브 ${e.youtube.publishAt == null ? PRIVACY[e.youtube.privacy] : `${dateTime(e.youtube.publishAt)} 공개 예정`}`;
}

/** 어디까지 저절로 진행할지 */
export function Auto({ project }: { readonly project: number }) {
  const hub = useHub();
  const at = `/api/projects/${project}/lecture`;
  const poll = usePoll<Lecture>(`lecture:${project}`, () => hub.get('video', at), null);
  const youtube = usePoll<{ readonly connected: boolean }>('youtube', () => hub.get('video', '/api/youtube'), null);
  return (
    <Loaded from={poll}>
      {({ settings }) => {
        const row = (key: keyof LectureSettings, name: string, on: string, off: string) => (
          <SwitchSetting
            name={name}
            what={settings[key] === true ? on : off}
            on={settings[key] === true}
            change={async (next) => {
              await hub.act('video', 'PUT', `${at}/settings`, { [key]: next });
              await poll.reload();
            }}
          />
        );
        return (
          <Section title="진행 방식">
            <Group>
              {row('approveTopics', '만들 영상 확인', '자료를 나눈 뒤 확인을 기다립니다.', '나눈 영상을 모두 만듭니다.')}
              {settings.checkContent !== undefined &&
                row('checkContent', '내용 검증', '다른 에이전트가 대본을 노트, 자료와 대조합니다.', '검증하지 않습니다.')}
              {row('approveScripts', '대본 승인 받기', '대본을 만든 뒤 승인을 기다립니다.', '승인 없이 영상을 만듭니다.')}
              {settings.checkVideo !== undefined &&
                row('checkVideo', '영상 검증', '영상을 만들기 전에 다른 에이전트가 화면을 확인합니다.', '검증하지 않습니다.')}
              {settings.approvePublish === undefined ? (
                row('autoUpload', '유튜브에 자동 업로드', '영상이 나오면 비공개로 업로드합니다.', '업로드를 직접 시작합니다.')
              ) : (
                <SwitchSetting
                  name="업로드 전 확인"
                  what={
                    settings.approvePublish || !settings.autoUpload
                      ? '썸네일과 제목을 확인한 뒤 업로드합니다.'
                      : '첫 후보로 바로 비공개 업로드합니다.'
                  }
                  on={settings.approvePublish || !settings.autoUpload}
                  change={async (next) => {
                    await hub.act(
                      'video',
                      'PUT',
                      `${at}/settings`,
                      next ? { approvePublish: true } : { approvePublish: false, autoUpload: true },
                    );
                    await poll.reload();
                  }}
                />
              )}
              {settings.makeShorts !== undefined &&
                row('makeShorts', '쇼츠 함께 만들기', '본편을 요약한 세로 영상도 만듭니다.', '본편만 만듭니다.')}
            </Group>
            {youtube.data?.connected === false && (
              <p className="hint">유튜브에 연결하지 않았습니다. 연결은 PC의 영상 플랫폼 화면에서 합니다.</p>
            )}
          </Section>
        );
      }}
    </Loaded>
  );
}
