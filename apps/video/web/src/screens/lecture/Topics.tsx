import type { EpisodeView, LectureSettings } from '@api/lecture.ts';
import { screenPath } from '@api/screens.ts';
import type { ProjectDetail } from '@api/types.ts';
import { appUrl } from '@forgestead/contract/base.ts';

import { api } from '../../lib/api.ts';
import { seconds } from '../../lib/format.ts';
import { isBusy, waitingTopicApproval } from '../../lib/lecture.ts';
import { onLink } from '../../lib/router.ts';
import { confirmAsk } from '../../ui/confirm.tsx';
import { Plan } from '../../ui/icons.tsx';
import { toastError } from '../../ui/toast.tsx';
import { Experience } from './Experience.tsx';
import { SettingsCard } from './SettingsCard.tsx';

/** 강의 ①: 정리 노트를 주제별 편으로 나누고, 승인을 켰으면 나눈 것을 보고 승인한다. */
export function Topics({
  detail,
  settings,
  list,
}: {
  readonly detail: ProjectDetail;
  readonly settings: LectureSettings;
  readonly list: readonly EpisodeView[];
}) {
  const projectId = detail.project.id;
  const notes = detail.briefs.length;
  const splitting = detail.project.activeJob?.kind === 'TOPICS';
  const blocked =
    notes === 0
      ? '정리 노트(md, txt)를 먼저 업로드하세요'
      : splitting || list.some(isBusy)
        ? '진행 중인 작업이 끝난 뒤 다시 시도하세요'
        : list.some((e) => e.visual !== null)
          ? '대본이 있는 편이 있어 다시 나눌 수 없습니다'
          : null;
  const split = async () => {
    if (list.length > 0 && !(await confirmAsk('주제를 다시 나눌까요?', '현재 편 목록을 삭제하고 새로 나눕니다.', '다시 나누기', 'plain'))) {
      return;
    }
    try {
      await api.splitTopics(projectId);
    } catch (e) {
      toastError(e);
    }
  };
  const approve = async () => {
    try {
      await api.writeAll(projectId);
    } catch (e) {
      toastError(e);
    }
  };
  const total = list.reduce((n, e) => n + e.targetSec, 0);
  return (
    <>
      {detail.project.category !== 'LECTURE' && list.length === 0 && (
        <div className="callout info">분류가 강의가 아닌 프로젝트입니다. 그래도 여러 편으로 나눠 만들 수 있습니다.</div>
      )}
      <section className="card lec-steps">
        <div className="row lec-bar">
          <h2>주제</h2>
          <span className="hint">
            {splitting ? '노트를 읽고 나누는 중입니다' : list.length === 0 ? '아직 없습니다' : `${list.length}편, 목표 ${seconds(total)}`}
          </span>
          <span className="sp" />
          {waitingTopicApproval(settings.approveTopics, list) && !splitting && (
            <button className="btn sm primary" onClick={() => void approve()}>
              주제 승인하고 대본 생성
            </button>
          )}
          <button
            className={`btn sm${list.length === 0 ? ' primary' : ''}`}
            disabled={blocked !== null}
            title={blocked ?? undefined}
            onClick={() => void split()}
          >
            {list.length === 0 ? '주제 나누기' : '다시 나누기'}
          </button>
        </div>
        {notes === 0 && (
          <p className="hint">
            강의 정리 노트(md, txt)를{' '}
            <a href={appUrl(screenPath({ screen: 'materials', projectId }))} onClick={onLink}>
              자료 화면
            </a>
            의 「설명」에 먼저 업로드하세요. 강의 자료(PDF, PPTX)는 참고용으로만 씁니다.
          </p>
        )}
        {list.length > 0 && (
          <ol className="lec-topics">
            {list.map((e) => (
              <li key={e.id}>
                <span className="lec-no">{e.number}편</span>
                <div>
                  <b>{e.title}</b>
                  <p className="hint">{e.goal}</p>
                  {e.covers.length > 0 && <p className="hint">다루는 내용: {e.covers.join(', ')}</p>}
                  {e.visual === null && <Experience ep={e} />}
                </div>
                <span className="hint nowrap">목표 {seconds(e.targetSec)}</span>
              </li>
            ))}
          </ol>
        )}
      </section>
      {list.length === 0 && (
        <div className="card empty">
          <div className="big">
            <Plan />
          </div>
          <b>정리 노트로 강의 영상을 만듭니다</b>
          <ol>
            <li>「주제 나누기」를 누르면 Claude가 노트에서 사람들이 궁금해할 질문을 찾아 5분 안팎의 영상으로 나눕니다.</li>
            <li>편마다 질문, 반전, 결론을 먼저 정하고 시청자 입장에서 지루한 곳을 고친 뒤 대본과 화면을 만듭니다.</li>
            <li>AI 음성을 입혀 유튜브에 비공개로 업로드합니다.</li>
            <li>중간에 확인하고 싶으면 아래 「진행 설정」에서 승인 단계를 활성화합니다.</li>
          </ol>
        </div>
      )}
      <SettingsCard
        projectId={projectId}
        projectName={detail.project.name}
        settings={settings}
        show={['approveTopics', 'checkContent', 'approveScripts', 'checkVideo', 'approvePublish', 'makeShorts', 'course']}
      />
    </>
  );
}
