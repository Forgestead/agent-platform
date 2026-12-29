import { appUrl } from '@forgestead/contract/base.ts';

import { Check, Folder, Sidebar, Warn } from '../../ui/icons.tsx';
import type { Conversation } from './use-conversation.ts';
import type { InputText } from './use-input-text.ts';
import type { WorkspaceLayout } from './use-layout.ts';
import { cut, MODE_CLS, MODE_KO, modeTitle } from './view.ts';

/** 고른 작업 공간의 머리줄(이름, 실행 방식, 모델)과 알림 띠(없는 폴더, 사용량 한도). */
export function WorkspaceHead({
  conversation,
  input,
  layout,
  offEff,
  onChecks,
}: {
  readonly conversation: Conversation;
  readonly input: InputText;
  readonly layout: WorkspaceLayout;
  /** 목록이 실제로 접혀 있다 */ readonly offEff: boolean;
  readonly onChecks: () => void;
}) {
  const { info, cur, threads, conv } = conversation;
  const { model, setModel } = input;
  const { toggleSide, setSidePop, filesOpen, setFilesOpen } = layout;
  const th = threads.find((t) => t.id === conv.thread);
  const issue = conv.turns.find((t) => t.issueSessionId !== null)?.issueSessionId ?? null;
  return (
    <>
      {cur !== null ? (
        <div className="whead">
          <button
            type="button"
            className={`icon-btn btnside${offEff ? '' : ' on'}`}
            onClick={toggleSide}
            title="폴더 목록 접기/펴기 (Alt+B)"
          >
            <Sidebar />
          </button>
          <div
            className="wt"
            onClick={() => {
              if (offEff) {
                setSidePop((v) => !v);
              }
            }}
            title={offEff ? `${cur.path}\n누르면 폴더·대화 목록이 열립니다` : cur.path}
          >
            <b className="wname">{cur.name}</b>
            <span className="wpath">{offEff ? (th !== undefined ? cut(th.title, 70) : '새 대화') : cur.path}</span>
          </div>
          {issue !== null ? (
            <a className="btn sm" id="wsTask" href={appUrl(`/agent#s=${issue}`)} title="이 대화를 시작한 작업">
              작업 보기
            </a>
          ) : null}
          <span className={`badge ${MODE_CLS[cur.mode] ?? ''}`} title={modeTitle(cur)}>
            {MODE_KO[cur.mode] ?? cur.mode}
          </span>
          <select
            className="in"
            id="wsModel"
            title="이 요청에 쓸 모델"
            value={info?.models.includes(model) === true ? model : ''}
            onChange={(e) => setModel(e.target.value)}
          >
            <option value="">기본 ({info?.defaultModel ?? ''})</option>
            {(info?.models ?? []).map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn sm"
            id="wsCheckBtn"
            disabled={!cur.exists}
            onClick={onChecks}
            title="이 폴더의 타입 검사, 린트, 빌드, 테스트 실행"
          >
            <Check size={13} />
            검사
          </button>
          <button
            type="button"
            className={`icon-btn${filesOpen ? ' on' : ''}`}
            onClick={() => setFilesOpen(!filesOpen)}
            title="파일 패널 열기/닫기 (Alt+P)"
          >
            <Folder />
          </button>
        </div>
      ) : null}
      {cur !== null && !cur.exists ? (
        <div className="callout warn wwarn">
          <span className="ic">
            <Warn />
          </span>
          <span>
            폴더가 없습니다: <b>{cur.path}</b> — 옮겼다면 설정(톱니바퀴)에서 경로를 수정하세요.
          </span>
        </div>
      ) : cur !== null && info?.limited === true ? (
        <div className="callout warn wwarn">
          <span className="ic">
            <Warn />
          </span>
          <span>
            Claude 사용량 한도에 걸려 있습니다{info.limitUntil ? ` (초기화 ${info.limitUntil})` : ''}. 초기화 뒤에 보낼 수 있습니다.
          </span>
        </div>
      ) : null}
    </>
  );
}
