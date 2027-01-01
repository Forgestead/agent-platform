import { clip } from '@forgestead/contract/build.ts';
import { HARNESS_MAX, HARNESS_TEXT_MAX, type HarnessCatalog, type HarnessItem } from '@forgestead/contract/harness.ts';
import { CONTRACT_VERSION } from '@forgestead/contract/manifest.ts';

interface Source {
  readonly name: string;
  readonly description: string | null;
  readonly enabled: boolean;
}

/** 통합 화면의 에이전트 설정에서 고르는 스킬과 MCP. 이름과 설명만 내고 본문, 주소, 명령은 내지 않는다. */
export function shellHarness(skills: readonly Source[], mcp: readonly Source[]): HarnessCatalog {
  return { contract: CONTRACT_VERSION, skills: items(skills), mcp: items(mcp) };
}

function items(list: readonly Source[]): HarnessItem[] {
  return list.slice(0, HARNESS_MAX).map((s) => {
    const description = (s.description ?? '').trim();
    return { id: s.name, description: description === '' ? null : clip(description, HARNESS_TEXT_MAX), enabled: s.enabled };
  });
}
