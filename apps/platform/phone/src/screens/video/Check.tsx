import { checkLabel, VERDICTS, type VideoCheck } from '../../lib/video.ts';
import { Act, Badge } from '../../ui/parts.tsx';

/** 내용 검증 결과. 지적을 골라서 반영하는 것은 PC 화면에서 하고, 여기서는 모두 반영한다. */
export function Check({ check, fix }: { readonly check: VideoCheck; readonly fix: ((all: readonly number[]) => Promise<string>) | null }) {
  const st = checkLabel(check);
  const { findings } = check;
  return (
    <details open={check.status === 'FOUND'}>
      <summary>
        내용 검증 <Badge tone={st.tone}>{st.label}</Badge>
      </summary>
      <p className="muted">{check.status === 'FAILED' ? check.error : (check.summary ?? '노트, 자료와 대조하고 있습니다.')}</p>
      {findings.map((f, i) => (
        <div key={i}>
          <p>
            <b>{VERDICTS[f.verdict] ?? f.verdict}</b>: 「{f.quote}」
          </p>
          <p>{f.reason}</p>
          <p className="muted">
            대조한 곳: {f.source}. 제안: {f.suggestion}
          </p>
        </div>
      ))}
      {findings.length > 0 && fix !== null && (
        <Act kind="main" run={() => fix(findings.map((_, i) => i))}>
          지적 모두 반영해 다시 만들기
        </Act>
      )}
    </details>
  );
}
