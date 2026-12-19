import { type ReactNode, useRef, useState } from 'react';

import { Upload } from './icons.tsx';

/** 파일 끌어 놓기 + 눌러서 고르기. `accept` 는 파일 고르기 창의 거르개(서버가 다시 검사한다). */
export function DropZone(props: {
  readonly accept: string;
  readonly title: ReactNode;
  readonly types: string;
  readonly busy?: string | null;
  readonly onFiles: (files: File[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    <div
      className={`drop ${over ? 'over' : ''}`}
      role="button"
      tabIndex={0}
      onClick={() => input.current?.click()}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), input.current?.click())}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const files = [...e.dataTransfer.files];
        if (files.length > 0) {
          props.onFiles(files);
        }
      }}
    >
      <div className="row" style={{ justifyContent: 'center' }}>
        {props.busy ? <span className="spin" /> : <Upload />}
        <span>{props.busy ?? props.title}</span>
      </div>
      <div className="types">{props.types}</div>
      <input
        ref={input}
        type="file"
        multiple
        accept={props.accept}
        hidden
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = '';
          if (files.length > 0) {
            props.onFiles(files);
          }
        }}
      />
    </div>
  );
}
