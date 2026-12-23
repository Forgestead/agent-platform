import { type Scene, type ScenesData, type ScriptData, SHOT_LABELS, SHOT_TYPES, type ShotType } from '@api/stage-data.ts';
import { spans, timecode, timeRange } from '@api/timecode.ts';
import { appUrl } from '@forgestead/contract/base.ts';

import { fileUrl } from '../../lib/api.ts';
import { seconds } from '../../lib/format.ts';
import { imageRefs } from '../../lib/image-refs.ts';
import { SCENE_FIT_PERCENT, type ScenesFit, scenesFit } from '../../lib/time-fit.ts';
import { Item } from '../../review/Item.tsx';
import { Refs } from '../../review/Refs.tsx';
import { useReview } from '../../review/review-context.tsx';
import { Alert } from '../../ui/icons.tsx';
import { SegBar } from '../../ui/SegBar.tsx';

/** 촬영/화면 종류의 색은 종류에 붙는다(순위가 아니라). 여섯 종류라 범주 색 8개 안에서 고정 칸을 쓴다. */
function shotColor(shot: ShotType): string {
  return `var(--series-${SHOT_TYPES.indexOf(shot) + 1})`;
}

/** 초 차이를 `+5초`, `-1분 10초` 꼴로. */
function signed(diffSec: number): string {
  return `${diffSec > 0 ? '+' : '-'}${seconds(Math.abs(diffSec))}`;
}

/** 초 차이를 「5초 깁니다」, 「10초 짧습니다」 꼴로. */
function diffText(diffSec: number): string {
  return `${seconds(Math.abs(diffSec))} ${diffSec > 0 ? '깁니다' : '짧습니다'}`;
}

/**
 * 구성별 맞춤: 구성마다 장면 초 합 / 대본의 구성 초. 10% 넘게 다르면 주의색에 아이콘과 차이 글을 함께 단다
 * (막지 않는다 — 장면 저장 때 서버는 합을 보지 않는다).
 */
function SectionFits({ fit }: { readonly fit: ScenesFit }) {
  if (fit.sections.length === 0) {
    return null;
  }
  const off = fit.sections.filter((f) => f.off);
  return (
    <div className="fits" role="group" aria-label="구성별 장면 길이와 대본 길이">
      <span className="hint">구성별 장면 합 / 대본</span>
      {fit.sections.map((f) => (
        <span
          key={f.id}
          className={`badge num ${f.off ? 'wait' : 'gray'}`}
          title={
            f.off
              ? f.scenes === 0
                ? `「${f.name}」 구성에 장면이 없습니다.`
                : `「${f.name}」 구성의 장면 합이 대본보다 ${diffText(f.diffSec)}(${SCENE_FIT_PERCENT}% 넘게 다름).`
              : `「${f.name}」 구성: 장면 ${f.scenes}개`
          }
        >
          {f.off && <Alert />}
          {f.name} {seconds(f.sceneSec)} / {seconds(f.scriptSec)}
          {f.off && ` (${signed(f.diffSec)})`}
        </span>
      ))}
      {fit.unassigned.scenes > 0 && (
        <span className="badge num gray" title="대본의 구성을 가리키지 않는 장면입니다.">
          구성 없음 {seconds(fit.unassigned.seconds)}(장면 {fit.unassigned.scenes}개)
        </span>
      )}
      {off.length > 0 && (
        <span className="hint">
          장면 합이 대본과 {SCENE_FIT_PERCENT}% 넘게 다른 구성이 {off.length}개 있습니다. 편집에서 맞추거나 피드백으로 수정합니다.
        </span>
      )}
    </div>
  );
}

/** 장면 프레임: 화면 설명. 출처에 이미지 자료가 있으면 첫 이미지를 썸네일로 함께 보인다(누르면 새 탭에서 크게). */
function SceneFrame({ scene, color }: { readonly scene: Scene; readonly color: string }) {
  const review = useReview();
  const image = imageRefs(scene.sources, review.assetNames)[0];
  return (
    <div className={`frame ${image === undefined ? '' : 'has-img'}`}>
      {image !== undefined && (
        <a
          className="thumb"
          href={appUrl(fileUrl(review.projectId, `materials/${image}`))}
          target="_blank"
          rel="noreferrer"
          title={`${image} 크게 보기`}
        >
          <img
            src={appUrl(fileUrl(review.projectId, `materials/${image}`))}
            alt={`장면 ${scene.no} 이미지: ${image}`}
            loading="lazy"
            decoding="async"
          />
        </a>
      )}
      <span className="fv">
        <span className="swatch" style={{ background: color }} />
        <span>{scene.visual}</span>
      </span>
    </div>
  );
}

/** ⑤ 장면 본문: 장면 길이 띠(종류별 색 + 범례), 구성별 맞춤, 스토리보드 격자(타임코드, 화면 설명, 내레이션, 출처, 종류, 메모). */
export function ScenesBody({ data, script }: { readonly data: ScenesData; readonly script: ScriptData | null }) {
  const used = SHOT_TYPES.filter((t) => data.scenes.some((s) => s.shot === t));
  const sectionName = (id: string | null) => (id === null ? null : (script?.sections.find((s) => s.id === id)?.name ?? id));
  // 장면마다 영상 안의 시작~끝 시각(장면 초를 차례로 더한 값)
  const times = spans(data.scenes);
  // 장면 초 합을 대본(승인된 판)의 구성 초와 견준다. 대본이 없으면 견주지 않는다
  const fit = script === null ? null : scenesFit(data, script);
  return (
    <>
      <section className="card">
        <h2>
          장면 <span className="badge gray">{data.scenes.length}개</span>
          <span className="sp" />
          <span
            className={`badge num ${fit?.total.off === true ? 'wait' : ''}`}
            title={
              fit?.total.off === true ? `장면 합이 대본보다 ${diffText(fit.total.diffSec)}(${SCENE_FIT_PERCENT}% 넘게 다름).` : undefined
            }
          >
            {fit?.total.off === true && <Alert />}
            모두 {seconds(data.totalSec)}
            {script !== null && ` · 대본 ${seconds(script.totalSec)}`}
            {fit?.total.off === true && ` (${signed(fit.total.diffSec)})`}
          </span>
        </h2>
        <SegBar
          label="장면 길이(종류별 색)"
          parts={data.scenes.map((s, i) => ({
            key: String(s.no),
            value: s.seconds,
            color: shotColor(s.shot),
            label: `장면 ${s.no} ${SHOT_LABELS[s.shot]} ${timeRange(times[i]!)}`,
            tip: (
              <>
                <b>
                  장면 {s.no} · {SHOT_LABELS[s.shot]}
                </b>
                {timeRange(times[i]!)} · {seconds(s.seconds)} · {s.visual.length > 60 ? `${s.visual.slice(0, 60)}…` : s.visual}
              </>
            ),
          }))}
          axis={
            <>
              <span>0:00</span>
              <span>{timecode(data.totalSec)}</span>
            </>
          }
        />
        <div className="legend" style={{ marginTop: 10 }} aria-label="촬영/화면 종류">
          {used.map((t) => (
            <span key={t}>
              <span className="swatch" style={{ background: shotColor(t) }} />
              {SHOT_LABELS[t]} {data.scenes.filter((s) => s.shot === t).length}
            </span>
          ))}
        </div>
        {fit !== null && <SectionFits fit={fit} />}
      </section>
      <section className="sb" aria-label="스토리보드">
        {data.scenes.map((s, i) => (
          <Item
            key={s.no}
            itemKey={`scene:${s.no}`}
            title={
              <>
                <b>장면 {s.no}</b>
                <span className="tc" title="영상 안의 시작~끝 시각(장면 초를 차례로 더한 값)">
                  {timeRange(times[i]!)}
                </span>
              </>
            }
          >
            <SceneFrame scene={s} color={shotColor(s.shot)} />
            <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
              <span className="badge num">{seconds(s.seconds)}</span>
              <span className="badge">
                <span className="swatch" style={{ background: shotColor(s.shot), width: 8, height: 8 }} />
                {SHOT_LABELS[s.shot]}
              </span>
              {sectionName(s.sectionId) !== null && <span className="badge gray">구성: {sectionName(s.sectionId)}</span>}
            </div>
            {s.narration !== '' && (
              <div className="narr" style={{ fontSize: 13 }}>
                {s.narration}
              </div>
            )}
            <Refs refs={s.sources} />
            {s.note !== '' && <div className="hint">메모: {s.note}</div>}
          </Item>
        ))}
      </section>
    </>
  );
}
