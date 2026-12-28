import { and, eq, sql } from 'drizzle-orm';

import { TTS_DEFAULT_SHARE, TTS_TIERS, type TtsTier, type TtsUsagePatch, type TtsUsageView } from '../api/tts.ts';
import type { VideoDatabase } from '../db/open.ts';
import { setting, ttsUsage } from '../db/schema.ts';
import { SpeechError } from './speech-error.ts';

/** 이번 달 한도까지 남은 글자가 모자라 목소리를 만들지 않았다. */
export class TtsLimitError extends SpeechError {}

/** 목소리 엔진이 Google 을 부르기 전에 거치는 한도. */
export interface TtsMeter {
  /** 이만큼 쓸 수 있는지 본다. 모자라면 던진다. */
  require(chars: number): void;
  /** 이만큼 쓴 것으로 적는다. 모자라면 적지 않고 던진다. 돌려준 함수를 부르면 적은 것을 되돌린다. */
  take(chars: number): () => void;
}

/** Google 이 과금하는 글자 수: 공백과 줄바꿈도 센다(화면의 내레이션 글자 수와 다르다). */
export function countTtsChars(text: string): number {
  return [...text].length;
}

export function ttsTier(voice: string): TtsTier {
  if (/-Chirp3-HD-/i.test(voice)) {
    return 'chirp3-hd';
  }
  if (/-(Neural2|Polyglot)-/i.test(voice)) {
    return 'neural2';
  }
  if (/-Studio-/i.test(voice)) {
    return 'studio';
  }
  return /-(Wavenet|Standard)-/i.test(voice) ? 'wavenet-standard' : 'other';
}

const PACIFIC = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit' });

/** Google 결제 보고서의 날은 태평양 시간 자정에 시작한다. 달도 그 기준으로 나눈다. */
export function billingMonth(at: number): string {
  const parts = PACIFIC.formatToParts(at);
  const of = (type: string) => parts.find((p) => p.type === type)!.value;
  return `${of('year')}-${of('month')}`;
}

/** 다음 달이 시작하는 시각. 태평양 시간의 자정은 UTC 7시(서머타임)나 8시다. */
export function nextBillingMonth(at: number): number {
  const month = billingMonth(at);
  const [year, no] = month.split('-').map(Number) as [number, number];
  const summer = Date.UTC(year, no, 1, 7);
  return billingMonth(summer) === month ? summer + 60 * 60_000 : summer;
}

export interface TtsUsageDeps {
  readonly db: VideoDatabase['db'];
  /** 시험이 바꾼다. */
  readonly now?: () => number;
}

/** 목소리 종류마다 이번 달에 쓴 글자 수를 세고 한도를 지킨다. */
export class TtsUsage {
  private readonly now: () => number;

  constructor(private readonly deps: TtsUsageDeps) {
    this.now = deps.now ?? Date.now;
  }

  meter(voice: string): TtsMeter {
    const tier = ttsTier(voice);
    const require = (chars: number) => {
      const { usedChars, limitChars } = this.view(voice);
      if (usedChars + chars > limitChars) {
        throw new TtsLimitError(this.reason(voice, chars));
      }
    };
    return {
      require,
      take: (chars) => {
        require(chars);
        const month = billingMonth(this.now());
        this.add(month, tier, chars);
        return () => this.add(month, tier, -chars);
      },
    };
  }

  view(voice: string): TtsUsageView {
    const tier = ttsTier(voice);
    const { label, freeChars } = TTS_TIERS[tier];
    const defaultLimitChars = Math.floor(freeChars * TTS_DEFAULT_SHARE);
    const row = this.row(tier);
    return {
      voice,
      label,
      freeChars,
      limitChars: this.limit(tier) ?? defaultLimitChars,
      defaultLimitChars,
      usedChars: row.chars + row.otherChars,
      resetsAt: nextBillingMonth(this.now()),
    };
  }

  update(voice: string, patch: TtsUsagePatch): TtsUsageView {
    const tier = ttsTier(voice);
    if (patch.limit === null) {
      this.deps.db
        .delete(setting)
        .where(eq(setting.key, limitKey(tier)))
        .run();
    } else if (patch.limit !== undefined) {
      const value = String(patch.limit);
      this.deps.db
        .insert(setting)
        .values({ key: limitKey(tier), value })
        .onConflictDoUpdate({ target: setting.key, set: { value } })
        .run();
    }
    if (patch.reported !== undefined) {
      // 보고서는 늦게 반영된다. 이 플랫폼이 센 것보다 작게 적어도 센 것은 줄이지 않는다
      const otherChars = Math.max(0, patch.reported - this.row(tier).chars);
      this.deps.db
        .insert(ttsUsage)
        .values({ month: billingMonth(this.now()), tier, otherChars })
        .onConflictDoUpdate({ target: [ttsUsage.month, ttsUsage.tier], set: { otherChars } })
        .run();
    }
    return this.view(voice);
  }

  private row(tier: TtsTier): { readonly chars: number; readonly otherChars: number } {
    const month = billingMonth(this.now());
    const row = this.deps.db
      .select()
      .from(ttsUsage)
      .where(and(eq(ttsUsage.month, month), eq(ttsUsage.tier, tier)))
      .get();
    return row ?? { chars: 0, otherChars: 0 };
  }

  private add(month: string, tier: TtsTier, chars: number): void {
    this.deps.db
      .insert(ttsUsage)
      .values({ month, tier, chars })
      .onConflictDoUpdate({ target: [ttsUsage.month, ttsUsage.tier], set: { chars: sql`${ttsUsage.chars} + ${chars}` } })
      .run();
  }

  private limit(tier: TtsTier): number | null {
    const value = this.deps.db
      .select()
      .from(setting)
      .where(eq(setting.key, limitKey(tier)))
      .get()?.value;
    return value === undefined ? null : Number(value);
  }

  private reason(voice: string, chars: number): string {
    const { label, freeChars, limitChars, usedChars, resetsAt } = this.view(voice);
    const n = (value: number) => value.toLocaleString('ko-KR');
    if (freeChars === 0 && limitChars === 0) {
      return `${voice} 목소리는 매달 무료 한도를 확인할 수 없어 사용하지 않았습니다. 요금을 내고 쓰려면 「설정」에서 월 한도를 정하세요.`;
    }
    const reset = new Date(resetsAt).toLocaleString('ko-KR', { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    return (
      `이번 달 AI 목소리 한도가 부족해 목소리를 만들지 않았습니다. ${label} 한도 ${n(limitChars)}자 중 ${n(usedChars)}자를 썼고, ` +
      `${n(chars)}자가 더 필요합니다. 사용량은 ${reset}에 초기화됩니다. 한도는 「설정」에서 바꿀 수 있습니다.`
    );
  }
}

function limitKey(tier: TtsTier): string {
  return `google.ttsLimit.${tier}`;
}
