import type { ServerView } from '@api/harness.ts';
import { DEFAULT_ALLOWED_DOMAINS } from '@api/research.ts';
import type { ProjectView } from '@api/views.ts';
import { type FormEvent, useId, useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { looksDomain } from '../../lib/format.ts';
import { type Resource, useResource } from '../../lib/resource.ts';
import { navigate, tabPath } from '../../lib/router.ts';
import { app, useApp } from '../../lib/store.ts';
import { CloseStudy, reopenStudy } from '../../shell/CloseStudy.tsx';
import { X } from '../../ui/icons.tsx';
import { confirmAsk } from '../../ui/Modal.tsx';
import { toast } from '../../ui/toast.tsx';
import { placeOf } from '../experiments/rows.ts';
import { TeamFields, type TeamPatch } from './TeamFields.tsx';

type Servers = Resource<ServerView[]>;

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** 연구 하나의 설정. 고친 것이 있으면 아래에 「저장」이 뜬다. */
export function StudySettings({ project, servers }: { readonly project: ProjectView; readonly servers: Servers }) {
  // 「취소」는 양식을 새로 그려 저장된 값으로 되돌린다
  const [round, setRound] = useState(0);
  return project.closed === null ? (
    <SettingsBody key={round} project={project} servers={servers} onReset={() => setRound((n) => n + 1)} />
  ) : (
    <ClosedSettings project={project} />
  );
}

/** 닫은 연구에서 할 수 있는 것: 다시 열기와 등록 해제. */
function ClosedSettings({ project }: { readonly project: ProjectView }) {
  return (
    <section className="card st-card">
      <h2>{project.name}</h2>
      <p className="hint">닫은 연구라 설정을 바꿀 수 없습니다. 다시 열면 바꿀 수 있습니다.</p>
      <div className="row">
        <button type="button" className="btn sm" onClick={() => void reopenStudy(project)}>
          다시 열기
        </button>
      </div>
      <Unregister project={project} />
    </section>
  );
}

function SettingsBody({
  project,
  servers,
  onReset,
}: {
  readonly project: ProjectView;
  readonly servers: Servers;
  readonly onReset: () => void;
}) {
  const uid = useId();
  const [name, setName] = useState(project.name);
  const [domains, setDomains] = useState<readonly string[]>(project.allowedDomains);
  const [draft, setDraft] = useState('');
  const [reads, setReads] = useState<readonly string[]>(project.shellReadPaths);
  const [readDraft, setReadDraft] = useState('');
  // 에이전트 설정은 하네스 API 에 따로 저장한다. 고친 칸만 담는다
  const team = useResource(`h-status:${project.id}`, (signal) => api.harness.status(project.id, signal), { projectId: project.id });
  const loop = useResource(`h-loop:${project.id}`, (signal) => api.harness.loop.view(project.id, signal), { projectId: project.id });
  const model = useApp((s) => s.system?.model ?? 'Claude Code 기본 모델');
  const [teamPatch, setTeamPatch] = useState<TeamPatch>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const dirty =
    name !== project.name ||
    !same(domains, project.allowedDomains) ||
    !same(reads, project.shellReadPaths) ||
    draft.trim() !== '' ||
    readDraft.trim() !== '' ||
    Object.keys(teamPatch).length > 0;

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
    const place = placeOf(teamPatch.executor ?? 'local');
    if (place !== null && /^(~?\/)?$/.test(place.dir)) {
      setErr('서버의 연구 저장소 경로를 입력해 주세요.');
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
      const { loop: loopPatch, ...rest } = teamPatch;
      if (Object.keys(rest).length > 0) {
        const next = await api.harness.settings(project.id, rest);
        team.mutate(() => next);
      }
      if (loopPatch !== undefined) {
        const next = await api.harness.loop.configure(project.id, loopPatch);
        loop.mutate(() => next);
      }
      // 서버가 다듬은 값(경로의 꼴 등)으로 맞춘다
      setName(p.name);
      setDomains(p.allowedDomains);
      setDraft('');
      setReads(p.shellReadPaths);
      setTeamPatch({});
      toast('설정을 저장했습니다.', 'ok');
    } catch (e2) {
      setErr(errorText(e2));
    } finally {
      setBusy(false);
    }
  };

  const isDefault = domains.length === DEFAULT_ALLOWED_DOMAINS.length && DEFAULT_ALLOWED_DOMAINS.every((d) => domains.includes(d));

  return (
    <form className="st-form" onSubmit={(e) => void save(e)}>
      <section className="card st-card">
        <h2>기본</h2>
        <div className="field">
          <label className="lb" htmlFor={`${uid}-name`}>
            이름
          </label>
          <input id={`${uid}-name`} className="in" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
          <div className="hint mono" title={project.root}>
            {project.root}
          </div>
        </div>
      </section>
      <section className="card st-card">
        <h2>에이전트</h2>
        {(team.error ?? loop.error) ? <div className="form-err">{team.error ?? loop.error}</div> : null}
        <TeamFields status={team.data} loop={loop.data} model={model} patch={teamPatch} onChange={setTeamPatch} servers={servers} />
      </section>
      <section className="card st-card">
        <h2>실험과 대화의 접근 범위</h2>
        <div className="field">
          <label className="lb" htmlFor={`${uid}-domain`}>
            실험 허용 도메인
          </label>
          <div className="hint">
            실험 실행 때 네트워크는 이 도메인만 열립니다(샌드박스). 패키지 설치나 데이터 다운로드에 필요한 곳만 두세요. 비우면 네트워크를
            모두 막습니다.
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
              id={`${uid}-domain`}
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
          <label className="lb" htmlFor={`${uid}-read`}>
            셸이 더 읽을 홈 경로
          </label>
          <div className="hint">
            대화의 「실행」과 실험 실행의 셸은 홈을 읽지 못합니다(프로젝트 폴더와 파이썬, Node 같은 도구 자리만 엽니다). 데이터나 모델을
            홈의 다른 곳에 두었으면 추가하세요. 셸이 읽은 것은 다음 「웹」 차례가 볼 수 있으니 비밀이 없는 곳만 두세요. 비밀 자리(~/.ssh,
            ~/.aws 등)와 겹치면 저장되지 않습니다.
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
              id={`${uid}-read`}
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
      </section>
      <section className="card st-card">
        <h2>연구 정리</h2>
        <CloseStudy project={project} />
        <Unregister project={project} />
      </section>
      {dirty || err !== '' ? (
        <div className="st-save">
          {err === '' ? (
            <span className="hint">저장하지 않은 변경이 있습니다.</span>
          ) : (
            <div className="form-err" role="alert">
              {err}
            </div>
          )}
          <span className="sp" />
          <button type="button" className="btn" disabled={busy} onClick={onReset}>
            취소
          </button>
          <button type="submit" className="btn primary" disabled={busy}>
            {busy ? <span className="spin" aria-hidden="true" /> : null}
            저장
          </button>
        </div>
      ) : null}
    </form>
  );
}

/** 「등록 해제」: 연구 닫기와 달리 이 앱의 기록까지 지운다. */
function Unregister({ project }: { readonly project: ProjectView }) {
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
      navigate(tabPath('settings'), true);
      await app.loadProjects();
      toast(`「${project.name}」 등록을 해제했습니다. 폴더는 그대로입니다.`, 'ok');
    } catch (e2) {
      toast(errorText(e2), 'err');
    }
  };

  return (
    <div className="danger-zone">
      <div>
        <b>등록 해제</b>
        <div className="hint">이 앱의 등록과 기록을 삭제합니다. 되돌릴 수 없습니다. 폴더와 파일은 그대로 남습니다.</div>
      </div>
      <button type="button" className="btn sm danger" onClick={() => void remove()}>
        등록 해제
      </button>
    </div>
  );
}
