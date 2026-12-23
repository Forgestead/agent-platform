import type { ExperimentView } from '@api/views.ts';

import { Terminal } from '../../ui/icons.tsx';
import { reproRows } from './repro.ts';

/** 재현 정보 카드: 결과를 다시 내는 명령, 언어와 패키지 판(Claude 기록), 시드, 프로젝트 커밋과 OS(서버 기록). */
export function ReproCard({ e }: { readonly e: ExperimentView }) {
  const rep = e.reproduction;
  return (
    <section className="card" aria-labelledby="ed-rep-h">
      <h2 className="card-h" id="ed-rep-h">
        <span className="ic">
          <Terminal size={14} />
        </span>
        재현 정보
      </h2>
      <div className="plan">
        <div className="plan-sec">
          <span className="plan-l">다시 내는 명령</span>
          {rep === null || rep.commands.length === 0 ? (
            <div className="hint">{rep === null ? '결과를 기록하면 Claude 가 적습니다.' : '기록 없음'}</div>
          ) : (
            <pre className="term plan-cmds">{rep.commands.join('\n')}</pre>
          )}
        </div>
        <div className="plan-sec">
          <span className="plan-l">환경</span>
          {rep === null || rep.environment.length === 0 ? (
            <div className="hint">기록 없음</div>
          ) : (
            <ul>
              {rep.environment.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ul>
          )}
        </div>
        <dl className="repro-kv">
          {reproRows(e).map((r) => (
            <div key={r.label}>
              <dt>{r.label}</dt>
              <dd
                className={r.value === null ? 'muted' : r.mono ? 'mono' : ''}
                title={r.label === '프로젝트 커밋' ? (e.runInfo?.gitCommit ?? undefined) : undefined}
              >
                {r.value ?? r.empty}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}
