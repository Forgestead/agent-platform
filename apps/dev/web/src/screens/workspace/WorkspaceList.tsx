import { ago } from '../../lib/format.ts';
import { Gear, Plus } from '../../ui/icons.tsx';
import type { Conversation } from './use-conversation.ts';
import { cut, threadDot } from './view.ts';
import type { DialogOpen } from './WorkspaceDialog.tsx';

/** 왼쪽 작업 공간 목록. 고른 것 아래에 그 작업 공간의 대화 목록이 있다. */
export function WorkspaceList({
  conversation,
  setSidePop,
  onDialog,
}: {
  readonly conversation: Conversation;
  readonly setSidePop: (on: boolean) => void;
  readonly onDialog: (open: DialogOpen) => void;
}) {
  const { ov, list, sel, threads, conv, selectWs, selectThread } = conversation;
  const off = ov !== null && !ov.enabled;
  return (
    <aside className="panel-card wside">
      <button
        type="button"
        className="btn add"
        disabled={off}
        onClick={() => onDialog({ editId: null, n: Date.now() })}
        title="작업할 폴더를 등록합니다"
      >
        <Plus />
        작업 공간 추가
      </button>
      <div className="sec">
        <span>
          작업 공간<span className="n">{list.length}</span>
        </span>
      </div>
      <div className="wlist" id="wsList">
        {ov === null ? (
          <>
            <div className="skel" />
            <div className="skel" style={{ width: '70%' }} />
          </>
        ) : !ov.enabled ? (
          <div className="wnone">
            작업 공간이 꺼져 있습니다.
            <br />
            {ov.reason}
          </div>
        ) : list.length === 0 ? (
          <div className="wnone">
            등록된 작업 공간이 없습니다.
            <br />
            위의 「작업 공간 추가」로 폴더를 등록하세요.
          </div>
        ) : (
          list.map((w) => (
            <div key={w.id} className={`wsp${w.id === sel ? ' sel' : ''}${w.exists ? '' : ' gone'}`}>
              <div className="wh" onClick={() => void selectWs(w.id)} title={`${w.path}${w.exists ? '' : '\n폴더가 없습니다'}`}>
                <div className="wn">
                  <b>{w.name}</b>
                  <span>&lrm;{w.path}</span>
                </div>
                {w.waiting ? (
                  <span className="wdot ask" title="확인을 기다리는 중" />
                ) : w.runningThread !== null ? (
                  <span className="wdot" title="작업 중" />
                ) : null}
                <button
                  type="button"
                  className="wgear"
                  title="설정"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDialog({ editId: w.id, n: Date.now() });
                  }}
                >
                  <Gear />
                </button>
              </div>
              {w.id === sel ? (
                <div className="wths">
                  <div
                    className={`wth new${conv.thread === null ? ' sel' : ''}`}
                    onClick={() => {
                      selectThread(null);
                      setSidePop(false);
                    }}
                  >
                    <Plus size={13} />
                    <span className="tt">새 대화</span>
                  </div>
                  {threads.map((t) => (
                    <div
                      key={t.id}
                      className={`wth${t.id === conv.thread ? ' sel' : ''}`}
                      title={cut(t.title, 300)}
                      onClick={() => {
                        selectThread(t.id);
                        setSidePop(false);
                      }}
                    >
                      <span className={`ts ${threadDot(t.state)}`} />
                      <span className="tt">{cut(t.title, 60)}</span>
                      <span className="tw">{ago(t.updatedAt)}</span>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          ))
        )}
      </div>
    </aside>
  );
}
