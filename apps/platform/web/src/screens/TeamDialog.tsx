import { TEAM_LIMITS, type TeamBook, type TeamSpec, type TeamSpot, type TeamStyle } from '@forgestead/agent-core/api/teams.ts';
import { useState } from 'react';

import {
  agentOf,
  allAgents,
  blankTeam,
  canLead,
  copyTeam,
  inTeam,
  join,
  leave,
  makeLead,
  removeTeam,
  saveTeam,
  styleSay,
  TRAITS,
} from '../lib/agents.ts';
import type { Change } from '../lib/use-agents.ts';
import { Choice, Pick, Row } from '../ui/agent-bits.tsx';
import { Modal } from '../ui/modal.tsx';
import { Orb } from '../ui/orb.tsx';
import { Cluster, teamField, tint } from './Cluster.tsx';

interface Props {
  readonly book: TeamBook;
  /** 없으면 새로 만든다. */
  readonly team: TeamSpec | null;
  readonly change: Change;
  readonly onClose: () => void;
  /** 구역 밖에 새로 놓을 자리 */
  readonly near: () => TeamSpot;
  /** 저장한 팀이 보이게 한다. */
  readonly onSaved: (id: string) => void;
}

/** 팀 하나를 만들거나 설정한다. 이끄는 방식은 에이전트가 아니라 팀에 저장해 같은 에이전트도 팀마다 다르게 이끈다. */
export function TeamDialog({ book, team, change, near, onClose, onSaved }: Props) {
  const [start, setStart] = useState<TeamSpec>(() => team ?? blankTeam());
  const [t, setT] = useState(start);
  const fresh = start.id !== team?.id;
  const edit = (patch: Partial<Omit<TeamSpec, 'id'>>): void => setT({ ...t, ...patch });
  /** 팀을 바꾸는 규칙을 이 창의 팀 하나에 쓴다. */
  const apply = (rule: (b: TeamBook, team: string, agent: string) => TeamBook, id: string): void =>
    setT(rule({ ...book, teams: [t] }, t.id, id).teams[0]!);
  const ids = [...(t.lead === null ? [] : [t.lead]), ...t.members].filter((id) => agentOf(book, id) !== undefined);
  const lead = t.lead === null ? undefined : agentOf(book, t.lead);
  const full = t.members.length >= TEAM_LIMITS.members;

  const save = (): void => {
    if (fresh || t !== start) {
      const name = t.name.trim() || (fresh ? '새 팀' : start.name);
      const at = near();
      change((b) => saveTeam(b, { ...t, name }, at), fresh ? '팀을 추가했습니다.' : '팀을 저장했습니다.');
    }
    onClose();
    onSaved(t.id);
  };
  /** 지금 창의 내용으로 새 팀을 시작한다. 저장해야 생긴다. */
  const clone = (): void => {
    const copy = copyTeam(t);
    setStart(copy);
    setT(copy);
  };
  const remove = (): void => {
    change((b) => removeTeam(b, t.id), `「${start.name}」 팀을 삭제했습니다.`);
    onClose();
  };
  return (
    <Modal
      wide
      label={fresh ? '팀 추가' : '팀 설정'}
      dirty={t !== start}
      onClose={onClose}
      tint={tint(teamField(book, t))}
      side={
        <>
          <input
            className="ttl"
            aria-label="팀 이름"
            placeholder="팀 이름을 입력하세요"
            maxLength={TEAM_LIMITS.name}
            value={t.name}
            onChange={(e) => edit({ name: e.target.value })}
          />
          {ids.length === 0 ? <p className="m none">팀원을 선택하면 이곳에 나타납니다.</p> : <Cluster book={book} t={t} />}
          {lead === undefined ? null : (
            <div className="say">
              <b>{lead.name}</b>
              <p>{styleSay(t.style)}</p>
            </div>
          )}
        </>
      }
      {...(fresh ? {} : { danger: { label: '팀 삭제', run: remove }, extra: { label: '팀 복제', run: clone } })}
      ok={{ label: fresh ? '추가' : '저장', run: save }}
    >
      <Row label="팀원" hint={full ? `팀원은 ${TEAM_LIMITS.members}명까지 추가할 수 있습니다.` : undefined}>
        <div className="crew">
          {allAgents(book).map((a) => {
            const on = inTeam(t, a.id);
            return (
              <button
                key={a.id}
                type="button"
                className={`who-pick ${on ? 'on' : ''}`}
                aria-pressed={on}
                title={a.summary}
                disabled={full && !on}
                onClick={() => apply(on ? leave : join, a.id)}
              >
                {t.lead === a.id ? <i>리더</i> : null}
                <Orb a={a} size={38} />
                <span>{a.name}</span>
              </button>
            );
          })}
        </div>
      </Row>
      {ids.length === 0 ? null : (
        <Row label="리더" hint={lead === undefined ? '검증 에이전트는 리더가 될 수 없습니다. 다른 에이전트를 추가하세요.' : undefined}>
          <div className="picks">
            {ids
              .filter((id) => canLead(book, id))
              .map((id) => (
                <Pick key={id} on={id === t.lead} onClick={() => apply(makeLead, id)}>
                  {agentOf(book, id)!.name}
                </Pick>
              ))}
          </div>
        </Row>
      )}
      {TRAITS.map((trait) => (
        <Choice<string>
          key={trait.key}
          label={trait.label}
          value={t.style[trait.key]}
          options={trait.options}
          onPick={(id) => edit({ style: { ...t.style, [trait.key]: id } as TeamStyle })}
        />
      ))}
      {book.zones.length === 0 ? null : (
        <Row label="구역">
          <div className="picks">
            {[{ id: null, name: '없음' }, ...book.zones].map((z) => (
              <Pick key={z.id} on={z.id === t.zone} onClick={() => edit({ zone: z.id })}>
                {z.name}
              </Pick>
            ))}
          </div>
        </Row>
      )}
      <Row label="리더에게 하고 싶은 말">
        <textarea
          className="in"
          aria-label="리더에게 하고 싶은 말"
          rows={4}
          placeholder="말투, 일하는 순서, 꼭 지킬 점을 자유롭게 입력하세요"
          maxLength={TEAM_LIMITS.note}
          value={t.note}
          onChange={(e) => edit({ note: e.target.value })}
        />
      </Row>
    </Modal>
  );
}
