import './workspace.css';

import type { WorkspaceTurnView } from '@api/workspace.ts';
import { useMemo, useRef, useState } from 'react';

import { useAsleep } from '../../lib/awake.tsx';
import type { ScreenProps } from '../../shell/screen-views.tsx';
import { AttachBar, ImageIcon } from '../../ui/attachments.tsx';
import { Send } from '../../ui/icons.tsx';
import { SplitBody } from '../../ui/SplitBody.tsx';
import { Asks } from './Asks.tsx';
import { ChatView } from './ChatView.tsx';
import { ChecksDialog } from './ChecksDialog.tsx';
import { FilePanel } from './FilePanel.tsx';
import { Finder } from './Finder.tsx';
import { RegisterIssue } from './RegisterIssue.tsx';
import { SelAsk } from './SelAsk.tsx';
import { useComposer } from './use-composer.ts';
import { SCREEN, useConversation } from './use-conversation.ts';
import { type FilePanelApi, useFilePanel } from './use-file-panel.ts';
import { useFiles } from './use-files.ts';
import { useFollow } from './use-follow.ts';
import { useInputText } from './use-input-text.ts';
import { useLayoutEffects, useWorkspaceLayout } from './use-layout.ts';
import { type FinderOpen, useShortcuts } from './use-shortcuts.ts';
import { useTurns } from './use-turns.ts';
import { changedMap } from './view-files.ts';
import { type DialogOpen, WorkspaceDialog } from './WorkspaceDialog.tsx';
import { WorkspaceHead } from './WorkspaceHead.tsx';
import { WorkspaceList } from './WorkspaceList.tsx';

/**
 * 작업 공간 화면(옛 `workspace.html`): 왼쪽 작업 공간 목록(고른 것 아래에 대화 목록), 오른쪽 대화 | 파일 패널.
 * 주소 `#w=<작업 공간>&t=<대화>` 가 고른 것이다(알림 링크도 이 형식). 마지막으로 보던 것은 `ws.sel`·`ws.thread.<id>`.
 *
 * - 실시간 이벤트(SSE)를 쓰지 않고 폴링한다: 진행 중이면 2초마다 그 대화만(활동 로그 증분), 목록은 15초마다(가려지면 쉰다).
 *   대화 조회는 순번으로 늦게 온 옛 응답을 버리고, 처음부터 읽는 동안에는 증분 조회를 보내지도 받지도 않는다.
 * - 배치: 평소에는 대화와 파일 두 칸, 목록과 트리는 필요할 때 겹쳐 띄운다 — 목록 접기(`sideoff`, Alt+B, 머리줄 이름을 누르면 `sidepop`),
 *   파일 패널(Alt+P), 파일만 크게(`fmax`, Alt+Shift+P), 본문 폭 760px 미만이면 파일을 열 때 대화를 접는다(`narrow`), 대화 | 파일 경계
 *   `--chat-w`(작업 공간마다 `ws.split.<id>`). 클래스는 모두 화면 뿌리·본문에 붙인다(같은 문서의 다른 화면에 새지 않게).
 * - 파일 보기를 별도 창으로 뗄 수 있다(`#w=<id>&pop=1` — `Pop.tsx`). 떼어 둔 동안 여기서 여는 파일은 그 창에 연다(`ws.popopen`),
 *   그 창에서 긁은 인용은 이 창 입력칸으로 온다(`ws.quote`).
 * - 다른 화면이 넘겨준 글(`ws.draft` — 리서치·에이전트의 「작업 공간으로」)은 처음 열릴 때·다시 보일 때·다른 브라우저 탭이 썼을 때
 *   입력칸에 넣는다(보내는 것은 사용자). 같은 문서의 화면이 쓴 값은 `storage` 이벤트가 오지 않으므로 보일 때 읽는 것이 본 길이다.
 */
export function Workspace({ hash }: ScreenProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [dlg, setDlg] = useState<DialogOpen | null>(null);
  const [riTurn, setRiTurn] = useState<WorkspaceTurnView | null>(null);
  const [finder, setFinder] = useState<FinderOpen | null>(null);
  /** 검사 창을 연 작업 공간 */
  const [checksOf, setChecksOf] = useState<number | null>(null);
  const [hideSel, setHideSel] = useState(0);
  const input = useInputText();
  const layout = useWorkspaceLayout();
  const { filesOpen, setFilesOpen, fmax, setFmax, narrow, sideOff, sidePop, mainRef } = layout;
  /** 지금 그린 파일 패널(조회가 끝났을 때 쓴다) */
  const panelRef = useRef<FilePanelApi | null>(null);
  const conversation = useConversation({ hash, input, layout, panelRef });
  const { info, list, cur, sel, selRef, conv, live, projects } = conversation;
  const changed = useMemo(() => changedMap(conv.turns), [conv.turns]);
  const panel = useFilePanel(sel, filesOpen, live, cur?.path ?? null);
  panelRef.current = panel;
  const asleep = useAsleep();
  const offEff = sideOff && cur !== null;

  const composer = useComposer(input, conversation, layout, setFinder);
  useFollow(hash, input, conversation, composer.addQuote, asleep);
  const { revertTurn, decide, actions } = useTurns(conversation, panelRef, setRiTurn);
  const { openFile, popOut } = useFiles(selRef, panel, layout);
  const { onSplitDown, resetSplit } = useLayoutEffects(layout, conversation);
  useShortcuts({ asleep, rootRef, selRef, layout, panel, finder, setFinder, hideSelAsk: () => setHideSel((n) => n + 1) });

  const rootCls = `scr-workspace${offEff ? ' sideoff' : ''}${offEff && sidePop ? ' sidepop' : ''}`;
  return (
    <SplitBody storageKey={SCREEN} def={320} className={rootCls}>
      <div className="wroot" ref={rootRef} style={{ display: 'contents' }}>
        <WorkspaceList conversation={conversation} setSidePop={layout.setSidePop} onDialog={setDlg} />

        <main className={`panel-card wmain${filesOpen ? ' files' : ''}${fmax ? ' fmax' : ''}${narrow ? ' narrow' : ''}`} ref={mainRef}>
          <div className="wcol">
            <WorkspaceHead conversation={conversation} input={input} layout={layout} offEff={offEff} onChecks={() => setChecksOf(sel)} />
            <ChatView
              conversation={conversation}
              input={input}
              layout={layout}
              actions={actions}
              onRevert={(id) => void revertTurn(id)}
              onOpenFile={openFile}
              onDialog={setDlg}
            />
            {cur !== null ? <Asks pending={conv.pending} onDecide={(id, act, msg) => void decide(id, act, msg)} /> : null}
            {cur !== null ? (
              <div className="winput">
                <AttachBar id="wsAtt" atts={composer.atts} />
                <textarea
                  className={`in ${composer.atts.dropping ? 'drop' : ''}`}
                  id="wsIn"
                  ref={input.inputRef}
                  rows={2}
                  placeholder="이 폴더에서 할 일을 입력하세요. 예) 3장 실험 결과 표를 최신 로그로 다시 채워 줘   (Enter 전송 · Shift+Enter 줄바꿈 · @ 파일 넣기 · 이미지 붙여넣기)"
                  value={input.text}
                  onChange={composer.onInput}
                  onKeyDown={composer.onKeyInput}
                  {...composer.atts.textareaProps}
                />
                <button
                  type="button"
                  className="btn clip"
                  id="wsClip"
                  title="이미지 첨부 — 화면 캡처를 함께 보냅니다(최대 6장). 입력칸에 붙여넣기(Ctrl+V)·끌어놓기도 됩니다. 이미지는 대화가 끝나고 7일 뒤 정리됩니다."
                  aria-label="이미지 첨부"
                  onClick={composer.atts.pick}
                >
                  <ImageIcon />
                </button>
                <button
                  type="button"
                  className="btn primary"
                  id="wsSend"
                  title="보내기 (Enter)"
                  disabled={live || composer.sending || !cur.exists}
                  onClick={() => void composer.send()}
                >
                  <Send />
                </button>
              </div>
            ) : null}
          </div>
          <div
            className="wsplit"
            title="끌어서 대화·파일 폭 조절 · 더블클릭하면 기본 폭"
            onPointerDown={onSplitDown}
            onDoubleClick={resetSplit}
          />
          <FilePanel
            ws={sel}
            panel={panel}
            changed={changed}
            pop={false}
            fmax={fmax}
            onMax={() => setFmax((v) => !v)}
            onPop={popOut}
            onClose={() => setFilesOpen(false)}
            onFind={() => {
              if (selRef.current !== null) {
                setFinder({ mention: null });
              }
            }}
          />
        </main>

        {finder !== null && sel !== null ? (
          <Finder
            ws={sel}
            mention={finder.mention !== null}
            changed={changed}
            onClose={() => {
              const m = finder.mention;
              setFinder(null);
              if (m !== null) {
                input.inputRef.current?.focus();
              }
            }}
            onPick={(path, insert) => {
              const m = finder.mention;
              setFinder(null);
              if (insert) {
                composer.putPath(path, m);
              } else {
                openFile(path);
              }
            }}
          />
        ) : null}
        <SelAsk
          root={rootRef}
          enabled={!asleep}
          file={() => panel.now().file}
          onQuote={(q) => composer.addQuote(q, false)}
          hideSignal={hideSel}
        />
        <WorkspaceDialog
          open={dlg}
          list={list}
          skills={info?.skills ?? []}
          mcpServers={info?.mcpServers ?? []}
          onSaved={(id, isNew) => {
            void (async () => {
              await conversation.loadOverview();
              if (isNew) {
                await conversation.selectWs(id, null);
              }
            })();
          }}
          onRemoved={conversation.forget}
        />
        {checksOf !== null && checksOf === sel ? (
          <ChecksDialog key={checksOf} ws={checksOf} onClose={() => setChecksOf(null)} onReport={composer.addText} />
        ) : null}
        <RegisterIssue turn={riTurn} wsName={cur?.name ?? null} projects={projects} onClose={() => setRiTurn(null)} />
      </div>
    </SplitBody>
  );
}
