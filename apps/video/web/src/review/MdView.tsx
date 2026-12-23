import { mdBlocks } from '../lib/md-blocks.ts';

/** 단계 문서(md)를 앱 안에서 읽기 좋게 그린다: 제목, 목록, 표, 인용(내레이션), 문단. 글은 글로만 넣는다(HTML 로 읽지 않는다). */
export function MdView({ text }: { readonly text: string }) {
  return (
    <div className="mdv">
      {mdBlocks(text).map((b, i) => {
        switch (b.type) {
          case 'heading':
            return b.level === 1 ? <h3 key={i}>{b.text}</h3> : b.level === 2 ? <h4 key={i}>{b.text}</h4> : <h5 key={i}>{b.text}</h5>;
          case 'list':
            return b.ordered ? (
              <ol key={i}>
                {b.items.map((t, j) => (
                  <li key={j}>{t}</li>
                ))}
              </ol>
            ) : (
              <ul key={i}>
                {b.items.map((t, j) => (
                  <li key={j}>{t}</li>
                ))}
              </ul>
            );
          case 'table':
            return (
              <div key={i} className="mdv-table">
                <table>
                  <thead>
                    <tr>
                      {b.head.map((h, j) => (
                        <th key={j}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {b.rows.map((r, j) => (
                      <tr key={j}>
                        {r.map((c, k) => (
                          <td key={k}>{c}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          case 'quote':
            return <blockquote key={i}>{b.lines.join('\n')}</blockquote>;
          default:
            return <p key={i}>{b.lines.join('\n')}</p>;
        }
      })}
    </div>
  );
}
