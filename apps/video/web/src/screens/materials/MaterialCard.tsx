import type { AssetView } from '@api/types.ts';
import { appUrl } from '@forgestead/contract/base.ts';

import { api, fileUrl } from '../../lib/api.ts';
import { bytes } from '../../lib/format.ts';
import { drawer } from '../../shell/drawer-store.ts';
import { confirmAsk } from '../../ui/confirm.tsx';
import { toast, toastError } from '../../ui/toast.tsx';
import { AssetComment } from './AssetComment.tsx';

export function typeOf(a: AssetView): { readonly cls: string; readonly label: string } {
  if (a.mime === 'application/pdf') {
    return { cls: 'pdf', label: 'PDF' };
  }
  if (a.mime.startsWith('image/')) {
    return { cls: 'img', label: 'IMG' };
  }
  if (a.kind === 'BRIEF') {
    return { cls: 'txt', label: a.file.toLowerCase().endsWith('.md') ? 'MD' : 'TXT' };
  }
  return { cls: 'pptx', label: 'PPT' };
}

const STATUS: Readonly<Record<AssetView['status'], { readonly cls: string; readonly label: string }>> = {
  NEW: { cls: 'wait', label: '분석 대기' },
  ANALYZING: { cls: 'run', label: '분석 중' },
  DONE: { cls: 'ok', label: '분석 완료' },
  FAILED: { cls: 'err', label: '분석 실패' },
};

/** 자료 카드: 파일 정보, 분석 상태, 요약, 핵심 포인트 칩, 쓸 만한 곳(쪽/슬라이드), 사람의 코멘트, 열기·다시 분석·지우기. */
export function MaterialCard({ a }: { readonly a: AssetView }) {
  const t = typeOf(a);
  const st = STATUS[a.status];
  const unit = t.cls === 'pptx' ? '장' : '쪽';
  const retry = async () => {
    try {
      await api.retryAsset(a.id);
      toast(`${a.file}을 다시 분석합니다.`, 'ok');
    } catch (e) {
      toastError(e);
    }
  };
  const remove = async () => {
    if (!(await confirmAsk(`${a.file} 삭제`, '파일과 분석 기록을 삭제합니다. 분석 중이면 멈춥니다.'))) {
      return;
    }
    try {
      await api.deleteAsset(a.id);
    } catch (e) {
      toastError(e);
    }
  };
  return (
    <div className="acard">
      <div className="ah">
        <span className={`fi ${t.cls}`}>{t.label}</span>
        <span className="fn" title={a.file}>
          {a.file}
        </span>
        <span className="fs">
          {a.pages !== null && `${a.pages}${unit} · `}
          {bytes(a.size)}
        </span>
        <span className="sp" />
        <span className={`badge ${st.cls}`}>
          {a.status === 'ANALYZING' && <span className="spin" />}
          {st.label}
        </span>
      </div>
      {t.cls === 'img' && (
        <a className="thumb" href={appUrl(fileUrl(a.projectId, a.path))} target="_blank" rel="noreferrer" title={`${a.file} 크게 보기`}>
          <img src={appUrl(fileUrl(a.projectId, a.path))} alt={a.analysis?.summary ?? a.file} loading="lazy" decoding="async" />
        </a>
      )}
      {a.analysis !== null && (
        <>
          <div className="sum">{a.analysis.summary}</div>
          <div className="kp" aria-label="핵심 포인트">
            {a.analysis.keyPoints.map((k, i) => (
              <span key={i} className="chip">
                {k}
              </span>
            ))}
          </div>
          {a.analysis.usefulSpots.length > 0 && (
            <div className="spots" aria-label="쓸 만한 곳">
              {a.analysis.usefulSpots.map((s, i) => (
                <div key={i}>
                  <span className="pg">{s.page === null ? '전체' : `${s.page}${unit}`}</span>
                  {s.note}
                </div>
              ))}
            </div>
          )}
        </>
      )}
      {a.status === 'FAILED' && a.error !== null && <div className="err">{a.error}</div>}
      <AssetComment a={a} />
      <div className="acts">
        <a className="btn sm" href={appUrl(fileUrl(a.projectId, a.path))} target="_blank" rel="noreferrer">
          열기
        </a>
        {a.extractedFile !== null && (
          <a
            className="btn sm"
            href={appUrl(fileUrl(a.projectId, a.extractedFile))}
            target="_blank"
            rel="noreferrer"
            title="서버가 뽑은 슬라이드 글과 발표자 노트"
          >
            추출한 텍스트
          </a>
        )}
        {a.jobId !== null && (
          <button className="btn sm" onClick={() => drawer.open(a.jobId)}>
            활동
          </button>
        )}
        {(a.status === 'FAILED' || a.status === 'DONE') && (
          <button className="btn sm" onClick={retry}>
            다시 분석
          </button>
        )}
        <span style={{ flex: 1 }} />
        <button className="btn sm danger" onClick={remove}>
          삭제
        </button>
      </div>
    </div>
  );
}
