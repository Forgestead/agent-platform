import type { CsvView, FileView } from '@api/views.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { ago, fileSize, fullTime } from '../../lib/format.ts';
import { Download, External, Folder, Image, Table } from '../../ui/icons.tsx';

/**
 * 만든 파일 미리보기: 그림은 이미지로, csv 는 펼치면 앞 50행 표로, 그 밖은 이름·크기·내려받기.
 * Claude 가 결과로 꼽은 파일(`artifacts`)은 「결과」 표시를 붙인다.
 */
export function Files({
  projectId,
  files,
  artifacts,
}: {
  readonly projectId: number;
  readonly files: readonly FileView[];
  readonly artifacts: readonly string[];
}) {
  const images = files.filter((f) => f.kind === 'image');
  const csvs = files.filter((f) => f.kind === 'csv');
  const others = files.filter((f) => f.kind === 'other');
  const isArtifact = (f: FileView) =>
    artifacts.some((a) => a === f.path || f.path.endsWith(`/${a}`) || a.endsWith(`/${f.name}`) || a === f.name);
  return (
    <section className="card" aria-labelledby="ed-files-h">
      <h2 className="card-h" id="ed-files-h">
        <span className="ic">
          <Folder size={14} />
        </span>
        만든 파일
        <span className="n">{files.length}</span>
      </h2>
      {files.length === 0 ? (
        <div className="hint">실험 폴더에 아직 파일이 없습니다. 실행하면 코드, 결과, 그림이 여기에 보입니다.</div>
      ) : null}

      {images.length > 0 ? (
        <div className="files-sec">
          <div className="files-l">
            <Image size={13} /> 그림 {images.length}
          </div>
          <div className="img-grid">
            {images.map((f) => (
              <figure key={f.path} className="img-fig">
                <a
                  href={appUrl(api.fileUrl(projectId, f.path))}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={`${f.name} 크게 보기(새 탭)`}
                >
                  <img src={appUrl(`${api.fileUrl(projectId, f.path)}&v=${f.modifiedAt}`)} alt={f.name} loading="lazy" />
                </a>
                <figcaption>
                  <span className="mono">{f.name}</span>
                  {isArtifact(f) ? <span className="chip sm accent">결과</span> : null}
                </figcaption>
              </figure>
            ))}
          </div>
        </div>
      ) : null}

      {csvs.length > 0 ? (
        <div className="files-sec">
          <div className="files-l">
            <Table size={13} /> 표(csv) {csvs.length}
          </div>
          {csvs.map((f) => (
            <CsvPreview key={f.path} projectId={projectId} f={f} artifact={isArtifact(f)} />
          ))}
        </div>
      ) : null}

      {others.length > 0 ? (
        <div className="files-sec">
          <div className="files-l">
            <Folder size={13} /> 그 밖의 파일 {others.length}
          </div>
          <table className="tbl files-tbl">
            <tbody>
              {others.map((f) => (
                <tr key={f.path}>
                  <td className="mono f-name">
                    {f.name} {isArtifact(f) ? <span className="chip sm accent">결과</span> : null}
                  </td>
                  <td className="num muted">{fileSize(f.size)}</td>
                  <td className="muted" title={fullTime(f.modifiedAt)}>
                    {ago(f.modifiedAt)}
                  </td>
                  <td className="f-act">
                    <a
                      className="icon-btn sm bare"
                      href={appUrl(api.fileUrl(projectId, f.path, true))}
                      download={f.name}
                      aria-label={`${f.name} 다운로드`}
                      title="다운로드"
                    >
                      <Download />
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}

function CsvPreview({ projectId, f, artifact }: { readonly projectId: number; readonly f: FileView; readonly artifact: boolean }) {
  const [data, setData] = useState<CsvView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = () => {
    if (data !== null) {
      return;
    }
    api
      .csv(projectId, f.path)
      .then(setData)
      .catch((e: unknown) => setErr(errorText(e)));
  };
  const [head, ...rows] = data?.rows ?? [];
  return (
    <details
      className="fold csv"
      onToggle={(e) => {
        if (e.currentTarget.open) {
          load();
        }
      }}
    >
      <summary>
        <span className="mono">{f.name}</span>
        <span className="muted"> · {fileSize(f.size)}</span>
        {artifact ? <span className="chip sm accent">결과</span> : null}
      </summary>
      <div className="fold-body">
        {err !== null ? (
          <div className="callout err">표를 불러오지 못했습니다: {err}</div>
        ) : data === null ? (
          <div className="hint">불러오는 중…</div>
        ) : (
          <>
            <div className="tscroll csv-scroll">
              <table className="tbl csv-tbl">
                {head === undefined ? null : (
                  <thead>
                    <tr>
                      {head.map((h, i) => (
                        <th key={i}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                )}
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={i}>
                      {r.map((c, j) => (
                        <td key={j}>{c}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="row csv-foot">
              <span className="hint">{data.truncated ? '앞 50행만 보입니다.' : `${rows.length}행`}</span>
              <span className="sp" />
              <a className="btn xs" href={appUrl(api.fileUrl(projectId, f.path))} target="_blank" rel="noopener noreferrer">
                <External size={11} /> 열기
              </a>
              <a className="btn xs" href={appUrl(api.fileUrl(projectId, f.path, true))} download={f.name}>
                <Download size={11} /> 다운로드
              </a>
            </div>
          </>
        )}
      </div>
    </details>
  );
}
