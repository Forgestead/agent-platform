import type { ProjectSettingsView } from '@api/settings.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { useCallback, useEffect, useRef, useState } from 'react';

import { api } from '../../lib/api.ts';
import { Gear } from '../../ui/icons.tsx';
import { toast } from '../../ui/toast.tsx';
import { autoMergeDeployNotes } from './auto-merge.ts';
import { AutoChecks } from './AutoChecks.tsx';
import { Conventions } from './Conventions.tsx';
import { sectionHash } from './sections.ts';
import { WebDocs } from './WebDocs.tsx';

type Values = {
  readonly devBranch?: string;
  readonly deployBranch?: string;
  readonly verifyCommand?: string;
  readonly mergeMethod?: string;
  readonly autoMergeDeploy?: boolean;
  readonly docPaths?: string;
  readonly checkGate?: boolean;
  readonly conventions?: string;
  readonly docLookupOff?: boolean;
};

const docText = (view: ProjectSettingsView) => (view.saved.docPaths ?? []).join('\n');

/**
 * 대상 프로젝트 한 개의 설정(주소 `#s=projects&p=<경로>`): 개발 브랜치 · 배포 브랜치 · 검사 명령 · 병합 방식 · 배포 브랜치로도 자동 병합(3.7.0).
 * 빈 칸으로 저장하면 그 값을 지운다(개발 = 기본 브랜치, 배포 = 자동, 검사 = .env·자동 감지). 병합 방식 auto 도 저장값을 지운다.
 * 개발 브랜치를 정하지 않았는데 develop·dev 가 있으면 「개발 브랜치로 쓰기」를 제안한다(업그레이드한 설치의 기존 프로젝트).
 * 진행 중인 세션은 시작할 때의 기준 브랜치를 그대로 쓴다.
 * 저장이 거부되면(없는 브랜치 등) 입력칸은 그대로 두고 지금 값만 다시 읽는다 — 고쳐서 다시 저장할 수 있게.
 * 「배포 브랜치로도 자동 병합」은 「저장」에 싣되 바꿨을 때만 보낸다(켜는 것은 자동 병합을 약하게 하는 변경이라 서버가 정책 시각을 새로 적는다).
 */
export function ProjectSettings({ path, reload }: { readonly path: string; readonly reload: number }) {
  const [view, setView] = useState<ProjectSettingsView | null>(null);
  const [dev, setDev] = useState('');
  const [deploy, setDeploy] = useState('');
  const [cmd, setCmd] = useState('');
  /** 병합 방식(auto · merge · squash · rebase) */
  const [merge, setMerge] = useState('auto');
  /** 배포 브랜치로도 자동 병합(체크 상자 — 저장 전) */
  const [amDeploy, setAmDeploy] = useState(false);
  /** 참고 문서 경로(한 줄에 하나) */
  const [docs, setDocs] = useState('');
  /** 자동 검사(체크 상자 — 저장 전) */
  const [gate, setGate] = useState(false);
  const [conventions, setConventions] = useState('');
  /** 공식 문서 조회(체크 상자 — 저장 전) */
  const [lookup, setLookup] = useState(true);
  const [saving, setSaving] = useState(false);
  const seq = useRef(0);
  const box = useRef<HTMLElement>(null);
  // 마지막 요청의 응답만 반영한다(늦게 온 이전 응답 버림). fill = 저장값으로 입력칸을 채움
  const load = useCallback(
    async (fill = true) => {
      const my = ++seq.current;
      let v: ProjectSettingsView;
      try {
        v = await api.projectSettings.get(path);
      } catch {
        return;
      }
      if (my !== seq.current) {
        return;
      }
      setView(v);
      if (fill) {
        setDev(v.saved.devBranch ?? '');
        setDeploy(v.saved.deployBranch ?? '');
        setCmd(v.saved.verifyCommand ?? '');
        setMerge(v.mergeMethod ?? 'auto'); // null 이 auto — 옛 서버·가짜 응답에 칸이 없어도 auto
        setAmDeploy(v.autoMergeDeploy === true);
        setDocs(docText(v));
        setGate(v.saved.checkGate === true);
        setConventions(v.saved.conventions ?? '');
        setLookup(v.saved.docLookupOff !== true);
      }
    },
    [path],
  );
  useEffect(() => {
    void load();
  }, [load, reload]);
  // 칩의 톱니로 열면 카드 아래에 생기므로 보이게 당긴다(좁은 화면에서 화면 밖에 열리지 않게)
  useEffect(() => {
    box.current?.scrollIntoView({ block: 'nearest' });
  }, []);

  const save = async (values: Values) => {
    if (saving) {
      return;
    }
    setSaving(true);
    let ok = false;
    try {
      const r = await api.projectSettings.save(path, values);
      ok = r.ok;
      toast(r.result, r.ok ? 'ok' : 'err');
    } catch {
      toast('저장 실패', 'err');
    }
    setSaving(false);
    void load(ok);
  };

  /** 「저장」의 값 — 체크 상자들과 참고 문서, 코드 관례는 불러온 값과 다를 때만 싣는다 */
  const formValues = (): Values => {
    const base = { devBranch: dev, deployBranch: deploy, verifyCommand: cmd, mergeMethod: merge };
    return {
      ...base,
      ...(view !== null && amDeploy !== (view.autoMergeDeploy === true) ? { autoMergeDeploy: amDeploy } : {}),
      ...(view !== null && docs !== docText(view) ? { docPaths: docs } : {}),
      ...(view !== null && gate !== (view.saved.checkGate === true) ? { checkGate: gate } : {}),
      ...(view !== null && conventions !== (view.saved.conventions ?? '') ? { conventions } : {}),
      ...(view !== null && lookup !== (view.saved.docLookupOff !== true) ? { docLookupOff: !lookup } : {}),
    };
  };

  const suggest = view?.suggestDev ?? null;
  const amNotes = view === null ? [] : autoMergeDeployNotes(view, amDeploy);
  return (
    <section className="card" id="projSettings" data-path={path} ref={box}>
      <h2>
        <span className="ic">
          <Gear />
        </span>
        <span className="pst">{path} 설정</span>
        <span className="sp" />
        <a className="more" href={appUrl(`/settings${sectionHash('projects')}`)}>
          닫기
        </a>
      </h2>
      {view?.error ? (
        <div className="hint pserr" id="psError">
          {view.error}
        </div>
      ) : null}
      <div className="psform">
        <label htmlFor="psDev">개발 브랜치</label>
        <input
          id="psDev"
          className="in"
          autoComplete="off"
          spellCheck={false}
          value={dev}
          placeholder={`비우면 기본 브랜치${view?.defaultBranch ? `(${view.defaultBranch})` : ''}`}
          onChange={(e) => setDev(e.target.value)}
        />
        <span className="hint">보통 작업이 갈라지고 Draft PR을 올리는 곳 · 지금 {view?.devBranch ?? '—'}</span>
        <label htmlFor="psDeploy">배포 브랜치</label>
        <input
          id="psDeploy"
          className="in"
          autoComplete="off"
          spellCheck={false}
          value={deploy}
          placeholder="비우면 자동(기본 브랜치가 main·master면 그것, 아니면 main → master → 기본 브랜치)"
          onChange={(e) => setDeploy(e.target.value)}
        />
        <span className="hint">hotfix가 갈라지고 PR을 올리는 곳 · 지금 {view?.deployBranch ?? '—'}</span>
        <label htmlFor="psVerify">검사 명령</label>
        <input
          id="psVerify"
          className="in mono"
          autoComplete="off"
          spellCheck={false}
          value={cmd}
          placeholder={
            view?.envVerifyCommand
              ? `비우면 .env: ${view.envVerifyCommand}`
              : '비우면 .env의 ISSUE_VERIFY_COMMANDS 또는 빌드 도구 자동 감지'
          }
          onChange={(e) => setCmd(e.target.value)}
        />
        <span className="hint">검증 단계의 빌드 명령(예: ./gradlew test) · 한 줄 · 구성 묶음에는 싣지 않습니다</span>
        <AutoChecks
          path={path}
          on={gate}
          disabled={view === null}
          command={cmd === '' ? (view?.envVerifyCommand ?? '') : cmd}
          onChange={setGate}
        />
        <label htmlFor="psDocs">참고 문서</label>
        <textarea
          id="psDocs"
          className="in mono"
          rows={3}
          spellCheck={false}
          value={docs}
          placeholder={'한 줄에 하나\ndocs\n~/Documents/개발 문서\nhttps://example.com/guide'}
          onChange={(e) => setDocs(e.target.value)}
        />
        <WebDocs path={path} addresses={(view?.saved.docPaths ?? []).filter((p) => p.startsWith('https://'))} />
        <span className="hint">
          Markdown 문서의 제목과 소제목으로 인덱스를 자동으로 만들고, 분석·수정·검증에서 관련 문서를 찾아 읽습니다 · 저장소 안의 폴더나
          파일, 이 PC의 폴더, 웹 주소(https, 그 페이지만) · PC 폴더는 에이전트가 그 안의 모든 파일을 읽을 수 있습니다 · 구성 묶음에는 싣지
          않습니다
        </span>
        <label htmlFor="psDocLookup">공식 문서 조회</label>
        <label className="psChk">
          <input type="checkbox" id="psDocLookup" checked={lookup} disabled={view === null} onChange={(e) => setLookup(e.target.checked)} />
          설계와 수정에서 Context7 사용
        </label>
        <span className="hint">
          <a href={appUrl(`/settings${sectionHash('mcp')}`)}>설정 → MCP</a>에서 Context7을 활성화했을 때만 동작합니다 · 검색어가 외부
          서비스로 전송되므로 내용이 나가면 안 되는 저장소는 끄세요 · 구성 묶음에는 싣지 않습니다
        </span>
        <Conventions path={path} value={conventions} disabled={view === null} onChange={setConventions} />
        <label htmlFor="psMerge">병합 방식</label>
        <select id="psMerge" className="in" value={merge} onChange={(e) => setMerge(e.target.value)}>
          <option value="auto">자동(저장소가 허용하는 것 중 merge → squash → rebase)</option>
          <option value="merge">merge 커밋</option>
          <option value="squash">squash</option>
          <option value="rebase">rebase</option>
        </select>
        <span className="hint">
          PR 뒤 자동화에서 「병합」할 때 · 저장소가 막아 둔 방식이면 병합이 거부됩니다(405) · 구성 묶음에 실립니다
        </span>
        <label htmlFor="psAutoMergeDeploy">자동 병합</label>
        <label className="psChk">
          <input
            type="checkbox"
            id="psAutoMergeDeploy"
            checked={amDeploy}
            disabled={view === null}
            onChange={(e) => setAmDeploy(e.target.checked)}
          />
          배포 브랜치로도 자동 병합
        </label>
        <span className="hint">
          켜면 개발 브랜치와 배포 브랜치가 같은(또는 개발 브랜치를 정하지 않은) 저장소에서도 자동 병합합니다(설정 → 이슈 자동화의 자동
          병합이 「켬」일 때) · hotfix는 자동 병합하지 않습니다 · 기본 꺼짐 · 구성 묶음에 싣지 않습니다
        </span>
      </div>
      {amNotes.length > 0 ? (
        <div className="psAmNotes" id="psAmNotes">
          {amNotes.map((t) => (
            <div className="hint" key={t}>
              {t}
            </div>
          ))}
        </div>
      ) : null}
      {suggest !== null ? (
        <div className="hint" id="psSuggest">
          {suggest} 브랜치가 있습니다{' '}
          <button type="button" className="btn sm" id="psUseDev" disabled={saving} onClick={() => void save({ devBranch: suggest })}>
            개발 브랜치로 쓰기
          </button>
        </div>
      ) : null}
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <button type="button" className="btn" id="psSave" disabled={saving || view === null} onClick={() => void save(formValues())}>
          저장
        </button>
      </div>
    </section>
  );
}
