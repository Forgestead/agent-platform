import { DEFAULT_ALLOWED_DOMAINS } from '@api/research.ts';
import type { ProjectView } from '@api/views.ts';
import { type FormEvent, useEffect, useRef, useState } from 'react';

import { api, errorText } from '../lib/api.ts';
import { looksAbsolute, looksDomain } from '../lib/format.ts';
import { app, useProject } from '../lib/store.ts';
import { Folder, X } from '../ui/icons.tsx';
import { confirmAsk, Modal } from '../ui/Modal.tsx';
import { toast } from '../ui/toast.tsx';
import { closeDialog, useDialog } from './dialogs.ts';

/** 새 프로젝트 등록과 프로젝트 설정 창. 둘 다 앱 어디서나 연다(`openDialog`). */
export function ProjectDialogs() {
  const which = useDialog();
  return (
    <>
      <Modal open={which === 'new-project'} onClose={closeDialog} title="새 프로젝트 등록">
        <NewProjectForm />
      </Modal>
      <Modal open={which === 'project-settings'} onClose={closeDialog} title="프로젝트 설정">
        <SettingsForm />
      </Modal>
    </>
  );
}

function NewProjectForm() {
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
      const r = await api.projects.create(p, name.trim() === '' ? null : name.trim(), overview);
      await app.loadProjects(r.project.id);
      void app.loadActive();
      closeDialog();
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
            placeholder="폴더를 선택하거나 경로 입력"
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
            <code>references/</code> 참고 문헌 PDF, 논문 노트(<code>references/notes/</code>), <code>references.bib</code>
          </li>
          <li>
            <code>experiments/001-이름/</code> 실험마다 한 폴더(계획, 코드, 결과, 그림)
          </li>
        </ul>
      </div>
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
          등록
        </button>
      </div>
    </form>
  );
}

function SettingsForm() {
  const project = useProject();
  if (project === null) {
    return <div className="hint">선택한 프로젝트가 없습니다.</div>;
  }
  return <SettingsBody key={project.id} project={project} />;
}

function SettingsBody({ project }: { readonly project: ProjectView }) {
  const [name, setName] = useState(project.name);
  const [domains, setDomains] = useState<readonly string[]>(project.allowedDomains);
  const [draft, setDraft] = useState('');
  const [reads, setReads] = useState<readonly string[]>(project.shellReadPaths);
  const [readDraft, setReadDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const addDraft = (): boolean => {
    const parts = draft
      .split(/[\s,]+/)
      .map((d) => d.trim().toLowerCase())
      .filter((d) => d !== '');
    if (parts.length === 0) {
      return true;
    }
    const bad = parts.filter((d) => !looksDomain(d));
    if (bad.length > 0) {
      setErr(`도메인 이름이 아닙니다: ${bad.join(', ')} (예: pypi.org, *.example.com)`);
      return false;
    }
    setDomains([...new Set([...domains, ...parts])]);
    setDraft('');
    setErr('');
    return true;
  };

  // 셸 읽기 경로: 한 줄에 하나(경로에 빈칸이 있을 수 있어 빈칸으로 나누지 않는다). 홈 아래인지, 비밀 자리와 겹치는지는
  // 서버가 본다(cleanShellReadPaths)
  const readParts = () =>
    readDraft
      .split(/[\n,]+/)
      .map((d) => d.trim())
      .map((d) => (d.length > 1 ? d.replace(/\/+$/, '') : d))
      .filter((d) => d !== '');
  const addReadDraft = () => {
    setReads([...new Set([...reads, ...readParts()])]);
    setReadDraft('');
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!addDraft()) {
      return;
    }
    // 입력칸에 남은 경로도 칩으로 옮긴다(서버가 거부하면 어느 칩인지 보고 뺄 수 있게)
    const readList = [...new Set([...reads, ...readParts()])];
    setReads(readList);
    setReadDraft('');
    const n = name.trim();
    if (n === '') {
      setErr('이름을 입력해 주세요.');
      return;
    }
    // 입력칸에 남은 글까지 넣은 목록(setDomains 는 다음 그리기에 반영되므로 여기서 다시 계산)
    const extra = draft
      .split(/[\s,]+/)
      .map((d) => d.trim().toLowerCase())
      .filter((d) => d !== '');
    const list = [...new Set([...domains, ...extra])];
    setBusy(true);
    setErr('');
    try {
      const p = await api.projects.update(project.id, { name: n, allowedDomains: list, shellReadPaths: readList });
      app.putProject(p);
      closeDialog();
      toast('프로젝트 설정을 저장했습니다.', 'ok');
    } catch (e2) {
      setErr(errorText(e2));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    const yes = await confirmAsk({
      title: '프로젝트 등록 해제',
      body: (
        <>
          <p>
            「<b>{project.name}</b>」의 등록을 해제합니다. 이 앱에 남은 기록(문헌 분석, 비교, 후보, 실험, 발견, 할 일)도 함께 삭제되고
            대화와 작업 기록도 더는 보이지 않습니다.
          </p>
          <p className="hint">
            폴더 <code>{project.root}</code>와 그 안의 파일(PDF, 노트, 실험 결과, RESEARCH.md)은 그대로 남습니다. 같은 폴더를 다시 등록할 수
            있습니다.
          </p>
        </>
      ),
      ok: '등록 해제',
      danger: true,
    });
    if (!yes) {
      return;
    }
    try {
      await api.projects.remove(project.id);
      closeDialog();
      await app.loadProjects();
      toast(`「${project.name}」 등록을 해제했습니다. 폴더는 그대로입니다.`, 'ok');
    } catch (e2) {
      toast(errorText(e2), 'err');
    }
  };

  const isDefault = domains.length === DEFAULT_ALLOWED_DOMAINS.length && DEFAULT_ALLOWED_DOMAINS.every((d) => domains.includes(d));

  return (
    <form onSubmit={(e) => void save(e)}>
      <div className="field">
        <label className="lb" htmlFor="ps-name">
          이름
        </label>
        <input id="ps-name" className="in" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" data-autofocus />
        <div className="hint mono" title={project.root}>
          {project.root}
        </div>
      </div>
      <div className="field">
        <label className="lb" htmlFor="ps-domain">
          실험 허용 도메인
        </label>
        <div className="hint">
          실험 실행 때 네트워크는 이 도메인만 열립니다(샌드박스). 패키지 설치나 데이터 다운로드에 필요한 곳만 두세요. 비우면 네트워크를 모두
          막습니다.
        </div>
        <div className="chips domain-chips" aria-label="허용 도메인 목록">
          {domains.length === 0 ? <span className="hint">허용한 도메인이 없습니다(네트워크 막힘).</span> : null}
          {domains.map((d) => (
            <span key={d} className="chip">
              <span className="mono">{d}</span>
              <button type="button" className="x" aria-label={`${d} 제거`} onClick={() => setDomains(domains.filter((x) => x !== d))}>
                <X size={11} />
              </button>
            </span>
          ))}
        </div>
        <div className="row">
          <input
            id="ps-domain"
            className="in sm mono"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault();
                addDraft();
              }
            }}
            placeholder="도메인 추가(예: data.example.org)"
            autoComplete="off"
            spellCheck={false}
          />
          <button type="button" className="btn sm" onClick={() => addDraft()}>
            추가
          </button>
          <button type="button" className="btn sm ghost" disabled={isDefault} onClick={() => setDomains([...DEFAULT_ALLOWED_DOMAINS])}>
            기본값으로
          </button>
        </div>
      </div>
      <div className="field">
        <label className="lb" htmlFor="ps-read">
          셸이 더 읽을 홈 경로
        </label>
        <div className="hint">
          대화의 「실행」과 실험 실행의 셸은 홈을 읽지 못합니다(프로젝트 폴더와 파이썬, Node 같은 도구 자리만 엽니다). 데이터나 모델을 홈의
          다른 곳에 두었으면 추가하세요. 셸이 읽은 것은 다음 「웹」 차례가 볼 수 있으니 비밀이 없는 곳만 두세요. 비밀 자리(~/.ssh, ~/.aws
          등)와 겹치면 저장되지 않습니다.
        </div>
        <div className="chips domain-chips" aria-label="셸이 더 읽을 홈 경로 목록">
          {reads.length === 0 ? <span className="hint">추가한 경로가 없습니다(기본 도구 자리만).</span> : null}
          {reads.map((d) => (
            <span key={d} className="chip">
              <span className="mono">{d}</span>
              <button type="button" className="x" aria-label={`${d} 제거`} onClick={() => setReads(reads.filter((x) => x !== d))}>
                <X size={11} />
              </button>
            </span>
          ))}
        </div>
        <div className="row">
          <input
            id="ps-read"
            className="in sm mono"
            value={readDraft}
            onChange={(e) => setReadDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault();
                addReadDraft();
              }
            }}
            placeholder="경로 추가(예: ~/datasets)"
            autoComplete="off"
            spellCheck={false}
          />
          <button type="button" className="btn sm" onClick={addReadDraft}>
            추가
          </button>
        </div>
      </div>
      {err === '' ? null : (
        <div className="form-err" role="alert">
          {err}
        </div>
      )}
      <div className="danger-zone">
        <div>
          <b>등록 해제</b>
          <div className="hint">이 앱의 등록과 기록만 삭제합니다. 폴더와 파일은 그대로 남습니다.</div>
        </div>
        <button type="button" className="btn sm danger" onClick={() => void remove()}>
          등록 해제
        </button>
      </div>
      <div className="dlg-actions">
        <button type="button" className="btn" onClick={closeDialog}>
          취소
        </button>
        <button type="submit" className="btn primary" disabled={busy}>
          {busy ? <span className="spin" aria-hidden="true" /> : null}
          저장
        </button>
      </div>
    </form>
  );
}
