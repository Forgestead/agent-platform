import type { HarnessView } from '@api/agents.ts';
import {
  AGENT_EFFORTS,
  AGENT_MODELS,
  type AgentEffort,
  type AgentModel,
  type AgentSpec,
  FIELDS,
  isBuiltin,
  TEAM_LIMITS,
  type TeamBook,
} from '@forgestead/agent-core/api/teams.ts';
import type { HarnessItem } from '@forgestead/contract/harness.ts';

import { editAgent, EFFORT_LABEL, inTeam, join, leave, removeAgent } from '../lib/agents.ts';
import type { Change } from '../lib/use-agents.ts';
import { Choice, CLOSE_ICON, Face, Pick, Row } from '../ui/agent-bits.tsx';
import { Icon } from '../ui/bits.tsx';
import { Draft } from '../ui/draft.tsx';

const MODELS: readonly { readonly id: AgentModel | null; readonly label: string }[] = [
  { id: null, label: '자동' },
  ...AGENT_MODELS.map((id) => ({ id, label: id })),
];
const EFFORTS: readonly { readonly id: AgentEffort | null; readonly label: string }[] = [
  { id: null, label: '자동' },
  ...AGENT_EFFORTS.map((id) => ({ id, label: EFFORT_LABEL[id] })),
];

interface Props {
  readonly a: AgentSpec;
  readonly book: TeamBook;
  readonly harness: HarnessView | null;
  readonly change: Change;
  readonly onClone: () => void;
  readonly onClose: () => void;
}

/** 에이전트 하나의 설정. 기본 에이전트는 보기만 하고 복제해서 수정한다. */
export function AgentPanel({ a, book, harness, change, onClone, onClose }: Props) {
  const locked = isBuiltin(a.id);
  const edit = (patch: Partial<Omit<AgentSpec, 'id'>>): void => change((b) => editAgent(b, a.id, patch));
  return (
    <aside className="drawer" aria-label="에이전트 설정">
      <header>
        <Face a={a} size="lg" />
        <Draft
          className="ttl"
          label="에이전트 이름"
          value={a.name}
          max={TEAM_LIMITS.name}
          required
          disabled={locked}
          onSave={(name) => edit({ name })}
        />
        <button type="button" className="plain" aria-label="닫기" onClick={onClose}>
          <Icon d={CLOSE_ICON} size={16} />
        </button>
      </header>
      {locked ? (
        <div className="locked">
          <span>기본 에이전트입니다. 복제하면 자유롭게 수정할 수 있습니다.</span>
          <button type="button" className="btn sm primary" onClick={onClone}>
            복제
          </button>
        </div>
      ) : null}
      <Row label="하는 일">
        <Draft
          label="하는 일"
          value={a.summary}
          max={TEAM_LIMITS.summary}
          disabled={locked}
          placeholder="무엇을 잘하는지 한 줄로 입력하세요"
          onSave={(summary) => edit({ summary })}
        />
      </Row>
      <Row label="전문 분야" hint={FIELDS.find((f) => f.id === a.field)!.about}>
        <div className="picks">
          {FIELDS.map((f) => (
            <Pick key={f.id} on={f.id === a.field} disabled={locked} onClick={() => edit({ field: f.id })}>
              {f.label}
            </Pick>
          ))}
        </div>
      </Row>
      <Choice label="모델" value={a.model} options={MODELS} disabled={locked} onPick={(model) => edit({ model })} />
      <Choice label="추론 수준" value={a.effort} options={EFFORTS} disabled={locked} onPick={(effort) => edit({ effort })} />
      <Tools
        label="스킬"
        list={harness?.skills}
        ready={harness?.ready}
        value={a.skills}
        locked={locked}
        onPick={(skills) => edit({ skills })}
      />
      <Tools label="MCP" list={harness?.mcp} ready={harness?.ready} value={a.mcp} locked={locked} onPick={(mcp) => edit({ mcp })} />
      <Row label="지침">
        <Draft
          label="지침"
          value={a.guide}
          max={TEAM_LIMITS.guide}
          rows={5}
          disabled={locked}
          placeholder="이 에이전트가 지킬 점을 입력하세요"
          onSave={(guide) => edit({ guide })}
        />
      </Row>
      <Row label="속한 팀">
        {book.teams.length === 0 ? <span className="m">아직 팀이 없습니다.</span> : null}
        <div className="picks">
          {book.teams.map((t) => {
            const on = inTeam(t, a.id);
            return (
              <Pick
                key={t.id}
                on={on}
                onClick={() =>
                  on
                    ? change((b) => leave(b, t.id, a.id), `「${t.name}」에서 제외했습니다.`)
                    : change((b) => join(b, t.id, a.id), `「${t.name}」에 추가했습니다.`)
                }
              >
                {t.name}
              </Pick>
            );
          })}
        </div>
      </Row>
      {locked ? null : (
        <footer>
          <button type="button" className="btn sm" onClick={onClone}>
            복제
          </button>
          <button
            type="button"
            className="btn sm danger"
            onClick={() => {
              onClose();
              change((b) => removeAgent(b, a.id), `「${a.name}」 에이전트를 삭제했습니다.`);
            }}
          >
            에이전트 삭제
          </button>
        </footer>
      )}
    </aside>
  );
}

interface ToolsProps {
  readonly label: string;
  /** 아직 읽는 중이면 undefined */
  readonly list: readonly HarnessItem[] | undefined;
  readonly ready: boolean | undefined;
  readonly value: readonly string[];
  readonly locked: boolean;
  readonly onPick: (ids: readonly string[]) => void;
}

/** 스킬이나 MCP 를 설명과 함께 보여 주고 고르게 한다. 이미 고른 것은 목록에 없어도 보인다. 볼 수만 있으면 고른 것만 보인다. */
function Tools({ label, list, ready, value, locked, onPick }: ToolsProps) {
  const known = list ?? [];
  const lost = value.filter((id) => !known.some((k) => k.id === id));
  const rows: readonly { readonly id: string; readonly about: string | null }[] = [
    ...known
      .filter((k) => !locked || value.includes(k.id))
      .map((k) => ({ id: k.id, about: k.enabled ? k.description : ['비활성화됨', k.description].filter((x) => x !== null).join('. ') })),
    ...lost.map((id) => ({ id, about: ready === true ? '목록에 없는 항목입니다. 사용되지 않습니다.' : null })),
  ];
  const empty =
    rows.length > 0 || ready === undefined
      ? null
      : locked
        ? '사용하지 않습니다.'
        : ready
          ? `등록된 ${label === 'MCP' ? 'MCP가' : '스킬이'} 없습니다.`
          : null;
  return (
    <Row label={value.length === 0 ? label : `${label} ${value.length}`}>
      {rows.length === 0 ? null : (
        <ul className="tools">
          {rows.map((r) => (
            <li key={r.id}>
              <label>
                <input
                  type="checkbox"
                  checked={value.includes(r.id)}
                  disabled={locked}
                  onChange={(e) => onPick(e.target.checked ? [...value, r.id] : value.filter((id) => id !== r.id))}
                />
                <span>
                  {r.id}
                  {r.about === null ? null : <small>{r.about}</small>}
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
      {empty === null ? null : <span className="m">{empty}</span>}
      {ready === false && !locked ? <span className="m">{label} 목록을 제공하는 플랫폼을 실행하면 선택할 수 있습니다.</span> : null}
    </Row>
  );
}
