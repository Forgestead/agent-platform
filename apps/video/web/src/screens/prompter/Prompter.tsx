import { CHARS_PER_SECOND } from '@api/reading.ts';
import type { ScriptSection } from '@api/stage-data.ts';
import { spans, timeRange } from '@api/timecode.ts';
import { type KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { seconds } from '../../lib/format.ts';
import {
  elapsedAt,
  parsePrefs,
  prompterAt,
  type PrompterPrefs,
  sectionDurations,
  SPEED_MAX,
  SPEED_MIN,
  stepFont,
  stepSpeed,
} from '../../lib/prompter.ts';
import { KEYS, readText, writeText } from '../../lib/storage.ts';

/** 읽는 줄: 창 높이의 이 비율 자리. 지금 읽는 글이 이 줄에 오게 흘린다. */
const READ_LINE = 0.35;

type PrompterSection = Pick<ScriptSection, 'id' | 'name' | 'seconds' | 'narration' | 'onScreenText'>;

/** 「프롬프터」 단추: 누르면 대본의 내레이션을 크게 띄우는 창을 연다. */
export function PrompterButton(props: {
  readonly title: string;
  readonly sections: readonly PrompterSection[];
  readonly className?: string;
  readonly charsPerSec?: number;
}) {
  const [open, setOpen] = useState(false);
  const empty = props.sections.every((s) => s.narration.trim() === '');
  return (
    <>
      <button
        type="button"
        className={props.className ?? 'btn sm'}
        onClick={() => setOpen(true)}
        disabled={empty}
        title={empty ? '읽을 내레이션이 없습니다' : '내레이션을 크게 표시하고 읽는 속도에 맞춰 스크롤합니다(녹음할 때)'}
      >
        프롬프터
      </button>
      {open && (
        <Prompter
          title={props.title}
          sections={props.sections}
          charsPerSec={props.charsPerSec ?? CHARS_PER_SECOND}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

/**
 * 프롬프터 창: 구성마다 이름과 시각, 큰 내레이션. 재생하면 읽는 속도(초당 글자 x 배속)로 위로 흘린다. 멈춘 동안은 손으로
 * 옮길 수 있고, 다시 재생하면 읽는 줄에 있는 자리부터 잇는다. 글자 크기, 배속, 좌우 뒤집기는 브라우저에 남긴다.
 * 글쇠: Space 재생/멈춤, 위/아래 배속, +/- 글자 크기, Home 처음부터, M 좌우 뒤집기, Esc 닫기.
 */
function Prompter(props: {
  readonly title: string;
  readonly sections: readonly PrompterSection[];
  readonly charsPerSec: number;
  readonly onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const narr = useRef<(HTMLElement | null)[]>([]);
  const playButton = useRef<HTMLButtonElement>(null);
  const [prefs, setPrefsState] = useState<PrompterPrefs>(() => parsePrefs(readText(KEYS.prompter)));
  const [playing, setPlaying] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const elapsedRef = useRef(0);
  const times = useMemo(() => spans(props.sections), [props.sections]);
  const durations = useMemo(
    () =>
      sectionDurations(
        props.sections.map((s) => s.narration),
        props.charsPerSec,
        prefs.speed,
      ),
    [props.sections, props.charsPerSec, prefs.speed],
  );
  const total = durations.reduce((a, b) => a + b, 0);
  const point = prompterAt(durations, elapsed);

  const setPrefs = (next: PrompterPrefs) => {
    setPrefsState(next);
    writeText(KEYS.prompter, JSON.stringify(next));
  };

  useEffect(() => {
    const d = ref.current;
    if (d !== null && !d.open) {
      d.showModal();
      playButton.current?.focus();
    }
  }, []);

  /** 흐른 시간의 자리를 읽는 줄에 맞춘다. */
  const scrollTo = useCallback(
    (t: number) => {
      const box = scroller.current;
      const p = prompterAt(durations, t);
      const el = narr.current[p.index];
      if (box === null || el === null || el === undefined) {
        return;
      }
      box.scrollTop = el.offsetTop + el.offsetHeight * p.fraction - box.clientHeight * READ_LINE;
    },
    [durations],
  );

  /** 지금 스크롤 자리(읽는 줄)에서 흐른 시간을 거꾸로 구한다. */
  const elapsedFromScroll = useCallback((): number => {
    const box = scroller.current;
    if (box === null) {
      return elapsedRef.current;
    }
    const line = box.scrollTop + box.clientHeight * READ_LINE;
    let index = 0;
    for (let i = 0; i < narr.current.length; i++) {
      const el = narr.current[i];
      if (el !== null && el !== undefined && el.offsetTop <= line) {
        index = i;
      }
    }
    const el = narr.current[index];
    const fraction = el === null || el === undefined || el.offsetHeight === 0 ? 0 : (line - el.offsetTop) / el.offsetHeight;
    return elapsedAt(durations, index, fraction);
  }, [durations]);

  // 재생: 화면을 그릴 때마다 흐른 시간을 더하고 자리를 맞춘다
  useEffect(() => {
    if (!playing) {
      return;
    }
    let last = performance.now();
    let frame = requestAnimationFrame(function tick(now) {
      const t = Math.min(total, elapsedRef.current + (now - last) / 1000);
      last = now;
      elapsedRef.current = t;
      setElapsed(t);
      scrollTo(t);
      if (t >= total) {
        setPlaying(false);
        return;
      }
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [playing, total, scrollTo]);

  // 배속이나 글자 크기를 바꾸면 읽던 자리를 그대로 둔다
  const keepPlace = (next: PrompterPrefs) => {
    const before = prompterAt(durations, elapsedRef.current);
    setPrefs(next);
    const nd = sectionDurations(
      props.sections.map((s) => s.narration),
      props.charsPerSec,
      next.speed,
    );
    const t = elapsedAt(nd, before.index, before.fraction);
    elapsedRef.current = t;
    setElapsed(t);
  };
  // 글자 크기가 바뀐 뒤(그린 뒤) 자리를 다시 맞춘다
  useEffect(() => {
    scrollTo(elapsedRef.current);
  }, [prefs.font, prefs.speed, scrollTo]);

  const toggle = () => {
    if (!playing) {
      // 멈춘 동안 손으로 옮겼으면 그 자리부터
      const t = elapsedFromScroll();
      elapsedRef.current = t >= total ? 0 : t;
      setElapsed(elapsedRef.current);
    }
    setPlaying(!playing);
  };
  const restart = () => {
    elapsedRef.current = 0;
    setElapsed(0);
    scrollTo(0);
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey) {
      return;
    }
    const k = e.key;
    if (k === ' ') {
      e.preventDefault();
      toggle();
    } else if (k === 'ArrowUp') {
      e.preventDefault();
      keepPlace({ ...prefs, speed: stepSpeed(prefs.speed, 1) });
    } else if (k === 'ArrowDown') {
      e.preventDefault();
      keepPlace({ ...prefs, speed: stepSpeed(prefs.speed, -1) });
    } else if (k === '+' || k === '=') {
      e.preventDefault();
      keepPlace({ ...prefs, font: stepFont(prefs.font, 1) });
    } else if (k === '-') {
      e.preventDefault();
      keepPlace({ ...prefs, font: stepFont(prefs.font, -1) });
    } else if (k === 'Home') {
      e.preventDefault();
      restart();
    } else if (k === 'm' || k === 'M') {
      e.preventDefault();
      setPrefs({ ...prefs, mirror: !prefs.mirror });
    }
  };

  return (
    <dialog ref={ref} className="prompter" onClose={props.onClose} onKeyDown={onKey} aria-label={`${props.title} 프롬프터`}>
      <div className="pbar">
        <button ref={playButton} className="btn primary" onClick={toggle} aria-pressed={playing} title="재생/멈춤 (Space)">
          {playing ? '멈춤' : point.done ? '처음부터 재생' : '재생'}
        </button>
        <button className="btn sm" onClick={restart} title="처음부터 (Home)">
          처음
        </button>
        <span className="pgrp" role="group" aria-label="배속">
          <button
            className="btn sm"
            onClick={() => keepPlace({ ...prefs, speed: stepSpeed(prefs.speed, -1) })}
            disabled={prefs.speed <= SPEED_MIN}
            title="느리게 (아래 화살표)"
            aria-label="느리게"
          >
            -
          </button>
          <span className="num pval" aria-live="polite">
            {prefs.speed.toFixed(1)}배
          </span>
          <button
            className="btn sm"
            onClick={() => keepPlace({ ...prefs, speed: stepSpeed(prefs.speed, 1) })}
            disabled={prefs.speed >= SPEED_MAX}
            title="빠르게 (위 화살표)"
            aria-label="빠르게"
          >
            +
          </button>
        </span>
        <span className="pgrp" role="group" aria-label="글자 크기">
          <button className="btn sm" onClick={() => keepPlace({ ...prefs, font: stepFont(prefs.font, -1) })} title="글자 작게 (-)">
            가-
          </button>
          <button className="btn sm" onClick={() => keepPlace({ ...prefs, font: stepFont(prefs.font, 1) })} title="글자 크게 (+)">
            가+
          </button>
        </span>
        <button
          className={`btn sm ${prefs.mirror ? 'on' : ''}`}
          onClick={() => setPrefs({ ...prefs, mirror: !prefs.mirror })}
          aria-pressed={prefs.mirror}
          title="좌우 뒤집기(반사판 프롬프터) (M)"
        >
          좌우 뒤집기
        </button>
        <span className="sp" />
        <span className="hint num" title={`초당 ${props.charsPerSec}자 x ${prefs.speed.toFixed(1)}배로 읽는 시간`}>
          {seconds(Math.round(elapsed))} / {seconds(Math.round(total))}
        </span>
        <button className="btn sm" onClick={() => ref.current?.close()} title="닫기 (Esc)">
          닫기
        </button>
      </div>
      <div className="pwrap">
        <div className="pline" aria-hidden style={{ top: `${READ_LINE * 100}%` }} />
        <div
          ref={scroller}
          className="pscroll"
          tabIndex={0}
          aria-label="내레이션"
          onWheel={() => playing && setPlaying(false)}
          onTouchStart={() => playing && setPlaying(false)}
        >
          <div className={`ptext ${prefs.mirror ? 'mirror' : ''}`} style={{ fontSize: prefs.font }}>
            {props.sections.map((s, i) => (
              <section key={s.id} className={i === point.index && !point.done ? 'now' : ''}>
                <h3>
                  {i + 1}. {s.name} <span className="num">{timeRange(times[i]!)}</span>
                </h3>
                <p
                  ref={(el) => {
                    narr.current[i] = el;
                  }}
                >
                  {s.narration.trim() === '' ? <span className="muted">(내레이션 없음, {seconds(s.seconds)} 화면만)</span> : s.narration}
                </p>
                {s.onScreenText !== '' && <div className="post">화면 텍스트: {s.onScreenText}</div>}
              </section>
            ))}
            <div className="pend">끝</div>
          </div>
        </div>
      </div>
    </dialog>
  );
}
