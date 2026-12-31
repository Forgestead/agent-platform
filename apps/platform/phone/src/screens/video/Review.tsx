import { REVIEW_KINDS, reviewFixes, reviewLabel, reviewWaits, type VideoReview } from '../../lib/video.ts';
import { Block } from '../../ui/Decide.tsx';
import { Act, Badge } from '../../ui/parts.tsx';

/** 영상 검증 결과. `act` 에 차례 번호를 주면 반영하고 null 을 주면 그대로 둔다. 골라서 반영하는 것과 정지 화면 보기는 PC 에서 한다. */
export function Review({
  review,
  act,
}: {
  readonly review: VideoReview;
  readonly act: ((findings: readonly number[] | null) => Promise<string>) | null;
}) {
  const st = reviewLabel(review);
  const fixes = reviewFixes(review);
  return (
    <Block title="영상 검증">
      <p className="check-top">
        <Badge tone={st.tone}>{st.label}</Badge>
        <span className="muted">{review.error ?? review.summary ?? '정지 화면을 확인하고 있습니다.'}</span>
      </p>
      {review.findings.map((f, i) => (
        <div className="finding" key={i}>
          <b>{f.reason}</b>
          <p>{f.suggestion}</p>
          <small>{REVIEW_KINDS[f.kind] ?? f.kind}</small>
        </div>
      ))}
      {review.opinions.length > 0 && <p className="hint">참고 의견: {review.opinions.map((o) => o.text).join(' ')}</p>}
      {act !== null && reviewWaits(review) && (
        <div className="actions">
          {review.status === 'FOUND' && fixes.length > 0 && (
            <Act kind="main" run={() => act(fixes)}>
              지적을 모두 반영해 다시 만들기
            </Act>
          )}
          <Act kind="plain" run={() => act(null)}>
            그대로 두기
          </Act>
        </div>
      )}
    </Block>
  );
}
