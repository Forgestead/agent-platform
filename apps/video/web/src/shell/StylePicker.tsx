import { type LookName, LOOKS, type MusicName, MUSICS } from '@api/looks.ts';
import { useEffect, useRef, useState } from 'react';

import { api } from '../lib/api.ts';
import { toastError } from '../ui/toast.tsx';

interface Props {
  /** null 이면 자동(새 프로젝트). */
  readonly look: LookName | null;
  readonly music: MusicName | null;
  readonly onLook: (look: LookName | null) => void;
  readonly onMusic: (music: MusicName | null) => void;
  /** 「자동」도 보인다(새 프로젝트). */
  readonly withAuto: boolean;
}

/** 시리즈의 색과 배경 음악 고르기. 음악은 이 PC 가 만들어 들려주므로 키도 한도도 쓰지 않는다. */
export function StylePicker({ look, music, onLook, onMusic, withAuto }: Props) {
  const audio = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState<MusicName | null>(null);
  const halt = () => {
    audio.current?.pause();
    audio.current = null;
  };
  // 창을 닫으면 소리도 멈춘다
  useEffect(() => halt, []);

  const listen = (name: MusicName) => {
    halt();
    if (playing === name) {
      setPlaying(null);
      return;
    }
    const next = new Audio(api.musicSampleUrl(name));
    const done = () => {
      if (audio.current === next) {
        audio.current = null;
        setPlaying(null);
      }
    };
    audio.current = next;
    next.onended = done;
    setPlaying(name);
    next.play().catch((err: unknown) => {
      // 다른 음악을 눌러 멈춘 것은 실패가 아니다
      if (audio.current === next) {
        done();
        toastError(err);
      }
    });
  };

  return (
    <>
      <fieldset className="fld">
        <legend className="lab">영상 색</legend>
        <div className="seg">
          {withAuto && (
            <label className="tab opt">
              <input type="radio" name="pdlg-look" checked={look === null} onChange={() => onLook(null)} />
              자동
            </label>
          )}
          {LOOKS.map((l) => (
            <label key={l.name} className="tab opt">
              <input type="radio" name="pdlg-look" checked={look === l.name} onChange={() => onLook(l.name)} />
              <span className="swatch" aria-hidden style={{ background: `linear-gradient(90deg, ${l.colors.join(', ')})` }} />
              {l.label}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="fld">
        <legend className="lab">배경 음악</legend>
        <div className="voices">
          {withAuto && (
            <div className="voice">
              <label>
                <input type="radio" name="pdlg-music" checked={music === null} onChange={() => onMusic(null)} />
                <b>자동</b>
              </label>
            </div>
          )}
          {MUSICS.map((m) => (
            <div key={m.name} className="voice">
              <label>
                <input type="radio" name="pdlg-music" checked={music === m.name} onChange={() => onMusic(m.name)} />
                <b>{m.label}</b>
                <span className="hint">{m.note}</span>
              </label>
              <button
                type="button"
                className="btn sm"
                aria-label={`${m.label} 음악 ${playing === m.name ? '멈추기' : '듣기'}`}
                onClick={() => listen(m.name)}
              >
                {playing === m.name ? '멈추기' : '듣기'}
              </button>
            </div>
          ))}
        </div>
        <p className="hint">
          {withAuto
            ? '「자동」은 다른 프로젝트에서 덜 사용한 색과 음악을 고릅니다. Claude가 만드는 영상에 사용합니다.'
            : 'Claude가 만드는 영상에 사용합니다. 바꾸면 다음에 만드는 영상부터 적용됩니다.'}
        </p>
      </fieldset>
    </>
  );
}
