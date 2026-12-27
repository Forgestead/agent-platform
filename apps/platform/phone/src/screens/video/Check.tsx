import { checkLabel, VERDICTS, type VideoCheck } from '../../lib/video.ts';
import { Block } from '../../ui/Decide.tsx';
import { Act, Badge } from '../../ui/parts.tsx';

/** 내용 검증 결과: 무엇을 어떻게 고칠지 먼저, 이유와 대조한 곳은 작게. 지적을 골라서 반영하는 것은 PC 에서 하고, 여기서는 모두 반영한다. */
export function Check({ check, fix }: { readonly check: VideoCheck; readonly fix: ((all: readonly number[]) => Promise<string>) | null }) {
  const st = checkLabel(check);
  const { findings } = check;
  return (
    <Block title="내용 검증">
      <p className="check-top">
        <Badge tone={st.tone}>{st.label}</Badge>
        <span className="muted">{check.status === 'FAILED' ? check.error : (check.summary ?? '노트, 자료와 대조하고 있습니다.')}</span>
      </p>
      {findings.map((f, i) => (
        <div className="finding" key={i}>
          <b>「{f.quote}」</b>
          <p>{f.suggestion}</p>
          <small>
            {VERDICTS[f.verdict] ?? f.verdict}: {f.reason} ({f.source})
          </small>
        </div>
      ))}
      {findings.length > 0 && fix !== null && (
        <Act kind="main" run={() => fix(findings.map((_, i) => i))}>
          지적을 모두 반영해 다시 만들기
        </Act>
      )}
    </Block>
  );
}
