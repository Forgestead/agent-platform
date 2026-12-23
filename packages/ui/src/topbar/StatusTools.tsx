import { Battery } from './Battery.tsx';
import { NoticeBell } from './NoticeBell.tsx';
import type { Notices } from './notices.ts';
import { noticeView, usageBattery, useShellStatus } from './status.ts';

export interface StatusToolsProps {
  readonly notices: Notices;
  /** 바뀌면 상태를 다시 읽는 값(도는 작업) */
  readonly signal: unknown;
  /** 알림이 없을 때, 무엇이 쌓이는 곳인지 */
  readonly hint: string;
  /** 알림을 눌렀을 때 새로 고침 없이 여는 처리기 */
  readonly onOpen: (link: string) => void;
}

/** 플랫폼을 혼자 띄웠을 때의 사용량과 알림. 플랫폼의 상태(`/api/shell/status`) 하나로 그린다. */
export function StatusTools({ notices, signal, hint, onOpen }: StatusToolsProps) {
  const status = useShellStatus(signal, (s) => notices.setServer(s.notices.map(noticeView)));
  return (
    <>
      {status === null ? null : <Battery view={usageBattery(status.usage)} />}
      <NoticeBell
        notices={notices}
        pageName={() => ''}
        hint={hint}
        onOpen={(link) => {
          onOpen(link);
          return true;
        }}
      />
    </>
  );
}
