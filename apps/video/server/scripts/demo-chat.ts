import { basename } from 'node:path';

import type { ClaudeRunRequest } from '@forgestead/agent-core/claude/runner.ts';
import type { FakeReply, FakeTools } from '@forgestead/agent-core/testing/fake-claude.ts';

import type { ScenesData } from '../src/api/stage-data.ts';
import type { Services } from '../src/boot/services.ts';
import { chatToolName } from '../src/tools/chat-tools.ts';

/** 시연의 채팅: 「N번째 장면」이면 그 장면만, 강의 영상 화면의 「N편 M번째 장면」이면 그 편의 장면 제목만 고친다. 아니면 상태를 답한다. */
export async function demoChat(s: Services, req: ClaudeRunRequest, tools: FakeTools): Promise<FakeReply | null> {
  if (!req.allowedTools.includes(chatToolName('edit_scenes'))) {
    return null;
  }
  const projectId = Number(basename(req.cwd));
  const sessionId = req.resumeSessionId ?? `demo-chat-${projectId}-${Date.now()}`;
  const pause = () => Bun.sleep(Number(process.env.VIDEO_AGENT_DEMO_STEP_MS ?? 900));
  const no = Number(/(\d+)번째? 장면/.exec(req.prompt)?.[1]);
  const number = Number(/(\d+)편/.exec(req.prompt)?.[1]);
  const visual = s.episodes.list(projectId).find((e) => e.number === number)?.visual ?? null;
  await pause();
  if (visual !== null && no >= 1 && no <= visual.scenes.length) {
    await tools.call(chatToolName('read_episode'), { number });
    await pause();
    const scene = visual.scenes[no - 1]!;
    const r = await tools.call(chatToolName('edit_episode'), {
      number,
      replace: [{ ...scene, heading: `${scene.heading ?? '장면'} (고침)` }],
    });
    return { sessionId, text: r.isError === true ? `고치지 못했습니다: ${r.text}` : `${number}편 ${no}번째 장면의 제목만 바꿨습니다.` };
  }
  const scenes = s.stages.current(projectId, 'SCENES')?.data as ScenesData | undefined;
  if (scenes !== undefined && no >= 1 && no <= scenes.scenes.length) {
    await tools.call(chatToolName('read_stage'), { stage: 'SCENES' });
    await pause();
    const edit = [{ no, visual: '칠판에 구조를 한 줄씩 그리며 설명' }];
    const r = await tools.call(chatToolName('edit_scenes'), { edit });
    const job = Number(/작업 #(\d+)/.exec(r.text)?.[1]);
    if (r.isError === true && job > 0) {
      await tools.call(chatToolName('continue_after_job'), { jobId: job });
      return { sessionId, text: '지금은 그 단계를 만드는 작업이 돌고 있습니다. 끝나면 이어서 고치겠습니다.' };
    }
    return {
      sessionId,
      text:
        r.isError === true
          ? `고치지 못했습니다: ${r.text}`
          : `${no}번째 장면의 화면만 바꿨습니다.\n\n- 바꾼 것: 칠판에 구조를 한 줄씩 그리는 화면\n- 다른 장면은 그대로입니다.\n\n장면 화면에서 확인하고 승인해 주세요.`,
    };
  }
  const running = s.jobs.list({ statuses: ['RUNNING', 'QUEUED'] }).filter((j) => j.kind !== 'CHAT');
  return {
    sessionId,
    text:
      running.length === 0 ? '지금 도는 작업은 없습니다.' : `지금 도는 작업은 ${running.map((j) => `「${j.title}」`).join(', ')}입니다.`,
  };
}
