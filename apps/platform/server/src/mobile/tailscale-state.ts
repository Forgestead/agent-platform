import type { TailscaleDevice, TailscaleStep } from '../api/mobile.ts';
import type { CommandOutput } from './tailscale-cli.ts';

/** Tailscale CLI 가 내놓은 것을 읽어 화면의 단계로 바꾼다. 명령을 돌리지 않는다. */

interface RawDevice {
  readonly HostName?: unknown;
  readonly DNSName?: unknown;
  readonly OS?: unknown;
  readonly Online?: unknown;
  readonly UserID?: unknown;
}

/** `tailscale status --json` 에서 쓰는 칸 */
interface RawStatus {
  readonly Version?: unknown;
  readonly BackendState?: unknown;
  readonly Self?: RawDevice;
  readonly CertDomains?: unknown;
  readonly Health?: unknown;
  readonly Peer?: Readonly<Record<string, RawDevice>> | null;
  readonly User?: Readonly<Record<string, { readonly LoginName?: unknown }>> | null;
}

/** `tailscale serve status --json` 에서 쓰는 칸 */
export interface ServeConfig {
  readonly TCP?: Readonly<Record<string, unknown>>;
  readonly Web?: Readonly<Record<string, { readonly Handlers?: Readonly<Record<string, { readonly Proxy?: unknown }>> }>>;
}

export interface TailscaleState {
  /** `Running`, `NeedsLogin`, `Stopped` 따위. 앱이 답하지 않으면 null */
  readonly backend: string | null;
  /** 상한 안에 답이 없었다 */
  readonly timedOut: boolean;
  readonly version: string | null;
  /** 테일넷 안의 이 PC 이름. MagicDNS 가 꺼져 있으면 빈 글 */
  readonly name: string;
  /** 테일넷에서 HTTPS 인증서를 켰다 */
  readonly https: boolean;
  readonly health: readonly string[];
  /** 로그인된 계정 */
  readonly account: string | null;
  /** 이 PC 가 먼저다 */
  readonly devices: readonly TailscaleDevice[];
}

const DOWNLOAD = 'https://tailscale.com/download';
const ADMIN = 'https://login.tailscale.com/admin';

export function readState(out: CommandOutput): TailscaleState {
  const raw = json<RawStatus>(out);
  const running = raw?.BackendState === 'Running';
  return {
    backend: text(raw?.BackendState) || null,
    timedOut: out.timedOut === true,
    // 1.106.7-t1234-g5678 에서 앞의 번호만
    version: text(raw?.Version).split('-')[0] || null,
    name: text(raw?.Self?.DNSName).replace(/\.$/, ''),
    https: Array.isArray(raw?.CertDomains) && raw.CertDomains.length > 0,
    health: Array.isArray(raw?.Health) ? raw.Health.filter((h) => typeof h === 'string') : [],
    account: text(raw?.User?.[String(raw.Self?.UserID)]?.LoginName) || null,
    devices: running ? [deviceOf(raw.Self ?? {}, true), ...Object.values(raw.Peer ?? {}).map((p) => deviceOf(p, false))] : [],
  };
}

function text(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

/** iOS 는 `HostName` 을 `localhost` 로 알리기도 한다. 관리 화면과 같은 이름인 DNS 이름의 첫 마디를 먼저 쓴다. */
function deviceOf(d: RawDevice, self: boolean): TailscaleDevice {
  return { name: text(d.DNSName).split('.')[0] || text(d.HostName), os: text(d.OS), online: self || d.Online === true, self };
}

/** 이 PC 의 이름으로 연 HTTPS 주소 가운데 `target` 을 가리키는 것. 없으면 null */
export function servedUrl(config: ServeConfig, name: string, target: string): string | null {
  const at = Object.entries(config.Web ?? {}).find(([host, w]) => host.startsWith(`${name}:`) && w.Handlers?.['/']?.Proxy === target);
  return at === undefined ? null : urlOf(name, Number(at[0].slice(name.length + 1)));
}

export function urlOf(name: string, port: number): string {
  return `https://${name}${port === 443 ? '' : `:${port}`}`;
}

/** 로그인과 연결이 막힌 까닭과 할 일. 연결되어 있으면 null */
export function blocked(s: TailscaleState): { readonly detail: string; readonly link?: string } | null {
  if (s.timedOut) {
    return { detail: 'Tailscale이 응답하지 않습니다. Tailscale 앱을 열어 허용을 기다리는 창이 있는지 확인하세요.' };
  }
  switch (s.backend) {
    case 'Running':
      return s.name === ''
        ? { detail: '이 PC의 Tailscale 이름을 알 수 없습니다. Tailscale 관리 화면에서 MagicDNS를 켜세요.', link: `${ADMIN}/dns` }
        : null;
    case null:
      return { detail: 'Tailscale 앱이 실행 중이 아닙니다. 앱을 실행하세요.' };
    case 'NeedsLogin':
      return { detail: '로그인이 필요합니다. Tailscale 앱에서 로그인하세요.' };
    case 'Stopped':
      return { detail: 'Tailscale 연결이 꺼져 있습니다. Tailscale 앱에서 연결을 켜세요.' };
    case 'NeedsMachineAuth':
      return { detail: '이 PC를 Tailscale 관리 화면에서 승인해야 합니다.', link: `${ADMIN}/machines` };
    default:
      return { detail: 'Tailscale이 연결하는 중입니다. 계속되면 시스템 설정에서 Tailscale의 VPN과 확장 프로그램을 허용했는지 확인하세요.' };
  }
}

/** 화면의 단계. `state` 가 null 이면 설치되지 않았다. 앞 단계가 막히면 뒤는 `waiting` 이다. */
export function stepsOf(state: TailscaleState | null, served: string | null, publicUrl: string | null): readonly TailscaleStep[] {
  if (state === null) {
    return [
      { id: 'install', state: 'todo', detail: '이 PC에서 Tailscale을 찾지 못했습니다. 설치한 뒤 실행하세요.', link: DOWNLOAD },
      ...(['login', 'https', 'address', 'phone'] as const).map((id): TailscaleStep => ({ id, state: 'waiting' })),
    ];
  }
  const install: TailscaleStep = { id: 'install', state: 'ok', ...(state.version === null ? {} : { detail: `버전 ${state.version}` }) };
  const stop = blocked(state);
  if (stop !== null) {
    return [
      install,
      { id: 'login', state: 'todo', ...stop },
      ...(['https', 'address', 'phone'] as const).map((id): TailscaleStep => ({ id, state: 'waiting' })),
    ];
  }
  return [
    install,
    { id: 'login', state: 'ok', detail: state.name },
    state.https
      ? { id: 'https', state: 'ok' }
      : {
          id: 'https',
          state: 'todo',
          detail: 'Tailscale 관리 화면의 DNS에서 HTTPS Certificates를 켜세요. 켜면 이 PC의 Tailscale 이름이 공개 인증서 기록에 남습니다.',
          link: `${ADMIN}/dns`,
        },
    addressStep(state.https, served, publicUrl),
    phoneStep(state),
  ];
}

function addressStep(https: boolean, served: string | null, publicUrl: string | null): TailscaleStep {
  if (served !== null && served === publicUrl) {
    return { id: 'address', state: 'ok', detail: served };
  }
  if (!https) {
    return { id: 'address', state: 'waiting' };
  }
  return publicUrl === null
    ? { id: 'address', state: 'todo', detail: '「Tailscale로 연결」을 누르세요.' }
    : { id: 'address', state: 'todo', detail: '저장된 주소가 이 PC로 연결되어 있지 않습니다. 「다시 연결」을 누르세요.' };
}

function phoneStep({ devices }: TailscaleState): TailscaleStep {
  const phones = devices.filter((d) => ['ios', 'android'].includes(d.os.toLowerCase()));
  const online = phones.filter((p) => p.online);
  if (online.length > 0) {
    return { id: 'phone', state: 'ok', detail: `${online.map((p) => p.name).join(', ')} 온라인` };
  }
  return phones.length > 0
    ? { id: 'phone', state: 'todo', detail: `${phones.map((p) => p.name).join(', ')} 오프라인. 모바일의 Tailscale 앱에서 연결을 켜세요.` }
    : {
        id: 'phone',
        state: 'todo',
        detail: '아직 연결된 모바일이 없습니다. 모바일의 Tailscale 앱에서 이 PC와 같은 계정으로 로그인하세요.',
      };
}

export function json<T>(out: CommandOutput): T | null {
  const start = out.text.indexOf('{');
  const end = out.text.lastIndexOf('}');
  try {
    return start < 0 ? null : (JSON.parse(out.text.slice(start, end + 1)) as T);
  } catch {
    return null;
  }
}
