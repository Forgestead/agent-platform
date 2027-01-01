import { type AgentSpec, TEAM_LIMITS, type TeamBook, type TeamSpec, type TeamStyle } from '@forgestead/agent-core/api/teams.ts';

import { agentOf, canLead, editTeam, leave, makeLead, styleSay, TRAITS } from '../lib/agents.ts';
import type { Change } from '../lib/use-agents.ts';
import { Choice, CLOSE_ICON, Face, Pick, Row } from '../ui/agent-bits.tsx';
import { Icon } from '../ui/bits.tsx';
import { Draft } from '../ui/draft.tsx';

interface Props {
  readonly t: TeamSpec;
  readonly lead: AgentSpec;
  readonly book: TeamBook;
  readonly change: Change;
  readonly onAgent: () => void;
  readonly onClose: () => void;
}

/** 팀을 이끄는 방식. 에이전트가 아니라 팀에 저장해 같은 에이전트도 팀마다 다르게 이끈다. */
export function LeaderPanel({ t, lead, book, change, onAgent, onClose }: Props) {
  const others = t.members.filter((m) => canLead(book, m)).map((m) => agentOf(book, m)!);
  return (
    <aside className="drawer" aria-label="리더 설정">
      <header>
        <Face a={lead} size="lg" />
        <div className="b">
          <span className="m">{t.name}의 리더</span>
          <b className="ttl">{lead.name}</b>
        </div>
        <button type="button" className="plain" aria-label="닫기" onClick={onClose}>
          <Icon d={CLOSE_ICON} size={16} />
        </button>
      </header>
      <p className="say">{styleSay(t.style)}</p>
      {TRAITS.map((trait) => (
        <Choice<string>
          key={trait.key}
          label={trait.label}
          value={t.style[trait.key]}
          options={trait.options}
          onPick={(id) => change((b) => editTeam(b, t.id, { style: { ...t.style, [trait.key]: id } as TeamStyle }))}
        />
      ))}
      <Row label="더 하고 싶은 말">
        <Draft
          label="더 하고 싶은 말"
          value={t.note}
          max={TEAM_LIMITS.note}
          rows={5}
          placeholder="말투, 일하는 순서, 꼭 지킬 점을 자유롭게 입력하세요"
          onSave={(note) => change((b) => editTeam(b, t.id, { note }))}
        />
      </Row>
      {others.length === 0 ? null : (
        <Row label="리더 변경">
          <div className="picks">
            {others.map((a) => (
              <Pick key={a.id} on={false} onClick={() => change((b) => makeLead(b, t.id, a.id), `「${t.name}」의 리더를 변경했습니다.`)}>
                {a.name}
              </Pick>
            ))}
          </div>
        </Row>
      )}
      <footer>
        <button type="button" className="btn sm" onClick={onAgent}>
          모델과 스킬 설정
        </button>
        <button
          type="button"
          className="btn sm"
          onClick={() => {
            onClose();
            change((b) => leave(b, t.id, lead.id), `「${t.name}」에서 제외했습니다.`);
          }}
        >
          팀에서 제외
        </button>
      </footer>
    </aside>
  );
}
