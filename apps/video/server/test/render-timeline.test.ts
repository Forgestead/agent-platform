import { describe, expect, test } from 'bun:test';

import { captionCues, chapterLines, chapters, splitSentences, toSrt } from '../src/render/captions.ts';
import { silentSpeech } from '../src/render/speech.ts';
import { FPS } from '../src/render/theme.ts';
import { animationWindows, buildTimeline, COVER_SEC, framesToCapture, GAP_SEC, LEAD_SEC, TAIL_SEC } from '../src/render/timeline.ts';
import { parseEpisodeVisual } from '../src/render/visual-schema.ts';
import { encodeWav, parseWav, pcmSeconds, placeClips, resample, SAMPLE_RATE, silence } from '../src/render/wav.ts';

const visual = parseEpisodeVisual({
  title: '시험',
  scenes: [
    {
      id: 'one',
      heading: '하나',
      elements: [
        { id: 'a', kind: 'box', at: [1, 2], size: [2, 1], label: 'A' },
        { id: 'l', kind: 'bullets', at: [5, 2], size: [6, 3], items: ['x', 'y'] },
        { id: 'b', kind: 'box', at: [1, 6], size: [2, 1], label: 'B' },
      ],
      beats: [
        { say: '첫 박자. 두 문장입니다.', show: ['l.2'] },
        { say: '둘째 박자', show: ['b'], focus: ['a'], hide: ['l'] },
      ],
    },
    { id: 'two', heading: '둘', elements: [], beats: [{ say: '셋째' }] },
  ],
});

describe('시간표', () => {
  const tl = buildTimeline(visual, [[2, 3], [1.5]]);
  const [one, two] = tl.scenes;

  test('제목 화면 뒤 장면마다 앞 여유, 박자 사이 틈, 끝 여유를 둔다', () => {
    expect(one!.start).toBe(COVER_SEC);
    expect(one!.beats[0]!.start).toBeCloseTo(COVER_SEC + LEAD_SEC);
    expect(one!.beats[0]!.end).toBeCloseTo(COVER_SEC + LEAD_SEC + 2 + GAP_SEC);
    // 장면의 끝은 프레임에 맞춰 올린다(한 프레임보다 적게)
    const late = one!.end - (one!.beats[1]!.start + 3 + TAIL_SEC);
    expect(late).toBeGreaterThanOrEqual(-1e-9);
    expect(late).toBeLessThan(1 / FPS);
    expect(one!.end * FPS).toBeCloseTo(Math.round(one!.end * FPS), 6);
    expect(two!.start).toBe(one!.end);
    const lastLate = tl.total - (two!.start + LEAD_SEC + 1.5 + TAIL_SEC);
    expect(lastLate).toBeGreaterThanOrEqual(-1e-9);
    expect(lastLate).toBeLessThan(1 / FPS);
  });

  test('show 에 없는 요소는 장면 시작에, 부분만 나온 요소는 그 박자에 나타나고, hide 와 focus 를 따른다', () => {
    const b0 = one!.beats[0]!.start;
    const b1 = one!.beats[1]!.start;
    expect(one!.cues.get('a')).toEqual({ appear: one!.start, disappear: null, focus: [[b1, one!.beats[1]!.end]] });
    expect(one!.cues.get('l')).toMatchObject({ appear: b0, disappear: b1 });
    expect(one!.cues.get('l.2')).toMatchObject({ appear: b0 });
    expect(one!.cues.has('l.1')).toBe(false);
    expect(one!.cues.get('b')).toMatchObject({ appear: b1 });
  });

  test('음성 길이 표가 설계와 다르면 던진다', () => {
    expect(() => buildTimeline(visual, [[2]])).toThrow('장면 수');
    expect(() => buildTimeline(visual, [[2], [1]])).toThrow('박자 수');
  });

  test('움직이는 구간과 그 바로 뒤 프레임만 새로 찍는다', () => {
    const plan = framesToCapture(tl, 30);
    expect(plan.length).toBe(Math.ceil(tl.total * 30));
    expect(plan[0]).toBe(true);
    const moving = plan.filter(Boolean).length;
    expect(moving).toBeLessThan(plan.length);
    // 장면 둘의 시작은 움직이는 구간이다
    expect(plan[Math.floor(two!.start * 30) + 1]).toBe(true);
    expect(animationWindows(tl).length).toBeGreaterThan(3);
  });
});

describe('자막과 챕터', () => {
  const tl = buildTimeline(visual, [[2, 3], [1.5]]);

  test('박자를 문장으로 나누고 음성 길이를 글자 수로 나눠 준다', () => {
    const cues = captionCues(visual, tl);
    expect(cues.map((c) => c.text)).toEqual(['첫 박자.', '두 문장입니다.', '둘째 박자', '셋째']);
    expect(cues[0]!.start).toBeCloseTo(tl.scenes[0]!.beats[0]!.start);
    expect(cues[1]!.end).toBeCloseTo(tl.scenes[0]!.beats[0]!.start + 2);
    expect(toSrt(cues.slice(0, 1))).toBe('1\n00:00:03,350 --> 00:00:04,077\n첫 박자.\n');
  });

  test('긴 문장은 띄어쓰기에서 나눈다', () => {
    const parts = splitSentences('가나다라마바사 '.repeat(10).trim());
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((p) => p.length <= 42)).toBe(true);
  });

  test('챕터는 셋 이상이고 모두 10초 이상일 때만 낸다', () => {
    expect(chapters(tl)).toEqual([]);
    const long = buildTimeline(
      parseEpisodeVisual({
        title: 't',
        scenes: ['가', '나', '다'].map((h, i) => ({ id: `s${i}`, heading: h, elements: [], beats: [{ say: '말' }] })),
      }),
      [[12], [12], [12]],
    );
    const list = chapters(long);
    expect(list.map((c) => c.title)).toEqual(['가', '나', '다']);
    expect(list[0]!.start).toBe(0);
    expect(chapterLines(list).split('\n')[0]).toBe('0:00 가');
  });
});

describe('음성 바이트', () => {
  test('WAV 를 쓰고 다시 읽으면 같다', () => {
    const pcm = { sampleRate: 16_000, samples: Int16Array.from([0, 100, -100, 32_000]) };
    const back = parseWav(encodeWav(pcm));
    expect(back.sampleRate).toBe(16_000);
    expect([...back.samples]).toEqual([0, 100, -100, 32_000]);
    expect(() => parseWav(new Uint8Array(20))).toThrow('WAV');
  });

  test('표본률을 맞추고 시각에 놓는다', () => {
    const half = resample({ sampleRate: 48_000, samples: new Int16Array(48_000) }, SAMPLE_RATE);
    expect(pcmSeconds(half)).toBe(1);
    const clip = { sampleRate: SAMPLE_RATE, samples: new Int16Array(10).fill(7) };
    const track = placeClips(1, [{ at: 0.5, pcm: clip }]);
    expect(track.samples[12_000]).toBe(7);
    expect(track.samples[11_999]).toBe(0);
    expect(pcmSeconds(silence(2))).toBe(2);
  });

  test('소리 없는 엔진은 읽는 시간만큼의 정적이다(최소 0.8초)', async () => {
    const engine = silentSpeech(7);
    const signal = new AbortController().signal;
    expect(pcmSeconds(await engine.synthesize('가'.repeat(14), signal))).toBe(2);
    expect(pcmSeconds(await engine.synthesize('가', signal))).toBe(0.8);
  });
});
