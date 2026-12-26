import type { ReactNode } from 'react';

/** 화면 맨 위에서 지금 할 일 하나를 알리는 줄. 단추가 있으면 오른쪽에 둔다. */
export function NextDo({ text, children }: { readonly text: string; readonly children?: ReactNode }) {
  return (
    <div className="next-do">
      <span className="next-do-l">다음 할 일</span>
      <span className="next-do-t">{text}</span>
      {children}
    </div>
  );
}
