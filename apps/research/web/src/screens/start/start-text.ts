import type { ClaimCandidate, SetupStep, SetupView } from '@api/setup.ts';

/** 「새 연구 시작하기」 화면의 계산(시험: test/start-text.test.ts). */
export const STEPS: readonly { readonly id: SetupStep; readonly label: string }[] = [
  { id: 'BRIEF', label: '주제' },
  { id: 'CLAIM', label: '핵심 주장' },
  { id: 'DOCS', label: '기준 문서' },
];

/** 단계 표시: 지난 것, 지금, 남은 것. */
export function stepState(step: SetupStep, now: SetupStep): 'done' | 'now' | 'next' {
  if (now === 'DONE') {
    return 'done';
  }
  const at = STEPS.findIndex((s) => s.id === now);
  const i = STEPS.findIndex((s) => s.id === step);
  return i < at ? 'done' : i === at ? 'now' : 'next';
}

/** 다른 화면의 안내 띠. 보일 것이 없으면 null(시작하지 않았거나 GitHub 에 올리기까지 마쳤다). */
export function bandText(v: SetupView | null): { readonly title: string; readonly body: string; readonly action: string } | null {
  if (v === null || (v.step === 'DONE' && v.publish?.pushed !== false)) {
    return null;
  }
  if (v.step === 'DONE') {
    return {
      title: 'GitHub 업로드',
      body: '기준 문서를 만들었습니다. GitHub에 올리면 연구 에이전트에게 작업을 맡길 수 있습니다.',
      action: '업로드',
    };
  }
  const title = `새 연구 시작하기 ${STEPS.findIndex((s) => s.id === v.step) + 1}/${STEPS.length}`;
  if (v.jobId !== null) {
    return {
      title,
      body: v.step === 'CLAIM' ? 'Claude가 주장 후보를 찾고 있습니다.' : 'Claude가 기준 문서 초안을 쓰고 있습니다.',
      action: '보기',
    };
  }
  if (v.error !== null) {
    return { title, body: '작업이 끝나지 않았습니다. 이유를 확인하고 다시 시도해 주세요.', action: '확인' };
  }
  const body = {
    BRIEF: '연구 주제를 적으면 Claude가 주장 후보를 찾습니다.',
    CLAIM: '주장 후보가 나왔습니다. 하나를 선택해 주세요.',
    DOCS: '기준 문서 초안이 나왔습니다. 확인한 뒤 만들어 주세요.',
  }[v.step];
  return { title, body, action: '이어서 하기' };
}

/** GitHub 저장소 이름의 기본값: 폴더 이름에서 쓸 수 있는 글자만. */
export function repoName(root: string): string {
  const base =
    root
      .split(/[\\/]/)
      .filter((p) => p !== '')
      .at(-1) ?? '';
  return base
    .replace(/\s+/g, '-')
    .replace(/[^A-Za-z0-9._-]/g, '')
    .replace(/^[-.]+|[-.]+$/g, '');
}

/** 증거를 상태마다 센 것(카드 머리). */
export function evidenceCounts(c: ClaimCandidate): { readonly measured: number; readonly design: number; readonly none: number } {
  const n = (k: string) => c.evidence.filter((e) => e.kind === k).length;
  return { measured: n('MEASURED'), design: n('DESIGN'), none: n('NONE') };
}
