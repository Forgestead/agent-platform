import { CHARS_PER_SECOND } from '@api/reading.ts';
import type { PlanData, ScriptData } from '@api/stage-data.ts';
import { spans, timeRange } from '@api/timecode.ts';
import { useContext, useState } from 'react';

import { chapters } from '../../lib/chapters.ts';
import { copyText } from '../../lib/clipboard.ts';
import { seconds } from '../../lib/format.ts';
import { silentSeconds, slackSeconds } from '../../lib/time-fit.ts';
import { Item } from '../../review/Item.tsx';
import { ReviewContext } from '../../review/review-context.tsx';
import { confirmAsk } from '../../ui/confirm.tsx';
import { Alert } from '../../ui/icons.tsx';
import { seriesColor } from '../../ui/SegBar.tsx';
import { tipHandlers } from '../../ui/tip.tsx';
import { toast } from '../../ui/toast.tsx';
import { PrompterButton } from '../prompter/Prompter.tsx';
import { ScriptEditor } from './ScriptEditor.tsx';

/**
 * 「챕터 복사」: 유튜브 설명란에 붙일 챕터 글(구성마다 `0:00 이름`)을 클립보드에 넣는다. 유튜브가 챕터로 보지 않을
 * 조건(구성 3개 미만, 10초 미만 구성)이면 복사 전에 알리고, 그래도 복사할 수 있다.
 */
export function ChapterCopy({ sections }: { readonly sections: ScriptData['sections'] }) {
  const copy = async () => {
    const c = chapters(sections);
    if (c.warnings.length > 0) {
      const go = await confirmAsk(
        '유튜브가 챕터로 보지 않을 수 있습니다',
        `${c.warnings.join('\n')}\n\n유튜브는 첫 줄이 0:00이고, 시각이 3개 이상이며, 챕터마다 10초 이상일 때 챕터로 나눕니다. 그대로 복사할까요?`,
        '그래도 복사',
        'plain',
      );
      if (!go) {
        return;
      }
    }
    if (await copyText(c.text)) {
      toast(`챕터 ${c.lines.length}줄을 복사했습니다. 유튜브 설명란에 붙이세요.`, 'ok');
    } else {
      toast('복사하지 못했습니다. 브라우저의 클립보드 권한을 확인하세요.', 'err');
    }
  };
  return (
    <button
      type="button"
      className="btn sm"
      onClick={() => void copy()}
      disabled={sections.length === 0}
      title="유튜브 설명란에 붙일 챕터 글(0:00 구성 이름)을 복사합니다. 시각은 배정한 초를 차례로 더한 값입니다."
    >
      챕터 복사
    </button>
  );
}

/**
 * ④ 대본 본문: 읽는 시간 미터 목록(구성마다 배정한 초를 눈금으로, 넘치면 상태색 + 아이콘 + 「넘침」 글)과
 * 구성 카드(내레이션, 화면 글). 읽는 시간은 서버가 공백을 뺀 글자 수 / 7 로 계산한 값이다.
 */
export function ScriptBody({ data, plan }: { readonly data: ScriptData; readonly plan: PlanData | null }) {
  const over = data.sections.filter((s) => s.overflow);
  const target = plan?.durationSec ?? null;
  // 모든 줄이 같은 눈금을 쓴다 — 구성끼리 길이를 견줄 수 있게.
  const scale = Math.max(0.1, ...data.sections.flatMap((s) => [s.seconds, s.readingSec]));
  // 구성마다 영상 안의 시작~끝 시각(배정한 초를 차례로 더한 값)
  const times = spans(data.sections);
  // 직접 고치기는 고칠 수 있는 판(현재 판, 피드백 가능)에서만 연다. 판을 바꾸면 저절로 닫힌다
  const review = useContext(ReviewContext);
  const [editingId, setEditingId] = useState<number | null>(null);
  const editing = review !== null && review.editable && editingId === review.version.id;
  return (
    <>
      <section className="card">
        <h2>
          읽는 시간
          <span className="sp" />
          <span className="hint" style={{ fontWeight: 400 }}>
            한국어 초당 {data.charsPerSec ?? CHARS_PER_SECOND}자(공백 제외) · 눈금은 배정한 초
          </span>
        </h2>
        <div className="stats" style={{ marginBottom: 14 }}>
          <div className="stat">
            <div className="l">배정 합계</div>
            <div className="v">{seconds(data.totalSec)}</div>
          </div>
          <div className="stat">
            <div className="l">읽는 시간 합계</div>
            <div className="v">{seconds(data.readingTotalSec)}</div>
          </div>
          <div className="stat" title="배정 합계에서 읽는 시간 합계를 뺀 값입니다. 말 없이 화면만 나가는 시간입니다.">
            <div className="l">말 없는 시간</div>
            <div className="v">{seconds(silentSeconds(data))}</div>
          </div>
          {target !== null && (
            <div className="stat">
              <div className="l">기획 목표</div>
              <div className="v">{seconds(target)}</div>
            </div>
          )}
          <div className="stat">
            <div className="l">넘친 구성</div>
            <div className="v" style={over.length > 0 ? { color: 'var(--err)' } : undefined}>
              {over.length}개
            </div>
          </div>
        </div>
        <div className="meters" role="list" aria-label="구성별 읽는 시간">
          {data.sections.map((s, i) => {
            const slack = slackSeconds(s);
            return (
              <div key={s.id} className="meter" role="listitem">
                <span className="mn" title={s.name}>
                  {i + 1}. {s.name}
                </span>
                <span
                  className="mt"
                  tabIndex={0}
                  aria-label={`${s.name}: 읽는 시간 ${seconds(s.readingSec)}, 배정 ${seconds(s.seconds)}${s.overflow ? ', 넘침' : ''}${slack === null ? '' : `, 여유 ${seconds(slack)}`}`}
                  {...tipHandlers(
                    <>
                      <b>
                        {i + 1}. {s.name} · {timeRange(times[i]!)}
                      </b>
                      읽는 시간 {seconds(s.readingSec)} / 배정 {seconds(s.seconds)}
                      {s.overflow && ` · ${seconds(Math.round((s.readingSec - s.seconds) * 10) / 10)} 넘침`}
                      {slack !== null && ` · 여유 ${seconds(slack)}`}
                    </>,
                  )}
                >
                  <i className={s.overflow ? 'over' : ''} style={{ width: `${(s.readingSec / scale) * 100}%` }} />
                  <span className="lim" style={{ left: `calc(${(s.seconds / scale) * 100}% - 1px)` }} />
                </span>
                <span className="mv">
                  {s.overflow ? (
                    <span className="ov">
                      <Alert /> 넘침
                    </span>
                  ) : null}{' '}
                  {seconds(s.readingSec)} / {seconds(s.seconds)}
                </span>
              </div>
            );
          })}
        </div>
      </section>
      <section className="card">
        <h2 className="wraph">
          구성별 대본 <span className="badge gray">{data.sections.length}개</span>
          <span className="sp" />
          {review?.editable === true && !editing && (
            <button
              type="button"
              className="btn sm"
              onClick={() => setEditingId(review.version.id)}
              title="내레이션, 화면 텍스트, 초를 직접 수정해 새 버전으로 저장합니다(구성의 틀은 그대로)"
            >
              직접 수정
            </button>
          )}
          <PrompterButton title={plan?.title ?? '대본'} sections={data.sections} charsPerSec={data.charsPerSec} />
          <ChapterCopy sections={data.sections} />
          <span className="badge num">
            총 {seconds(data.totalSec)} · 읽는 시간 {seconds(data.readingTotalSec)}
          </span>
        </h2>
        {editing ? (
          <ScriptEditor projectId={review.projectId} version={review.version} data={data} onDone={() => setEditingId(null)} />
        ) : (
          /* 구성마다 한 줄: 이름, 내레이션, 화면 글, 읽는 시간 / 배정(넘침). 좁은 화면에서는 줄이 세로로 쌓인다 */
          <div className="stable" role="table" aria-label="구성별 대본">
            <div className="srow shead" role="row">
              <span className="c-name">구성</span>
              <span className="c-narr">내레이션</span>
              <span className="c-ost">화면 텍스트</span>
              <span className="c-time">읽는 시간 / 배정</span>
            </div>
            {data.sections.map((s, i) => {
              const planned = plan?.sections.find((p) => p.id === s.id);
              const slack = slackSeconds(s);
              return (
                <Item
                  key={s.id}
                  className="srow"
                  itemKey={`section:${s.id}`}
                  title={
                    <span className="c-name">
                      <span className="row" style={{ gap: 6 }}>
                        <span className="swatch" style={{ background: seriesColor(i, data.sections.length) }} />
                        <b>
                          {i + 1}. {s.name}
                        </b>
                        <span className="badge gray">{s.id}</span>
                      </span>
                      <span className="tc" title="영상 안의 시작~끝 시각(배정한 초를 차례로 더한 값)">
                        {timeRange(times[i]!)}
                      </span>
                      {planned !== undefined && <span className="hint">기획: {planned.summary}</span>}
                    </span>
                  }
                  aside={
                    <span className="c-time">
                      <span className="badge num" title="읽는 시간 / 배정">
                        {seconds(s.readingSec)} / {seconds(s.seconds)}
                      </span>
                      {s.overflow && (
                        <span className="over-note">
                          <Alert /> {seconds(Math.round((s.readingSec - s.seconds) * 10) / 10)} 넘침
                        </span>
                      )}
                      {/* 읽는 시간이 배정의 절반 아래: 화면만 보여 주는 구간일 수 있어 오류색을 쓰지 않는다 */}
                      {slack !== null && (
                        <span
                          className="slack-note"
                          title="읽는 시간이 배정한 초의 절반에 못 미칩니다. 화면만 보여 주는 구간이면 그대로 둡니다."
                        >
                          여유 {seconds(slack)}
                        </span>
                      )}
                    </span>
                  }
                >
                  <div className="c-narr narr">{s.narration}</div>
                  <div className="c-ost ost">{s.onScreenText === '' ? <span className="muted">(없음)</span> : s.onScreenText}</div>
                </Item>
              );
            })}
            <div className="srow sfoot" role="row">
              <span className="c-name">합계</span>
              <span className="c-narr">
                {over.length > 0 ? `넘친 구성 ${over.length}개` : '넘친 구성 없음'} · 말 없는 시간 {seconds(silentSeconds(data))}
              </span>
              <span className="c-ost" />
              <span className="c-time num">
                {seconds(data.readingTotalSec)} / {seconds(data.totalSec)}
              </span>
            </div>
          </div>
        )}
      </section>
    </>
  );
}
