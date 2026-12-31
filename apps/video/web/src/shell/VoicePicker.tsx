import { voiceInfo, VOICES } from '@api/voices.ts';
import { useEffect, useRef, useState } from 'react';

import { api } from '../lib/api.ts';
import { useLoad } from '../lib/use-load.ts';
import { toastError } from '../ui/toast.tsx';

interface Props {
  readonly voice: string | null;
  readonly onChange: (voice: string | null) => void;
  /** 고른 말하기 속도로 샘플을 듣는다. 직접 입력이 잘못됐으면 기본 속도(null). */
  readonly speechRate: number | null;
  /** 「기본 목소리」도 보인다(목소리를 고르지 않은 프로젝트의 설정 창). */
  readonly withDefault: boolean;
}

/** AI 목소리 고르기. 목소리마다 「듣기」가 짧은 샘플을 읽어 준다. */
export function VoicePicker({ voice, onChange, speechRate, withDefault }: Props) {
  const info = useLoad(
    'voices',
    () => api.voices(),
    () => false,
  );
  const player = useRef<{ readonly audio: HTMLAudioElement; readonly url: string } | null>(null);
  /** 마지막으로 누른 듣기. 늦게 온 응답이 다른 샘플 위에 겹쳐 나오지 않게 견준다. */
  const turn = useRef(0);
  const [playing, setPlaying] = useState<{ readonly key: string; readonly loading: boolean } | null>(null);

  const halt = () => {
    turn.current++;
    if (player.current !== null) {
      player.current.audio.pause();
      URL.revokeObjectURL(player.current.url);
      player.current = null;
    }
  };
  // 창을 닫으면 소리도 멈춘다
  useEffect(() => halt, []);

  const listen = async (name: string | null) => {
    const key = name ?? '';
    const again = playing?.key === key;
    halt();
    setPlaying(null);
    if (again) {
      return;
    }
    const mine = turn.current;
    setPlaying({ key, loading: true });
    try {
      const wav = await api.voiceSample(name, speechRate);
      if (turn.current !== mine) {
        return;
      }
      const url = URL.createObjectURL(wav);
      const audio = new Audio(url);
      player.current = { audio, url };
      audio.onended = () => {
        if (turn.current === mine) {
          halt();
          setPlaying(null);
        }
      };
      await audio.play();
      if (turn.current === mine) {
        setPlaying({ key, loading: false });
      }
    } catch (err) {
      // 다른 샘플을 눌러 멈춘 것은 실패가 아니다
      if (turn.current === mine) {
        halt();
        setPlaying(null);
        toastError(err);
      }
    }
  };

  const ready = info.data?.ready ?? false;
  const fallback = info.data === null ? null : voiceInfo(info.data.fallback);
  const options = [
    ...(withDefault ? [{ name: null, title: '기본 목소리', note: fallback === null ? '' : `${fallback.gender}, ${fallback.label}` }] : []),
    ...VOICES.map((v) => ({ name: v.name, title: v.label, note: v.gender })),
  ];
  return (
    <fieldset className="fld">
      <legend className="lab">AI 목소리</legend>
      <div className="voices">
        {options.map((o) => {
          const on = playing?.key === (o.name ?? '');
          return (
            <div key={o.name ?? 'default'} className="voice">
              <label>
                <input type="radio" name="pdlg-voice" checked={voice === o.name} onChange={() => onChange(o.name)} />
                <b>{o.title}</b>
                <span className="hint">{o.note}</span>
              </label>
              <button
                type="button"
                className="btn sm"
                disabled={!ready}
                aria-label={`${o.title} 샘플 ${on ? '멈추기' : '듣기'}`}
                onClick={() => void listen(o.name)}
              >
                {on ? (playing.loading ? '준비 중' : '멈추기') : '듣기'}
              </button>
            </div>
          );
        })}
      </div>
      <p className="hint">
        {info.data !== null && !ready
          ? '「설정」의 「AI 목소리」에서 키를 넣으면 샘플을 들을 수 있습니다. 키가 없으면 목소리 없는 영상을 만듭니다.'
          : 'Claude가 만드는 영상에 사용합니다. 아래에서 고른 말하기 속도로 들려주며, 바꾸면 다음에 만드는 영상부터 적용됩니다.'}
      </p>
    </fieldset>
  );
}
