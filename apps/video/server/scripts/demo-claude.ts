import { basename } from 'node:path';

import type { ClaudeRunRequest } from '@forgestead/agent-core/claude/runner.ts';
import type { FakeReply, FakeTools } from '@forgestead/agent-core/testing/fake-claude.ts';

import type { PageRef, PlanData, ScriptData, ShotType } from '../src/api/stage-data.ts';
import type { Services } from '../src/boot/services.ts';

/**
 * 시연용 가짜 Claude(`bun run demo`). 토큰을 쓰지 않고, 실제 작업과 같은 맞춤 도구를 불러 그럴듯한 기록을 남긴다.
 * 화면을 둘러보거나 화면 캡처를 만들 때 쓴다. 실제 Claude 확인은 `bun run video:smoke`.
 */
/** 단계마다 쉬는 시간(ms). 화면에서 「도는 중」을 보려면 `VIDEO_AGENT_DEMO_STEP_MS=4000` 처럼 늘린다. */
const STEP_MS = Number(process.env.VIDEO_AGENT_DEMO_STEP_MS ?? 900);
const SHOTS: readonly ShotType[] = ['GRAPHIC', 'SCREEN', 'MATERIAL', 'SHOOT', 'STOCK', 'SCREEN'];

export function demoResponder(services: () => Services) {
  return async (req: ClaudeRunRequest, tools: FakeTools): Promise<FakeReply> => {
    const s = services();
    const projectId = Number(basename(req.cwd));
    const allowed = new Set(req.allowedTools);
    const revise = req.prompt.includes('피드백');
    const step = async (message: string) => {
      req.onActivity?.('TEXT', message, null);
      await Bun.sleep(STEP_MS);
    };
    const materials = s.assets.list(projectId, 'MATERIAL');
    const ref = (i: number, page: number | null): PageRef[] => {
      const m = materials[i % Math.max(materials.length, 1)];
      return m === undefined ? [] : [{ assetId: m.id, page: m.pages === null ? null : Math.min(page ?? 1, m.pages) }];
    };

    if (allowed.has('mcp__video__save_material_notes')) {
      const assetId = Number(/자료 #(\d+)/.exec(req.prompt)?.[1]);
      const a = s.assets.get(assetId);
      req.onActivity?.('TOOL', `Read ${a.extractedFile ?? `materials/${a.file}`}`, null);
      await step(`${a.file} 를 읽었습니다. 영상에 쓸 곳을 고릅니다.`);
      const pages = a.pages ?? 1;
      await tools.call('mcp__video__save_material_notes', {
        assetId,
        summary: `${a.file} 은(는) 제품의 핵심 기능과 도입 효과를 정리한 자료입니다. 설치 과정과 속도 비교 표가 들어 있어 시연 장면에 바로 쓸 수 있습니다.`,
        keyPoints: ['설치 한 번으로 시작', '기존 대비 3배 빠른 실행', '팀 단위 요금제', '화면 녹화로 보여 주기 좋음'],
        usefulSpots: [
          { page: 1, note: '표지: 제품 이름과 한 줄 소개' },
          ...(pages >= 2 ? [{ page: 2, note: '속도 비교 표(도입 근거)' }] : []),
          ...(pages >= 3 ? [{ page: 3, note: '설치 단계 그림' }] : []),
        ],
      });
      return { sessionId: `demo-material-${assetId}`, text: '자료 분석을 기록했습니다.' };
    }

    if (allowed.has('mcp__video__save_plan')) {
      await step('설명과 자료 분석을 읽고 구성을 잡습니다.');
      if (!revise && s.stages.questions(projectId).length === 0) {
        await tools.call('mcp__video__ask_question', { question: '영상 길이는 3분이 맞나요?', why: '설명에는 3분, 자료의 발표 시간은 5분이라 구성 길이가 달라집니다.' });
        await tools.call('mcp__video__ask_question', { question: '채널 이름을 도입 인사에 넣을까요?', why: '도입 5초의 첫 문장이 달라집니다.' });
      }
      const plan: PlanData = {
        title: revise ? '3분 만에 끝내는 설치와 첫 실행' : '설치부터 첫 실행까지, 3분 소개',
        audience: '처음 써 보는 주니어 개발자',
        goal: '설치하고 첫 결과를 보기까지 막힘이 없다는 것을 보여 준다',
        durationSec: 180,
        tone: '친근하지만 존댓말, 짧은 문장',
        keyMessages: ['설치는 명령 한 줄', '기존 도구보다 3배 빠르다', revise ? '팀 요금제는 마지막에 짧게' : '팀이 함께 쓰기 쉽다'],
        sections: [
          { id: 'intro', name: '도입', seconds: revise ? 10 : 15, summary: '오늘 보여 줄 것과 결과 화면을 먼저 보여 준다.', materials: ref(0, 1) },
          { id: 'problem', name: '문제', seconds: 30, summary: '느린 빌드로 기다리는 시간을 숫자로 보여 준다.', materials: ref(0, 2) },
          { id: 'install', name: '설치', seconds: 45, summary: '명령 한 줄 설치와 첫 실행을 화면 녹화로.', materials: ref(1, 3) },
          { id: 'demo', name: '시연', seconds: revise ? 70 : 60, summary: '실제 프로젝트에서 속도 차이를 나란히 비교한다.', materials: [...ref(0, 2), ...ref(1, 1)] },
          { id: 'outro', name: '마무리', seconds: revise ? 25 : 20, summary: '핵심 세 가지를 다시 말하고 구독을 권한다.', materials: [] },
        ],
      };
      await tools.call('mcp__video__save_plan', plan as unknown as Record<string, unknown>);
      return { sessionId: `demo-stage-${projectId}`, text: '기획을 기록했습니다.' };
    }

    if (allowed.has('mcp__video__save_script')) {
      await step('승인된 기획의 구성마다 내레이션을 씁니다.');
      const plan = s.stages.approved(projectId, 'PLAN')?.data as PlanData | undefined;
      const sections = (plan?.sections ?? []).map((p, i) => ({
        id: p.id,
        name: p.name,
        seconds: p.seconds,
        narration:
          i === 0
            ? '안녕하세요. 오늘은 새로 나온 빌드 도구를 설치하고 첫 결과를 보기까지 딱 3분 안에 끝내 보겠습니다. 먼저 완성된 결과 화면부터 보여 드릴게요. 이렇게 빨라집니다. 끝까지 보시면 팀에서 쓰는 방법도 알려 드립니다.'
            : i === 2 && !revise
            ? '이제 설치해 보겠습니다. 터미널을 열고 명령 한 줄을 붙여 넣으면 필요한 것을 모두 내려받고 설정까지 마칩니다. 설치가 끝나면 버전을 확인하고, 예제 프로젝트를 만들어 바로 실행해 봅니다. 처음 실행할 때 나오는 안내 문구도 함께 읽어 보겠습니다. 어떤 설정을 바꿀 수 있는지, 어디에 파일이 생기는지, 그리고 문제가 생겼을 때 어디를 보면 되는지까지 차근차근 짚어 보겠습니다. 여기까지 따라오셨다면 이미 준비는 끝났습니다. 이제 실제 프로젝트에서 얼마나 빨라지는지 보겠습니다.'
            : `${p.summary} 이 부분은 화면과 함께 천천히 설명합니다.`,
        onScreenText: i === 0 ? '설치부터 첫 실행까지 3분' : i === 1 ? '빌드 대기 12분 -> 4분' : '',
      }));
      await tools.call('mcp__video__save_script', { sections });
      return { text: '대본을 기록했습니다.' };
    }

    if (allowed.has('mcp__video__save_scenes')) {
      await step('대본을 장면으로 나눕니다.');
      const script = s.stages.approved(projectId, 'SCRIPT')?.data as ScriptData | undefined;
      let no = 0;
      const scenes = (script?.sections ?? []).flatMap((sec, i) =>
        [0, 1].map((half) => {
          no++;
          return {
            no,
            seconds: Math.round((sec.seconds / 2) * 10) / 10,
            visual: half === 0 ? `${sec.name}: 제목 자막과 함께 핵심 화면` : `${sec.name}: 자료 화면을 확대해 설명`,
            narration: sec.narration.slice(0, 40),
            sources: half === 1 ? ref(i, i + 1) : [],
            shot: SHOTS[(no - 1) % SHOTS.length]!,
            note: half === 0 && i === 0 ? '로고 애니메이션 2초' : '',
            sectionId: sec.id,
          };
        }),
      );
      await tools.call('mcp__video__save_scenes', { scenes });
      return { text: '장면을 기록했습니다.' };
    }
    return { text: '할 일이 없습니다.' };
  };
}
