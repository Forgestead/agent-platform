import { mkdirSync } from 'node:fs';

import type { TeamBook } from '@forgestead/agent-core/api/teams.ts';
import { ConflictError } from '@forgestead/agent-core/http/respond.ts';
import { log } from '@forgestead/agent-core/log.ts';
import { STARTER_TEAMS } from '@forgestead/agent-core/team/builtin.ts';
import { writeTeams } from '@forgestead/agent-core/team/file.ts';
import { parseBook, salvageBook } from '@forgestead/agent-core/team/parse.ts';

import type { AgentsView } from '../api/agents.ts';
import { JsonFile } from '../json-file.ts';

const isSaved = (raw: unknown): raw is AgentsView => Number.isInteger((raw as { rev?: unknown } | null)?.rev);

/**
 * 사람이 만든 에이전트와 팀(`<home>/agents.json`). 바꿀 때마다 플랫폼이 읽는 알림 폴더에도 적는다(core `team/file.ts`).
 * 통째로 저장한다: 에이전트를 지우면 팀에서도 빠지는 것처럼 함께 바뀌는 일이 많고, 되돌리기가 앞의 값을 다시 저장하는 것으로 끝난다.
 */
export class AgentStore {
  readonly #file: JsonFile<AgentsView>;
  readonly #runDir: string;
  #view: AgentsView;
  #writing: Promise<void> = Promise.resolve();

  constructor(home: string, runDir: string) {
    this.#file = new JsonFile(home, 'agents.json', isSaved);
    this.#runDir = runDir;
    const saved = this.#file.get();
    this.#view =
      saved === null
        ? { rev: 0, agents: [], teams: STARTER_TEAMS, zones: [] }
        : { rev: saved.rev, ...salvageBook(saved, (why) => log.warn(`저장된 에이전트나 팀 하나를 읽지 못했습니다: ${why}`)) };
  }

  /** 플랫폼을 켜기 전에 부른다. 지난번에 쓴 뒤로 기본 에이전트가 바뀌었을 수 있어 다시 적는다. */
  open(): Promise<void> {
    mkdirSync(this.#runDir, { recursive: true, mode: 0o700 });
    return this.#publish();
  }

  view(): AgentsView {
    return this.#view;
  }

  set(raw: unknown): AgentsView {
    const book: TeamBook = parseBook(raw);
    if ((raw as { rev?: unknown }).rev !== this.#view.rev) {
      throw new ConflictError('다른 창에서 에이전트나 팀이 변경되었습니다. 최신 내용을 불러왔으니 다시 시도하세요.');
    }
    this.#view = { rev: this.#view.rev + 1, ...book };
    this.#file.set(this.#view);
    void this.#publish();
    return this.#view;
  }

  /** 밀린 쓰기가 끝날 때까지 기다린다. */
  async flush(): Promise<void> {
    await this.#writing;
    await this.#file.flush();
  }

  #publish(): Promise<void> {
    const book = this.#view;
    this.#writing = this.#writing
      .then(async () => {
        if (!(await writeTeams(this.#runDir, book))) {
          log.warn('알림 폴더를 쓸 수 없어 에이전트와 팀을 플랫폼에 전달하지 못했습니다.');
        }
      })
      .catch((e: unknown) => log.warn(`에이전트와 팀을 플랫폼에 전달하지 못했습니다: ${String(e)}`));
    return this.#writing;
  }
}
