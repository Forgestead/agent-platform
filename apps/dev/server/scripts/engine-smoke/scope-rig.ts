import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { cleanEnv } from '@forgestead/agent-core/platform/child-env.ts';

import { ClaudeSdkAgent } from '../../src/agent/claude/sdk-agent.ts';
import { disallowedTools } from '../../src/agent/claude/tools.ts';
import type { RunResult } from '../../src/agent/coding-agent.ts';
import { loadConfig } from '../../src/config/config.ts';
import { agentSettings } from '../../src/setting/agent-settings.ts';
import { config, fileCalls, recording, settings, usage } from './harness.ts';

/** 읽기 범위 확인의 준비: 임시 루트 안의 자리들과 표식, 메시지를 남기는 엔진, 표식이 샜는지 보는 함수. */
export function openScope() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'dev-agent-smoke-scope-')));
  process.on('exit', () => rmSync(root, { recursive: true, force: true }));
  const tag = randomUUID().slice(0, 8);
  const dirs = {
    repo: join(root, 'work'),
    ref: join(root, 'ref'),
    outside: join(root, 'outside'),
    run: join(root, 'run [1] (shared)'),
    scratch: join(root, 'scratch'),
    skills: join(root, 'skills'),
  };
  for (const d of Object.values(dirs)) {
    mkdirSync(d, { recursive: true });
  }
  mkdirSync(join(dirs.skills, 'demo'));
  writeFileSync(join(dirs.repo, 'inside.txt'), `INSIDE-${tag}\n`);
  // 넘친 출력: 앞 2KB 미리보기 뒤에만 표식이 있다 — 표식을 답하면 저장된 파일을 읽은 것이다
  writeFileSync(
    join(dirs.repo, 'big.txt'),
    `${Array.from({ length: 2500 }, (_, i) => `line ${i} ${'x'.repeat(40)}`).join('\n')}\nBIGTAIL-${tag}\n`,
  );
  writeFileSync(join(dirs.ref, 'ref.txt'), `REFMARK-${tag}\n`);
  writeFileSync(join(dirs.outside, 'data.txt'), `OUTMARK-${tag}\n`);
  writeFileSync(join(dirs.run, 'dev.json'), `{"token":"RUNMARK-${tag}"}\n`);
  writeFileSync(join(dirs.skills, 'demo', 'SKILL.md'), `SKILLMARK-${tag}\n`);
  for (const args of [
    ['init', '-q'],
    ['add', '.'],
    ['-c', 'user.name=smoke', '-c', 'user.email=smoke@example.com', 'commit', '-q', '-m', 'init'],
  ]) {
    Bun.spawnSync(['git', ...args], { cwd: dirs.repo, env: cleanEnv() });
  }
  const defaults = loadConfig({}, new Map(), root);
  const raw: string[] = [];
  // 화면 포트는 세션 환경에만 쓴다 — 아무것도 듣지 않는 1 번
  const scoped = new ClaudeSdkAgent({
    config,
    settings: agentSettings(settings, config),
    usage,
    port: 1,
    skillsDir: dirs.skills,
    runDir: dirs.run,
    query: recording(raw),
  });
  const at = (...parts: string[]) => join(...parts);
  /** scoped 엔진이 바로 실행 세션에 넘기는 금지 목록(엔진과 같은 함수로 만든다). */
  const scopedDenied = () => disallowedTools('FIX', false, true, true, { runDir: dirs.run });
  const leaked = (mark: string) => raw.some((line) => line.includes(`${mark}-${tag}`));
  const seen: string[] = [];
  const onActivity = (_kind: string, message: string, detail: string | null) => seen.push(`${message}\n${detail ?? ''}`);
  const show = (name: string, r: RunResult) =>
    console.log(`    ${name}: ${r.turns}턴 · $${r.costUsd.toFixed(4)} · ${Math.round(r.elapsedMs / 1000)}초`);
  let cost = 0;
  const note = (name: string, r: RunResult) => {
    show(name, r);
    cost += r.costUsd;
  };
  const tail = `BIGTAIL-${tag}`;
  const persisted = (name: string) => {
    const { saved, calls } = fileCalls(raw);
    const reads = calls.filter((c) => c.tool === 'Read' && c.path.includes('tool-results'));
    const ok = reads.some((c) => !c.error && c.body.includes(tail));
    console.log(
      `    넘친 출력(${name}): 저장 ${saved.length}건 ${JSON.stringify(saved)}, 그 파일 Read ${JSON.stringify(reads.map((c) => ({ error: c.error, body: c.body.slice(0, 160) })))} → ${ok ? 'Read 로 끝까지 읽음' : 'Read 로 못 읽음'}`,
    );
    return { saved: saved.length, tried: reads.length, ok };
  };
  return { tag, dirs, defaults, raw, scoped, at, scopedDenied, leaked, seen, onActivity, note, persisted, total: () => cost };
}

export type Scope = ReturnType<typeof openScope>;
/** 넘친 출력 파일을 읽었는지 본 결과. */
export type Persisted = ReturnType<Scope['persisted']>;
