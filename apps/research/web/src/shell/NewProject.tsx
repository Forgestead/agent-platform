import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react';

import { api, type Carry, errorText } from '../lib/api.ts';
import { looksAbsolute } from '../lib/format.ts';
import { hrefOf, navigate } from '../lib/router.ts';
import { app } from '../lib/store.ts';
import { ChevronRight, Folder, Target } from '../ui/icons.tsx';
import { toast } from '../ui/toast.tsx';
import { closeDialog, openDialog } from './dialogs.ts';

/** 새 프로젝트의 두 갈래. 환영 화면과 등록 창이 함께 쓴다. */
export function ProjectChoice() {
  return (
    <div className="np-choice">
      <button type="button" className="np-card" onClick={() => openDialog('open-project')}>
        <Folder size={20} />
        <span>
          <b>기존 연구 열기</b>
          <span>진행 중인 연구 폴더를 그대로 등록합니다. 문헌, 실험, 대화를 바로 쓸 수 있습니다.</span>
        </span>
        <ChevronRight size={15} />
      </button>
      <button type="button" className="np-card" onClick={() => openDialog('start-project')}>
        <Target size={20} />
        <span>
          <b>새 연구 시작하기</b>
          <span>주제만 있어도 됩니다. 핵심 주장을 정하고 범위와 판정 기준을 담은 기준 문서까지 만듭니다.</span>
        </span>
        <ChevronRight size={15} />
      </button>
    </div>
  );
}

/** 폴더와 이름을 받아 등록한다. `start` 면 폴더가 없을 때 만들고 방향 잡기로 간다. `carry` 는 앞 연구에서 이어받을 것, `children` 은 그것을 고르는 칸이다. */
export function NewProjectForm({
  start,
  carry,
  children,
}: {
  readonly start: boolean;
  readonly carry?: Carry;
  readonly children?: ReactNode;
}) {
  const [path, setPath] = useState('');
  const [name, setName] = useState('');
  const [overview, setOverview] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [picking, setPicking] = useState(false);
  const picker = useRef<AbortController | null>(null);
  // 등록 창을 닫으면 폴더 선택 창도 닫는다
  useEffect(() => () => picker.current?.abort(), []);

  const pick = async () => {
    // 다시 누르면 앞의 창을 닫고 새로 띄운다(다른 창 뒤에 가려졌을 때)
    picker.current?.abort();
    const mine = new AbortController();
    picker.current = mine;
    setPicking(true);
    setErr('');
    try {
      const r = await api.projects.pickFolder(mine.signal);
      if (picker.current === mine && r.path !== null) {
        setPath(r.path);
        setErr(r.problem ?? '');
      }
    } catch (e) {
      if (picker.current === mine && !mine.signal.aborted) {
        setErr(errorText(e));
      }
    } finally {
      if (picker.current === mine) {
        picker.current = null;
        setPicking(false);
      }
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const p = path.trim();
    if (p === '') {
      setErr('연구 폴더를 선택해 주세요.');
      return;
    }
    if (!looksAbsolute(p)) {
      setErr('절대 경로로 입력해 주세요(예: /Users/나/연구/졸업논문, ~/연구/졸업논문).');
      return;
    }
    setBusy(true);
    setErr('');
    try {
      const r = await api.projects.create(
        p,
        name.trim() === '' ? null : name.trim(),
        start ? { setup: true, ...(carry === undefined ? {} : { carry }) } : { overview },
      );
      await app.loadProjects(r.project.id);
      void app.loadActive();
      closeDialog();
      if (start) {
        navigate(hrefOf('start'));
        return;
      }
      toast(
        r.job === null
          ? `「${r.project.name}」 프로젝트를 등록했습니다.`
          : `「${r.project.name}」 프로젝트를 등록했습니다. Claude가 폴더를 읽고 연구 개요 초안(RESEARCH.md)을 씁니다.`,
        'ok',
      );
    } catch (e2) {
      setErr(errorText(e2));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(e) => void submit(e)}>
      <div className="field">
        <label className="lb" htmlFor="np-path">
          연구 폴더
        </label>
        <div className="pick-folder">
          <input
            id="np-path"
            className="in mono"
            value={path}
            onChange={(e) => setPath(e.target.value)}
            placeholder={start ? '예: ~/연구/cache-study' : '폴더를 선택하거나 경로 입력'}
            autoComplete="off"
            spellCheck={false}
          />
          <button type="button" className="btn" onClick={() => void pick()} data-autofocus>
            {picking ? <span className="spin" aria-hidden="true" /> : <Folder />}
            폴더 선택
          </button>
        </div>
        <div className="hint" role="status">
          {picking
            ? '폴더 선택 창을 열었습니다. 보이지 않으면 「폴더 선택」을 다시 누르세요.'
            : start
              ? '빈 폴더나 자료를 모아 둔 폴더를 선택하세요. 없는 경로를 입력하면 폴더를 만듭니다.'
              : '이 PC에 있는 폴더여야 합니다. 폴더 안 파일은 그대로 두고, 아래 규칙으로 씁니다.'}
        </div>
      </div>
      <div className="field">
        <label className="lb" htmlFor="np-name">
          이름 <span className="muted">(비우면 폴더 이름)</span>
        </label>
        <input
          id="np-name"
          className="in"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="예: 졸업 논문"
          autoComplete="off"
        />
      </div>
      {children}
      {start ? null : (
        <>
          <div className="field">
            <label className="check">
              <input type="checkbox" checked={overview} onChange={(e) => setOverview(e.target.checked)} />
              <span>
                <b>Claude가 폴더를 읽고 개요 초안 쓰기</b>
                <br />
                <span className="hint">
                  폴더의 글과 코드를 읽고 연구 질문·방법·기여를 담은 RESEARCH.md 초안을 씁니다. 나중에 직접 수정할 수 있습니다.
                </span>
              </span>
            </label>
          </div>
          <div className="folder-rules">
            <div className="fr-h">폴더 안 규칙</div>
            <ul>
              <li>
                <code>RESEARCH.md</code> 연구 개요(질문, 방법, 기여). 비교와 검색의 기준
              </li>
              <li>
                <code>references/</code> 참고 문헌 PDF, 논문 노트(<code>references/notes/</code>), <code>references.bib</code>. git에는
                올라가지 않게 자동으로 제외합니다
              </li>
              <li>
                <code>experiments/001-이름/</code> 실험마다 한 폴더(계획, 코드, 결과, 그림)
              </li>
            </ul>
          </div>
        </>
      )}
      {err === '' ? null : (
        <div className="form-err" role="alert">
          {err}
        </div>
      )}
      <div className="dlg-actions">
        <button type="button" className="btn" onClick={closeDialog}>
          취소
        </button>
        <button type="submit" className="btn primary" disabled={busy}>
          {busy ? <span className="spin" aria-hidden="true" /> : null}
          {start ? '시작' : '등록'}
        </button>
      </div>
    </form>
  );
}
