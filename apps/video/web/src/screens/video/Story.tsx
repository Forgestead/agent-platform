import { AUDIENCE_KIND_LABELS, type AudienceFinding, type StoryView } from '@api/story.ts';

import { storyBadge } from '../../lib/story.ts';

/** 대본보다 먼저 정한 이야기(질문, 있으면 반전, 결론)와, 노트를 보지 않은 다른 에이전트가 시청자로서 본 결과. */
export function StoryBody({ story }: { readonly story: StoryView }) {
  const badge = storyBadge(story);
  const { audience } = story;
  return (
    <div className="chk">
      <div className="row chk-head">
        <b>이야기</b>
        <span className={`badge ${badge.cls}`}>{badge.label}</span>
        <span className="hint chk-sum">
          {audience === null ? '시청자 점검을 끝내지 못했습니다. 대본을 다시 생성하면 다시 점검합니다.' : audience.summary}
        </span>
      </div>
      <dl className="lec-story">
        <dt>질문</dt>
        <dd>{story.question}</dd>
        {story.twist !== null && (
          <>
            <dt>반전</dt>
            <dd>{story.twist}</dd>
          </>
        )}
        <dt>결론</dt>
        <dd>{story.answer}</dd>
      </dl>
      {audience !== null && audience.findings.length > 0 && <Findings list={audience.findings} />}
      <details>
        <summary>추천 제목 {story.titles.length}개</summary>
        <ol className="lec-narr">
          {story.titles.map((t) => (
            <li key={t.title}>
              <b>{t.title}</b> <span className="hint">{t.why}</span>
            </li>
          ))}
        </ol>
        <p className="hint">첫 제목에 맞춰 대본을 썼습니다. 업로드할 제목은 「공개 준비」에서 선택합니다.</p>
      </details>
      {audience !== null && audience.fixed.length > 0 && (
        <details>
          <summary>이미 고친 지루한 곳 {audience.fixed.length}개</summary>
          <Findings list={audience.fixed} />
        </details>
      )}
    </div>
  );
}

function Findings({ list }: { readonly list: readonly AudienceFinding[] }) {
  return (
    <ul className="chk-list">
      {list.map((f, i) => (
        <li key={i}>
          <div className="chk-item">
            <div>
              <span className="badge wait">{AUDIENCE_KIND_LABELS[f.kind]}</span> <q>{f.quote}</q>
            </div>
            <div>{f.reason}</div>
            <div>제안: {f.suggestion}</div>
          </div>
        </li>
      ))}
    </ul>
  );
}
