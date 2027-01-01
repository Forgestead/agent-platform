import type { HarnessView } from '@api/agents.ts';
import {
  AGENT_EFFORTS,
  AGENT_MODELS,
  type AgentEffort,
  type AgentModel,
  type AgentSpec,
  type Field,
  FIELDS,
  isBuiltin,
  LOOK_ICONS,
  LOOK_LIGHTS,
  TEAM_LIMITS,
  type TeamBook,
} from '@forgestead/agent-core/api/teams.ts';
import type { HarnessItem } from '@forgestead/contract/harness.ts';
import { useState } from 'react';

import { allAgents, blankAgent, copyName, copyOf, EFFORT_LABEL, inTeam, putAgent, removeAgent } from '../lib/agents.ts';
import type { Change } from '../lib/use-agents.ts';
import { Choice, Pick, Row } from '../ui/agent-bits.tsx';
import { Icon } from '../ui/bits.tsx';
import { Modal } from '../ui/modal.tsx';
import { LOOK_ICON, LOOK_LIGHT, Orb } from '../ui/orb.tsx';
import { tint } from './Cluster.tsx';

const MODELS: readonly { readonly id: AgentModel | null; readonly label: string }[] = [
  { id: null, label: '자동' },
  ...AGENT_MODELS.map((id) => ({ id, label: id })),
];
const EFFORTS: readonly { readonly id: AgentEffort | null; readonly label: string }[] = [
  { id: null, label: '자동' },
  ...AGENT_EFFORTS.map((id) => ({ id, label: EFFORT_LABEL[id] })),
];

interface Props {
  readonly book: TeamBook;
  /** 없으면 새로 만든다. */
  readonly agent: AgentSpec | null;
  readonly harness: HarnessView | null;
  readonly change: Change;
  readonly onClose: () => void;
}

/** 에이전트 하나를 만들거나 설정한다. 기본 에이전트는 보기만 하고 복제해서 수정한다. */
export function AgentDialog({ book, agent, harness, change, onClose }: Props) {
  const [start, setStart] = useState<AgentSpec>(() => agent ?? blankAgent());
  const [a, setA] = useState(start);
  const [from, setFrom] = useState<AgentSpec | null>(null);
  const locked = isBuiltin(a.id);
  const fresh = !locked && !book.agents.some((x) => x.id === a.id);
  const edit = (patch: Partial<Omit<AgentSpec, 'id'>>): void => setA({ ...a, ...patch });
  const teams = book.teams.filter((t) => inTeam(t, a.id)).map((t) => t.name);

  const clone = (): void => {
    const copy = copyOf(a);
    setStart(copy);
    setA(copy);
    setFrom(a);
  };
  const save = (): void => {
    const name = a.name.trim() || (fresh ? (from === null ? '새 에이전트' : copyName(from.name)) : start.name);
    if (fresh || a !== start) {
      change((b) => putAgent(b, { ...a, name }), fresh ? '에이전트를 추가했습니다.' : '에이전트를 저장했습니다.');
    }
    onClose();
  };
  const remove = (): void => {
    change((b) => removeAgent(b, a.id), `「${start.name}」 에이전트를 삭제했습니다.`);
    onClose();
  };
  return (
    <Modal
      label={fresh ? '에이전트 추가' : '에이전트 설정'}
      dirty={a !== start}
      onClose={onClose}
      tint={tint(a.field)}
      side={
        <>
          <Orb a={a} size={132} />
          <input
            className="ttl"
            aria-label="에이전트 이름"
            placeholder="이름을 입력하세요"
            maxLength={TEAM_LIMITS.name}
            value={a.name}
            disabled={locked}
            onChange={(e) => edit({ name: e.target.value })}
          />
          {locked ? <p className="m">기본 에이전트입니다. 복제하면 자유롭게 수정할 수 있습니다.</p> : <Look a={a} edit={edit} />}
          {teams.length === 0 ? null : <p className="m in-teams">속한 팀: {teams.join(', ')}</p>}
        </>
      }
      {...(locked || fresh ? {} : { danger: { label: '에이전트 삭제', run: remove } })}
      cancel={locked ? '닫기' : '취소'}
      ok={locked ? { label: '복제해서 수정', run: clone } : { label: fresh ? '추가' : '저장', run: save }}
    >
      {fresh ? (
        <Row label="바탕으로 쓸 에이전트">
          <div className="seeds">
            {allAgents(book).map((s) => (
              <button
                key={s.id}
                type="button"
                className={`who-pick ${from?.id === s.id ? 'on' : ''}`}
                aria-pressed={from?.id === s.id}
                title={s.summary}
                onClick={() => {
                  setFrom(s);
                  setA({ ...s, id: a.id, name: a.name });
                }}
              >
                <Orb a={s} size={36} />
                <span>{s.name}</span>
              </button>
            ))}
          </div>
        </Row>
      ) : null}
      <Row label="하는 일">
        <input
          className="in"
          aria-label="하는 일"
          placeholder="무엇을 잘하는지 한 줄로 입력하세요"
          maxLength={TEAM_LIMITS.summary}
          value={a.summary}
          disabled={locked}
          onChange={(e) => edit({ summary: e.target.value })}
        />
      </Row>
      <Choice<Field>
        label="전문 분야"
        value={a.field}
        options={FIELDS}
        disabled={locked}
        hint={FIELDS.find((f) => f.id === a.field)!.about}
        onPick={(field) => edit({ field })}
      />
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
        <textarea
          className="in"
          aria-label="지침"
          rows={4}
          placeholder="이 에이전트가 지킬 점을 입력하세요"
          maxLength={TEAM_LIMITS.guide}
          value={a.guide}
          disabled={locked}
          onChange={(e) => edit({ guide: e.target.value })}
        />
      </Row>
    </Modal>
  );
}

/** 아이콘과 무늬 고르기 */
function Look({ a, edit }: { readonly a: AgentSpec; readonly edit: (patch: Pick<AgentSpec, 'look'>) => void }) {
  return (
    <>
      <div className="glyphs" role="group" aria-label="아이콘">
        {LOOK_ICONS.map((icon) => (
          <button
            key={icon}
            type="button"
            aria-label={LOOK_ICON[icon].label}
            aria-pressed={a.look.icon === icon}
            onClick={() => edit({ look: { ...a.look, icon } })}
          >
            <Icon d={LOOK_ICON[icon].d} size={20} />
          </button>
        ))}
      </div>
      <div className="lights" role="group" aria-label="무늬">
        {LOOK_LIGHTS.map((light) => (
          <button
            key={light}
            type="button"
            aria-label={LOOK_LIGHT[light].label}
            aria-pressed={a.look.light === light}
            onClick={() => edit({ look: { ...a.look, light } })}
          >
            <Orb a={{ field: a.field, look: { ...a.look, light } }} size={30} />
          </button>
        ))}
      </div>
    </>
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

/** 스킬이나 MCP 를 고른다. 설명은 가리키면 보인다. 이미 고른 것은 목록에 없어도 보이고, 볼 수만 있으면 고른 것만 보인다. */
function Tools({ label, list, ready, value, locked, onPick }: ToolsProps) {
  const known = list ?? [];
  const rows = [
    ...known
      .filter((k) => !locked || value.includes(k.id))
      .map((k) => ({ id: k.id, about: k.description ?? undefined, state: k.enabled ? null : '비활성화됨' })),
    ...value
      .filter((id) => !known.some((k) => k.id === id))
      .map((id) => ({ id, about: undefined, state: ready === true ? '목록에 없음' : null })),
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
    <Row label={label}>
      {rows.length === 0 ? null : (
        <div className="picks">
          {rows.map((r) => (
            <Pick
              key={r.id}
              on={value.includes(r.id)}
              disabled={locked}
              title={r.about}
              onClick={() => onPick(value.includes(r.id) ? value.filter((id) => id !== r.id) : [...value, r.id])}
            >
              {r.id}
              {r.state === null ? null : <span className="m"> {r.state}</span>}
            </Pick>
          ))}
        </div>
      )}
      {empty === null ? null : <span className="m">{empty}</span>}
      {ready === false && !locked ? <span className="m">{label} 목록을 제공하는 플랫폼을 실행하면 선택할 수 있습니다.</span> : null}
    </Row>
  );
}
