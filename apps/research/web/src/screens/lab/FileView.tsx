import { appUrl } from '@forgestead/contract/base.ts';
import { mdLite } from '@forgestead/ui/md-lite.ts';
import { useState } from 'react';

import { api } from '../../lib/api.ts';
import { fileSize } from '../../lib/format.ts';
import { useResource } from '../../lib/resource.ts';
import { Skeleton } from '../../ui/bits.tsx';
import { External, X } from '../../ui/icons.tsx';

const IMAGE = /\.(png|jpe?g|gif|webp|svg)$/i;

/**
 * 파일 보기(읽기만). Markdown 은 읽기 모양과 원문을 오가고, 그림은 그대로, 큰 파일과 바이너리는 열기 단추만 둔다.
 * 고치기는 에이전트 작업(PR)으로만 한다.
 */
export function FileView({
  projectId,
  path,
  onClose,
}: {
  readonly projectId: number;
  readonly path: string;
  readonly onClose: () => void;
}) {
  const image = IMAGE.test(path);
  const res = useResource(image ? null : `h-text:${projectId}:${path}`, (signal) => api.harness.text(projectId, path, signal), {
    projectId,
    kinds: ['h-task'],
    delay: 1000,
  });
  const md = path.toLowerCase().endsWith('.md');
  const [raw, setRaw] = useState(false);
  const url = api.fileUrl(projectId, path);

  return (
    <section className="lab-file" aria-label={path}>
      <div className="lab-file-h">
        <code className="lab-file-p">{path}</code>
        <span className="sp" />
        {md ? (
          <button type="button" className="btn sm" onClick={() => setRaw((v) => !v)} aria-pressed={raw}>
            {raw ? '읽기 모양' : '원문'}
          </button>
        ) : null}
        <a className="btn sm" href={appUrl(url)} target="_blank" rel="noreferrer">
          <External /> 새 창
        </a>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="파일 닫기">
          <X size={14} />
        </button>
      </div>
      <div className="lab-file-b">
        {image ? (
          <img src={appUrl(url)} alt={path} className="lab-file-img" />
        ) : res.data === null ? (
          res.error === null ? (
            <Skeleton lines={6} />
          ) : (
            <div className="form-err">{res.error}</div>
          )
        ) : res.data.text === null ? (
          <p className="muted">
            {res.data.binary ? '바이너리 파일' : '큰 파일'}({fileSize(res.data.size)})이라 여기서 보이지 않습니다. 「새 창」으로 여세요.
          </p>
        ) : md && !raw ? (
          <div className="md md-doc" dangerouslySetInnerHTML={{ __html: mdLite(res.data.text) }} />
        ) : (
          <pre className="lab-code">{res.data.text}</pre>
        )}
      </div>
    </section>
  );
}
