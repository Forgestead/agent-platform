import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, test } from 'bun:test';

import type { TtsUsageView } from '../src/api/tts.ts';
import { openVideoMemoryDatabase } from '../src/db/open.ts';
import { DEFAULT_GOOGLE_VOICE, googleSpeech } from '../src/render/google-tts.ts';
import { renderEpisode } from '../src/render/render-episode.ts';
import { billingMonth, countTtsChars, nextBillingMonth, TtsLimitError, ttsTier, TtsUsage } from '../src/render/tts-usage.ts';
import { parseEpisodeVisual } from '../src/render/visual-schema.ts';
import { encodeWav } from '../src/render/wav.ts';
import { fakeGoogle } from './support/fake-google.ts';
import { type Harness, harness } from './support/harness.ts';
import { BASE, client } from './support/http.ts';

const VOICE = DEFAULT_GOOGLE_VOICE;
const signal = new AbortController().signal;
const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0)) {
    await fn();
  }
});

function usage(now: () => number = Date.now): TtsUsage {
  const database = openVideoMemoryDatabase();
  cleanups.push(() => database.close());
  return new TtsUsage({ db: database.db, now });
}

const wav = () =>
  Response.json({ audioContent: Buffer.from(encodeWav({ sampleRate: 24_000, samples: new Int16Array(2400) })).toString('base64') });

/** 정해 준 상태를 차례로 돌려주는 Google. 다 쓰면 성공한다. */
function speech(u: TtsUsage, statuses: number[] = []) {
  const sent: string[] = [];
  const engine = googleSpeech({
    apiKey: 'k',
    voice: VOICE,
    speakingRate: 1,
    meter: u.meter(VOICE),
    retryBaseMs: 0,
    fetch: ((_url: string, init: RequestInit) => {
      sent.push((JSON.parse(init.body as string) as { input: { text: string } }).input.text);
      const status = statuses.shift() ?? 200;
      return Promise.resolve(status === 200 ? wav() : Response.json({ error: { message: '거절' } }, { status }));
    }) as unknown as typeof fetch,
  });
  return { engine, sent };
}

describe('목소리 종류와 달', () => {
  test('목소리 이름으로 종류와 무료 한도를 고르고, 기본 한도는 그 90%다', () => {
    const u = usage();
    const of = (voice: string) => {
      const v = u.view(voice);
      return [ttsTier(voice), v.freeChars, v.limitChars];
    };
    expect(of('ko-KR-Chirp3-HD-Charon')).toEqual(['chirp3-hd', 1_000_000, 900_000]);
    expect(of('ko-KR-Neural2-A')).toEqual(['neural2', 1_000_000, 900_000]);
    expect(of('en-US-Studio-O')).toEqual(['studio', 1_000_000, 900_000]);
    expect(of('ko-KR-Wavenet-A')).toEqual(['wavenet-standard', 4_000_000, 3_600_000]);
    expect(of('ko-KR-Standard-A')).toEqual(['wavenet-standard', 4_000_000, 3_600_000]);
    expect(of('Kore')).toEqual(['other', 0, 0]);
  });

  test('공백과 줄바꿈도 세고 이모지는 한 글자다', () => {
    expect(countTtsChars('가 나\n다😀')).toBe(6);
  });

  test('달은 태평양 시간으로 바뀐다(서머타임 포함)', () => {
    const at = (iso: string) => Date.parse(iso);
    expect(billingMonth(at('2027-01-01T07:59:59Z'))).toBe('2026-12');
    expect(billingMonth(at('2027-01-01T08:00:00Z'))).toBe('2027-01');
    expect(new Date(nextBillingMonth(at('2026-12-28T00:00:00Z'))).toISOString()).toBe('2027-01-01T08:00:00.000Z');
    expect(new Date(nextBillingMonth(at('2026-07-15T00:00:00Z'))).toISOString()).toBe('2026-08-01T07:00:00.000Z');
  });
});

describe('한도', () => {
  test('종류마다 따로 세고, 달이 바뀌면 0 에서 시작한다', () => {
    let now = Date.parse('2026-12-28T00:00:00Z');
    const u = usage(() => now);
    u.meter(VOICE).take(900_000);
    expect(() => u.meter(VOICE).take(1)).toThrow(TtsLimitError);
    expect(u.view(VOICE).usedChars).toBe(900_000);
    u.meter('ko-KR-Wavenet-A').take(10);
    expect(u.view('ko-KR-Standard-A').usedChars).toBe(10);
    now = Date.parse('2027-01-01T08:00:00Z');
    u.meter(VOICE).take(1);
    expect(u.view(VOICE).usedChars).toBe(1);
  });

  test('무료 한도를 모르는 목소리는 한도를 정하기 전에는 쓰지 않는다', () => {
    const u = usage();
    expect(() => u.meter('Kore').take(1)).toThrow('무료 한도를 확인할 수 없어');
    u.update('Kore', { limit: 100 });
    u.meter('Kore').take(1);
  });

  test('한도에 걸리면 Google 을 부르지 않는다', async () => {
    const u = usage();
    u.update(VOICE, { limit: 10 });
    const { engine, sent } = speech(u);
    await engine.synthesize('12345 789.', signal);
    expect(u.view(VOICE).usedChars).toBe(10);
    await expect(engine.synthesize('말', signal)).rejects.toThrow(TtsLimitError);
    expect(sent).toEqual(['12345 789.']);
  });

  test('거절(4xx)은 되돌리고, 과금됐는지 모르는 5xx 는 쓴 것으로 둔다', async () => {
    const u = usage();
    await expect(speech(u, [403]).engine.synthesize('12345', signal)).rejects.toThrow('403');
    expect(u.view(VOICE).usedChars).toBe(0);
    await speech(u, [429]).engine.synthesize('12345', signal);
    expect(u.view(VOICE).usedChars).toBe(5);
    await speech(u, [503]).engine.synthesize('12345', signal);
    expect(u.view(VOICE).usedChars).toBe(15);
  });

  test('영상에 필요한 글자가 남은 한도보다 많으면 한 문장도 읽지 않고 멈춘다', async () => {
    const u = usage();
    u.update(VOICE, { limit: 15 });
    const { engine, sent } = speech(u);
    const outDir = mkdtempSync(join(tmpdir(), 'va-tts-'));
    cleanups.push(() => rmSync(outDir, { recursive: true, force: true }));
    const visual = parseEpisodeVisual({
      title: '시험',
      scenes: [
        {
          id: 'one',
          heading: null,
          elements: [{ id: 'a', kind: 'box', at: [2, 2], size: [4, 1.5], label: '상자' }],
          beats: ['1234567890', 'abcdefghij'].map((say) => ({ say, show: [] })),
        },
      ],
    });
    const render = () =>
      renderEpisode({
        visual,
        cover: { title: '시험', series: null, part: null },
        speech: engine,
        outDir,
        browserPath: '/없음',
        ffmpegPath: '/없음',
        signal,
      });
    await expect(render()).rejects.toThrow('20자가 더 필요합니다');
    expect(sent).toEqual([]);

    // 한도를 늘리면 읽는다. 읽어 둔 문장은 다시 쓰므로 한도를 다시 줄여도 막지 않는다(이 시험은 브라우저가 없어 그 뒤에 실패한다)
    u.update(VOICE, { limit: 20 });
    await expect(render()).rejects.not.toThrow(TtsLimitError);
    expect(sent).toHaveLength(2);
    await expect(render()).rejects.not.toThrow(TtsLimitError);
    expect(sent).toHaveLength(2);
    expect(u.view(VOICE).usedChars).toBe(20);
  });

  test('보고서 값으로 맞추되, 이 플랫폼이 센 것보다 줄이지 않는다', () => {
    const u = usage();
    u.meter(VOICE).take(100);
    expect(u.update(VOICE, { reported: 500 }).usedChars).toBe(500);
    u.meter(VOICE).take(10);
    expect(u.view(VOICE).usedChars).toBe(510);
    expect(u.update(VOICE, { reported: 0 }).usedChars).toBe(110);
  });
});

describe('설정 화면의 한도', () => {
  test('사용량을 보이고 한도를 바꾸며, 키 시험도 한도를 지킨다', async () => {
    const google = fakeGoogle([(c) => (c.url.startsWith('https://texttospeech') ? wav() : undefined)]);
    const h: Harness = harness({ fetch: google.fetch, env: { VIDEO_AGENT_GOOGLE_TTS_KEY: 'k' } });
    cleanups.push(() => h.close());
    const c = client(h);
    const read = async () => (await (await c.get('/api/settings/tts')).json()) as TtsUsageView;
    expect((await c.json('POST', '/api/settings/google/test-tts')).status).toBe(200);
    const used = (await read()).usedChars;
    expect(used).toBeGreaterThan(0);

    const saved = (await (await c.json('PUT', '/api/settings/tts', { limit: used })).json()) as TtsUsageView;
    expect([saved.limitChars, saved.defaultLimitChars]).toEqual([used, 900_000]);
    const blocked = await c.json('POST', '/api/settings/google/test-tts');
    expect(blocked.status).toBe(409);
    expect(((await blocked.json()) as { result: string }).result).toContain('한도가 부족해');
    expect(google.find((x) => x.url.startsWith('https://texttospeech'))).toHaveLength(1);

    await c.json('PUT', '/api/settings/tts', { limit: null });
    expect((await read()).limitChars).toBe(900_000);
    expect((await c.json('PUT', '/api/settings/tts', { limit: -1 })).status).toBe(400);
  });

  test('바꾸기는 화면 요청만 받는다', async () => {
    const h = harness();
    cleanups.push(() => h.close());
    const res = await client(h).handler(
      new Request(`${BASE}/api/settings/tts`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ limit: 5_000_000 }),
      }),
    );
    expect(res.status).toBe(409);
  });
});
