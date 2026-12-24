import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import { asc, eq } from 'drizzle-orm';

import type { ServerView } from '../api/harness.ts';
import type { ResearchDb } from '../db/open.ts';
import { experimentServer, type ExperimentServerRow } from '../db/schema.ts';
import { NotFoundError } from '../errors.ts';
import { remotePath, SSH_HOST } from '../harness/executor.ts';
import { noisyReasons, type Probe, runScript } from './probe.ts';

type ScriptRunner = typeof runScript;

/** 실험을 돌릴 서버의 등록과 연결 확인. 비밀번호는 받지도 저장하지도 않는다(이 PC 에 설정된 SSH 키를 쓴다). */
export class ServerService {
  readonly #db: ResearchDb;
  readonly #probe: Probe;
  readonly #script: ScriptRunner;

  constructor(db: ResearchDb, probe: Probe, script: ScriptRunner = runScript) {
    this.#db = db;
    this.#probe = probe;
    this.#script = script;
  }

  list(): ServerView[] {
    return this.#db.select().from(experimentServer).orderBy(asc(experimentServer.name)).all().map(view);
  }

  add(name: string, host: string): ServerView {
    const [cleanName, cleanHost] = [name.trim(), host.trim()];
    if (cleanName === '' || cleanName.length > 40) {
      throw new InputError('서버 이름을 40자 안으로 입력하세요.');
    }
    if (!SSH_HOST.test(cleanHost)) {
      throw new InputError('접속 주소는 이 PC의 SSH 설정에 있는 이름이나 사용자@호스트로 입력하세요.');
    }
    if (this.list().some((s) => s.name === cleanName || s.host === cleanHost)) {
      throw new InputError('이미 등록한 이름이나 주소입니다.');
    }
    return view(this.#db.insert(experimentServer).values({ name: cleanName, host: cleanHost }).returning().get());
  }

  remove(id: number): void {
    this.#get(id);
    this.#db.delete(experimentServer).where(eq(experimentServer.id, id)).run();
  }

  /** 접속, 도구, 저장소를 차례로 본다. `dir` 은 그 서버의 연구 저장소 경로(없으면 저장소는 보지 않는다). */
  async check(id: number, dir: string | null): Promise<ServerView> {
    const { host } = this.#get(id);
    const machine = await this.#probe(host);
    const problems: string[] = [];
    if (machine === null) {
      problems.push('연결하지 못했습니다. 서버가 켜져 있는지, 이 PC에서 비밀번호 없이 SSH로 접속되는지 확인하세요.');
    } else {
      const missing = ['git', 'tar'].filter((t) => !machine.tools.includes(t));
      if (missing.length > 0) {
        problems.push(`서버에 필요한 도구가 없습니다: ${missing.join(', ')}`);
      } else if (dir !== null) {
        const out = await this.#script(host, `cd ${remotePath(dir)} && git rev-parse --git-dir`, 20_000);
        if (out?.code !== 0) {
          problems.push(`서버의 ${dir}에 연구 저장소가 없습니다. 그 자리에 저장소를 clone해 두세요.`);
        }
      }
    }
    const checked = { at: Date.now(), problems, notes: machine === null ? [] : noisyReasons(machine), machine };
    return view(this.#db.update(experimentServer).set({ checked }).where(eq(experimentServer.id, id)).returning().get() ?? this.#get(id));
  }

  #get(id: number): ExperimentServerRow {
    const row = this.#db.select().from(experimentServer).where(eq(experimentServer.id, id)).get();
    if (row === undefined) {
      throw new NotFoundError('등록한 서버가 아닙니다.');
    }
    return row;
  }
}

function view(r: ExperimentServerRow): ServerView {
  return { id: r.id, name: r.name, host: r.host, checked: r.checked };
}
