import type { PlatformId } from '@forgestead/agent-core/api/peers.ts';
import { log } from '@forgestead/agent-core/log.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { compatibility, STATUS_PATH } from '@forgestead/contract/manifest.ts';
import { parseStatus } from '@forgestead/contract/parse.ts';
import type { Status } from '@forgestead/contract/status.ts';

import type { OverviewView, PlatformOverview } from './api/overview.ts';
import type { PlatformView } from './api/platforms.ts';
import type { Notices } from './notices.ts';
import { type Manifests, type ReadJson, readJson, valid } from './platforms/manifests.ts';

/** 켜진 플랫폼의 소개서와 상태를 모은다. 하나가 답하지 않아도 나머지는 보인다. */
export class Overview {
  readonly #list: () => readonly PlatformView[];
  readonly #manifests: Manifests;
  readonly #notices: Notices;
  readonly #read: ReadJson;

  constructor(list: () => readonly PlatformView[], manifests: Manifests, notices: Notices, read: ReadJson = readJson) {
    this.#list = list;
    this.#manifests = manifests;
    this.#notices = notices;
    this.#read = read;
  }

  async view(): Promise<OverviewView> {
    return { platforms: await Promise.all(this.#list().map((p) => this.#one(p))) };
  }

  async #one(p: PlatformView): Promise<PlatformOverview> {
    // 꺼진 뒤에도 켜져 있을 때 받은 아이콘과 색을 보인다
    const last = this.#notices.seen(p.id);
    const notices = this.#notices.of(p.id);
    const none = {
      ...p,
      icon: last?.icon ?? null,
      accent: last?.accent ?? null,
      home: `/${p.id}/`,
      shortcuts: [],
      search: null,
      status: null,
      notices,
    };
    if (p.state !== 'running' || p.port === null) {
      return { ...none, problem: null };
    }
    try {
      const manifest = await this.#manifests.of(p.id, p.port, p.version);
      const fit = compatibility(manifest.contract);
      const at = <T extends { readonly href: string }>(x: T): T => ({ ...x, href: appUrl(x.href, `/${p.id}`) });
      const shown = {
        ...none,
        icon: manifest.icon,
        accent: manifest.accent ?? null,
        home: appUrl(manifest.home, `/${p.id}`),
        shortcuts: (manifest.shortcuts ?? []).map(at),
        search: manifest.search ?? null,
      };
      if (fit !== 'ok') {
        return {
          ...shown,
          problem:
            fit === 'update-shell' ? 'Forgestead를 새 버전으로 업데이트해야 합니다.' : '이 플랫폼을 새 버전으로 업데이트해야 합니다.',
        };
      }
      const status = placed(valid(parseStatus(await this.#read(p.port, STATUS_PATH))), p.id);
      this.#notices.remember(p.id, manifest, status);
      return { ...shown, status, notices: this.#notices.of(p.id), problem: null };
    } catch (e) {
      log.warn(`${p.name}의 상태를 불러오지 못했습니다: ${e instanceof Error ? e.message : String(e)}`);
      return { ...none, problem: '상태를 불러오지 못했습니다. Forgestead보다 오래된 버전일 수 있습니다.' };
    }
  }
}

/** 플랫폼 안의 경로를 틀의 주소로 */
function placed(s: Status, id: PlatformId): Status {
  const at = <T extends { readonly href: string }>(x: T): T => ({ ...x, href: appUrl(x.href, `/${id}`) });
  return {
    ...s,
    turns: s.turns.map(at),
    jobs: s.jobs.map(at),
    notices: s.notices.map(at),
    ...(s.projects === undefined ? {} : { projects: s.projects.map((p) => ({ ...at(p), next: p.next === null ? null : at(p.next) })) }),
  };
}
