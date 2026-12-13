import { useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { app } from '../../lib/store.ts';
import { toast } from '../../ui/toast.tsx';

/** 서버와 같은 한도(설계 5.4: 최대 100MB). 넘으면 보내지 않고 이유를 알린다. */
export const MAX_PDF_BYTES = 100 * 1024 * 1024;

export interface UploadProgress {
  readonly total: number;
  readonly done: number;
  readonly current: string;
}

/** 보내기 전에 거를 이유(확장자, 크기). 괜찮으면 null. */
export function precheck(file: File): string | null {
  if (!/\.pdf$/i.test(file.name)) {
    return 'PDF(.pdf) 파일이 아닙니다.';
  }
  if (file.size === 0) {
    return '빈 파일입니다.';
  }
  if (file.size > MAX_PDF_BYTES) {
    return `100MB 를 넘습니다(${Math.round(file.size / 1024 / 1024)}MB).`;
  }
  return null;
}

/**
 * PDF 여러 개를 한 파일씩 순서대로 올린다(서버 요청 크기 한도 때문). 파일별 거부 이유는 토스트로, 끝나면 모아서 알린다.
 * 올린 PDF 마다 서버가 분석 작업을 접수한다.
 */
export function useUploader(projectId: number, onDone: () => void) {
  const [progress, setProgress] = useState<UploadProgress | null>(null);

  const upload = async (files: readonly File[]) => {
    if (files.length === 0 || progress !== null) {
      return;
    }
    let added = 0;
    let failed = 0;
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      if (f === undefined) {
        continue;
      }
      setProgress({ total: files.length, done: i, current: f.name });
      const bad = precheck(f);
      if (bad !== null) {
        failed++;
        toast(`${f.name}: ${bad}`, 'err');
        continue;
      }
      try {
        const r = await api.references.upload(projectId, f);
        added += r.added.length;
        for (const e of r.errors) {
          failed++;
          toast(`${e.name}: ${e.error}`, 'err');
        }
      } catch (e) {
        failed++;
        toast(`${f.name}: ${errorText(e)}`, 'err');
      }
    }
    setProgress(null);
    onDone();
    void app.loadActive();
    if (added > 0) {
      toast(`PDF ${added}개를 서재에 넣었습니다. Claude 가 하나씩 분석합니다${failed > 0 ? `(${failed}개는 넣지 못함)` : ''}.`, 'ok');
    } else if (failed > 0 && files.length > 1) {
      toast(`PDF ${failed}개를 모두 넣지 못했습니다. 위 이유를 확인하세요.`, 'warn');
    }
  };

  return { progress, upload };
}

/** 끌어 놓은 것 중 파일만. */
export function droppedFiles(dt: DataTransfer | null): File[] {
  return dt === null ? [] : [...dt.files];
}
