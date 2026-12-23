import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

/**
 * Claude 의 답과 문서. HTML 은 그리지 않는다(react-markdown 기본). 그림은 바깥 서버를 부르지 않도록 글로 바꾼다.
 */
export function Md({ text }: { readonly text: string }) {
  return (
    <div className="md">
      <Markdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children }) =>
            href !== undefined && /^https?:\/\//.test(href) ? (
              <a href={href} target="_blank" rel="noreferrer">
                {children}
              </a>
            ) : (
              <span>{children}</span>
            ),
          img: ({ alt }) => <em>[그림: {alt ?? ''}]</em>,
          table: ({ children }) => (
            <div className="table">
              <table>{children}</table>
            </div>
          ),
        }}
      >
        {text}
      </Markdown>
    </div>
  );
}

/** 긴 글은 접어 둔다 */
export function LongMd({ text, open = 900 }: { readonly text: string; readonly open?: number }) {
  if (text.length <= open) {
    return <Md text={text} />;
  }
  return (
    <details className="long">
      <summary>전체 보기({text.length.toLocaleString('ko-KR')}자)</summary>
      <Md text={text} />
    </details>
  );
}

/** 바뀐 줄이 보이는 diff */
export function DiffText({ text }: { readonly text: string }) {
  return (
    <pre className="diff">
      {text.split('\n').map((l, i) => (
        <span
          key={i}
          className={
            l.startsWith('+') ? 'add' : l.startsWith('-') ? 'del' : l.startsWith('@@') || l.startsWith('diff ') ? 'hunk' : undefined
          }
        >
          {l + '\n'}
        </span>
      ))}
    </pre>
  );
}

/** 승인 요청의 바꿀 내용: diff 면 줄 그대로, 아니면 글로 */
export function Proposal({ text }: { readonly text: string }) {
  return /^(diff --git |--- |@@ )/m.test(text) && /^[+-]/m.test(text) ? <DiffText text={text} /> : <LongMd text={text} open={1500} />;
}
