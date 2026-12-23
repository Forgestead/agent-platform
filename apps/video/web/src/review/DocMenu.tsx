import { STAGE_LABELS, type StageName } from '@api/stage-data.ts';
import type { VersionView } from '@api/types.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { useEffect, useRef, useState } from 'react';

import { api, exportUrl } from '../lib/api.ts';
import { copyText } from '../lib/clipboard.ts';
import { Doc } from '../ui/icons.tsx';
import { Menu, type MenuItem } from '../ui/Menu.tsx';
import { toast, toastError } from '../ui/toast.tsx';
import { MdView } from './MdView.tsx';

/**
 * 검토 막대의 「문서」 메뉴: 단계 문서를 앱 안에서 보기, md 받기, 장면이면 장면표(CSV), 대본이면 낭독 글(txt).
 * 파일은 서버가 기록에서 그때 만든다(`/export?format=`). 지난 판도 내보낼 수 있다.
 */
export function DocMenu({
  projectId,
  stage,
  version,
}: {
  readonly projectId: number;
  readonly stage: StageName;
  readonly version: VersionView;
}) {
  const [doc, setDoc] = useState<string | null>(null);
  const label = `${STAGE_LABELS[stage]} v${version.version}`;
  const url = (format: 'csv' | 'txt' | 'md') => exportUrl(projectId, stage, version.id, format);
  const view = async () => {
    try {
      setDoc(await api.exportText(projectId, stage, version.id, 'md'));
    } catch (e) {
      toastError(e);
    }
  };
  const items: MenuItem[] = [
    { key: 'view', label: '문서 보기', hint: '이 화면에서 단계 문서를 읽습니다', onSelect: () => void view() },
    { key: 'md', label: '문서 받기 (.md)', hint: version.markdownPath, href: url('md'), download: true },
    ...(stage === 'SCENES'
      ? [
          {
            key: 'csv',
            label: '장면표 받기 (.csv)',
            hint: '번호, 시작, 끝, 초, 종류, 구성, 화면, 내레이션, 자료, 메모',
            href: url('csv'),
            download: true,
          },
        ]
      : []),
    ...(stage === 'SCRIPT'
      ? [{ key: 'txt', label: '낭독용 대본 다운로드 (.txt)', hint: '구성 제목과 내레이션만', href: url('txt'), download: true }]
      : []),
  ];
  return (
    <>
      <Menu
        label={
          <>
            <Doc /> 문서
          </>
        }
        title={`${label} 문서 보기와 내보내기`}
        items={items}
      />
      {doc !== null && <DocDialog title={`${label} 문서`} text={doc} downloadUrl={url('md')} onClose={() => setDoc(null)} />}
    </>
  );
}

/** 단계 문서를 앱 안에서 보는 창. md 를 표와 목록으로 그리고 테마 색을 따른다. md 글 그대로 복사하거나 내려받을 수 있다. */
function DocDialog(props: { readonly title: string; readonly text: string; readonly downloadUrl: string; readonly onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d !== null && !d.open) {
      d.showModal();
      // showModal 은 첫 단추(「복사」)에 초점을 준다. autoFocus 는 그보다 먼저 불려 듣지 않으므로 연 뒤에 옮긴다
      closeButton.current?.focus();
    }
  }, []);
  const copy = async () => {
    if (await copyText(props.text)) {
      toast('문서를 복사했습니다.', 'ok');
    } else {
      toast('복사하지 못했습니다. 텍스트를 직접 선택해 복사하세요.', 'err');
    }
  };
  return (
    <dialog ref={ref} className="confirm docdlg" onClose={props.onClose} aria-label={props.title}>
      <div className="dochead">
        <b style={{ fontSize: 15 }}>{props.title}</b>
        <span className="sp" />
        <button className="btn sm" onClick={() => void copy()}>
          복사
        </button>
        <a className="btn sm" href={appUrl(props.downloadUrl)} download="">
          받기 (.md)
        </a>
        <button ref={closeButton} className="btn sm primary" onClick={() => ref.current?.close()}>
          닫기
        </button>
      </div>
      <div className="docbody" tabIndex={0} aria-label="단계 문서">
        <MdView text={props.text} />
      </div>
    </dialog>
  );
}
