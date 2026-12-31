import { usePoll } from '../../lib/poll.ts';
import { href } from '../../lib/route.ts';
import {
  actionLabel,
  type Episode,
  type EpisodeAction,
  episodeActions,
  episodeBusy,
  episodeLabel,
  episodeTitle,
  episodeTone,
  isSingle,
  type Lecture,
  needsLook,
} from '../../lib/video.ts';
import { Block, Fold, Folds, Foot, Lead } from '../../ui/Decide.tsx';
import { useHub } from '../../ui/hub-context.tsx';
import { Act, Badge, Empty, Head, Loaded, Note } from '../../ui/parts.tsx';
import { Check } from './Check.tsx';
import { Kit } from './Kit.tsx';
import { metaOf } from './Lecture.tsx';
import { Review } from './Review.tsx';
import { Short } from './Short.tsx';

const ASKS: Partial<Readonly<Record<EpisodeAction, string>>> = {
  publish: '영상을 공개할까요? 누구나 유튜브에서 볼 수 있습니다.',
  unpublish: '비공개로 바꿀까요?',
  unschedule: '공개 예약을 취소할까요? 비공개로 남습니다.',
  reupload: '다시 업로드할까요? 유튜브에 새 영상이 하나 더 생깁니다.',
  rerender: '영상을 다시 만들까요?',
};

/** 편 하나: 검증에서 지적한 것과 대본을 보고, 아래 단추로 다음 단계로 넘긴다 */
export function EpisodeScreen({ project, id }: { readonly project: number; readonly id: number }) {
  const hub = useHub();
  const poll = usePoll<Lecture>(
    `lecture:${project}`,
    () => hub.get('video', `/api/projects/${project}/lecture`),
    (l) => (l?.episodes.some(episodeBusy) === true ? 5000 : 12_000),
  );
  const youtube = usePoll<{ readonly connected: boolean }>('youtube', () => hub.get('video', '/api/youtube'), null);
  const found = poll.data?.episodes.find((x) => x.id === id);
  const actions = found === undefined ? [] : episodeActions(found, youtube.data?.connected === true);
  const run = async (e: Episode, a: EpisodeAction): Promise<string> => {
    const at = `/api/episodes/${e.id}`;
    if (a === 'publish' || a === 'unpublish') {
      await hub.act('video', 'PUT', `${at}/privacy`, { privacy: a === 'publish' ? 'public' : 'private' });
    } else if (a === 'unschedule') {
      await hub.act('video', 'PUT', `${at}/schedule`, { publishAt: null });
    } else {
      await hub.act('video', 'POST', `${at}/${a === 'write' ? 'write' : a === 'upload' || a === 'reupload' ? 'upload' : 'render'}`);
    }
    await poll.reload();
    return a === 'publish'
      ? '공개했습니다.'
      : a === 'unpublish'
        ? '비공개로 바꿨습니다.'
        : a === 'unschedule'
          ? '공개 예약을 취소했습니다.'
          : '작업을 시작했습니다.';
  };
  const button = (e: Episode, a: EpisodeAction, i: number) => {
    const ask =
      a === 'write' && e.visual !== null
        ? isSingle(e)
          ? '승인한 대본으로 화면과 영상을 새로 만들까요?'
          : '대본과 화면을 다시 만들까요? 지금 것은 새것으로 바뀝니다.'
        : ASKS[a];
    return (
      <Act
        key={a}
        kind={
          i === 0 && a !== 'unschedule' && !(a === 'render' && (e.check?.status === 'FOUND' || e.review?.status === 'FOUND'))
            ? 'main'
            : 'plain'
        }
        {...(ask === undefined ? {} : { ask })}
        run={() => run(e, a)}
      >
        {a === 'write' && e.visual === null && e.status === 'PLANNED' ? '대본과 화면 만들기' : actionLabel(e, a)}
      </Act>
    );
  };
  const look = needsLook(found?.check);
  return (
    <>
      <Head title={found === undefined || isSingle(found) ? '영상' : `${found.number}편`} back={href('video', project)}>
        {found !== undefined && <Badge tone={episodeTone(found)}>{episodeLabel(found)}</Badge>}
      </Head>
      <main>
        <Loaded from={poll}>
          {() =>
            found === undefined ? (
              <Empty>없는 영상입니다.</Empty>
            ) : (
              <>
                <Lead tag={metaOf(found)} title={found.visual === null ? episodeTitle(found) : (found.visual.title ?? found.title)}>
                  <p className="lead-note">{found.goal}</p>
                </Lead>
                {found.error !== null && (found.status === 'FAILED' || found.status === 'RENDERED') && (
                  <Note tone="fail">{found.error}</Note>
                )}
                {found.youtube !== null && (
                  <a className="btn plain wide" href={found.youtube.url} target="_blank" rel="noreferrer">
                    유튜브에서 보기
                  </a>
                )}
                {found.check != null && (
                  <Check
                    check={found.check}
                    fix={
                      episodeBusy(found)
                        ? null
                        : async (findings) => {
                            await hub.act('video', 'POST', `/api/episodes/${id}/fix`, { findings });
                            await poll.reload();
                            return '지적을 반영해 다시 만듭니다.';
                          }
                    }
                  />
                )}
                {found.review != null && (
                  <Review
                    review={found.review}
                    act={
                      episodeBusy(found)
                        ? null
                        : async (findings) => {
                            const at = `/api/episodes/${id}/review`;
                            await (findings === null
                              ? hub.act('video', 'POST', `${at}/accept`)
                              : hub.act('video', 'POST', `${at}/fix`, { findings }));
                            await poll.reload();
                            return findings === null ? '그대로 두기로 했습니다.' : '지적을 반영해 다시 만듭니다.';
                          }
                    }
                  />
                )}
                {found.kit != null && found.status === 'RENDERED' && <Kit e={found} kit={found.kit} reload={() => poll.reload()} />}
                {found.short != null && found.status === 'RENDERED' && <Short e={found} short={found.short} reload={() => poll.reload()} />}
                {found.visual !== null && (
                  <Block title={`대본 ${found.visual.scenes.length}장면`}>
                    <Folds>
                      {found.visual.scenes.map((s, i) => (
                        <Fold key={s.id} title={`${i + 1}. ${s.heading ?? '제목 없음'}`} open={i === 0}>
                          {s.beats.map((b, n) => (
                            <p key={n}>{b.say}</p>
                          ))}
                        </Fold>
                      ))}
                    </Folds>
                  </Block>
                )}
                {actions.length > 1 && <div className="actions">{actions.slice(1).map((a, i) => button(found, a, i + 1))}</div>}
              </>
            )
          }
        </Loaded>
      </main>
      {found !== undefined && actions[0] !== undefined && !(look && actions[0] === 'write') && <Foot>{button(found, actions[0], 0)}</Foot>}
    </>
  );
}
