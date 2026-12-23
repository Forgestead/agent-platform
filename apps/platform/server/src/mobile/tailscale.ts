import { log } from '@forgestead/agent-core/log.ts';

import type { TailscaleLogLine, TailscaleResult, TailscaleView } from '../api/mobile.ts';
import type { CommandOutput, RunTailscale } from './tailscale-cli.ts';
import { blocked, json, readState, type ServeConfig, servedUrl, stepsOf, type TailscaleState, urlOf } from './tailscale-state.ts';

/** HTTPS 포트 후보. 앞의 것을 다른 서비스가 쓰고 있으면 다음 것을 쓴다 */
const PORTS = [443, 8443, 10000] as const;
/** 뒤의 공백까지 본다. 나오는 중인 글에서 잘린 주소를 잡지 않는다 */
const CONSENT_LINK = /https:\/\/login\.tailscale\.com\/\S+(?=\s)/;
const LOG_LINES = 50;
const OUTPUT_MAX = 500;

/**
 * 「모바일 연동」 화면의 Tailscale. `tailscale serve` 로 폰이 붙는 문을 내 테일넷 안의 HTTPS 주소에 잇는다(`connect`).
 * 인증서는 Tailscale 이 만든다. 인터넷에 여는 `funnel` 은 쓰지 않는다. 설정을 바꾸는 명령은 사람이 단추를 눌렀을 때만 돌고,
 * 화면이 열려 있는 동안에는 상태만 읽는다(`view`).
 */
export class Tailscale {
  readonly #find: () => RunTailscale | null;
  readonly #target: string;
  readonly #now: () => number;
  readonly #log: TailscaleLogLine[] = [];
  #last = '';
  #connecting: Promise<TailscaleResult> | null = null;

  constructor(find: () => RunTailscale | null, phonePort: number, now: () => number = Date.now) {
    this.#find = find;
    this.#target = `http://127.0.0.1:${phonePort}`;
    this.#now = now;
  }

  /** 단계별 상태와 연결 기록. 아무것도 바꾸지 않는다 */
  async view(publicUrl: string | null): Promise<TailscaleView> {
    const exec = this.#find();
    const state = exec === null ? null : await this.#state(exec);
    if (state === null) {
      this.#seen('Tailscale이 설치되어 있지 않습니다.');
    }
    const ready = exec !== null && state !== null && blocked(state) === null;
    const serving = ready ? (json<ServeConfig>(await exec(['serve', 'status', '--json'])) ?? {}) : {};
    return {
      steps: stepsOf(state, state === null ? null : servedUrl(serving, state.name, this.#target), publicUrl),
      account: state?.account ?? null,
      devices: state?.devices ?? [],
      health: state?.health ?? [],
      log: [...this.#log],
    };
  }

  /** 이미 연결하는 중이면 그 결과를 함께 기다린다(화면을 새로 열고 다시 누른 때) */
  connect(): Promise<TailscaleResult> {
    this.#connecting ??= this.#connect().finally(() => {
      this.#connecting = null;
    });
    return this.#connecting;
  }

  async #connect(): Promise<TailscaleResult> {
    const exec = this.#find();
    if (exec === null) {
      return this.#fail('이 PC에서 Tailscale을 찾지 못했습니다. 먼저 설치하고 로그인하세요.', 'https://tailscale.com/download');
    }
    const state = await this.#state(exec);
    const stop = blocked(state);
    if (stop !== null) {
      return this.#fail(stop.detail, stop.link);
    }
    const serving = json<ServeConfig>(await exec(['serve', 'status', '--json'])) ?? {};
    const port = PORTS.find((p) => free(serving, state.name, p, this.#target));
    if (port === undefined) {
      return this.#fail('Tailscale의 HTTPS 포트(443, 8443, 10000)를 다른 서비스가 모두 쓰고 있습니다.');
    }
    // HTTPS 를 켠 적이 없는 테일넷이면 허용 링크를 내놓고 사람이 허용할 때까지 끝나지 않는다. 링크가 나오면 바로 알린다
    const args = ['serve', '--bg', '--yes', `--https=${port}`, this.#target];
    this.#note(`실행: tailscale ${args.join(' ')}`);
    const out = await exec(args, CONSENT_LINK);
    if (out.code !== 0) {
      return this.#refused(out);
    }
    const publicUrl = urlOf(state.name, port);
    this.#note(`연결했습니다: ${publicUrl}`);
    return { ok: true, publicUrl, result: `${publicUrl}로 연결했습니다.` };
  }

  #refused(out: CommandOutput): TailscaleResult {
    const link = CONSENT_LINK.exec(`${out.text}\n`)?.[0];
    if (link !== undefined) {
      return this.#fail(
        '이 Tailscale 계정에서 HTTPS를 처음 사용합니다. 링크를 열어 허용하면 이어서 연결합니다. 허용하면 이 PC의 Tailscale 이름이 공개 인증서 기록에 남습니다.',
        link,
      );
    }
    if (out.text !== '') {
      this.#push(out.text.slice(0, OUTPUT_MAX), true);
    }
    return out.timedOut === true
      ? this.#fail(
          'Tailscale이 제한 시간 안에 연결하지 못했습니다. HTTPS Certificates가 켜져 있는지 확인하세요.',
          'https://login.tailscale.com/admin/dns',
        )
      : this.#fail(`Tailscale이 연결하지 못했습니다(종료 코드 ${out.code}). 자세한 내용은 연결 기록에 있습니다.`);
  }

  async #state(exec: RunTailscale): Promise<TailscaleState> {
    const out = await exec(['status', '--json']);
    const state = readState(out);
    const https = state.backend === 'Running' ? `, HTTPS ${state.https ? '켜짐' : '꺼짐'}` : '';
    // 앱이 꺼져 있으면 JSON 대신 까닭을 글로 내놓는다
    const why = state.backend === null && out.text !== '' ? `: ${out.text.slice(0, OUTPUT_MAX)}` : '';
    this.#seen(`Tailscale 상태: ${state.timedOut ? '응답 없음' : (state.backend ?? '실행 중 아님')}${https}${why}`);
    return state;
  }

  /** 자주 읽는 상태는 바뀌었을 때만 적는다 */
  #seen(text: string): void {
    if (text !== this.#last) {
      this.#last = text;
      this.#note(text);
    }
  }

  #note(text: string): void {
    log.info(text);
    this.#push(text, false);
  }

  #fail(result: string, link?: string): TailscaleResult {
    log.warn(`Tailscale 연결 실패: ${result}`);
    this.#push(result, true);
    return { ok: false, result, ...(link === undefined ? {} : { link }) };
  }

  #push(text: string, error: boolean): void {
    this.#log.push({ at: this.#now(), text, error });
    this.#log.splice(0, this.#log.length - LOG_LINES);
  }
}

/** 그 포트가 비었거나 이미 허브를 가리킨다. 다른 서비스가 쓰는 포트는 덮어쓰지 않는다. */
function free(config: ServeConfig, name: string, port: number, target: string): boolean {
  const handlers = config.Web?.[`${name}:${port}`]?.Handlers;
  if (handlers === undefined) {
    return config.TCP?.[String(port)] === undefined;
  }
  return Object.keys(handlers).length === 1 && handlers['/']?.Proxy === target;
}
