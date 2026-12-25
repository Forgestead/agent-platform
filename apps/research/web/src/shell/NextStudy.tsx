import type { CarryQuestion, CarryView } from '@api/views.ts';
import { useState } from 'react';

import { api } from '../lib/api.ts';
import { useResource } from '../lib/resource.ts';
import { useProject } from '../lib/store.ts';
import { Skeleton } from '../ui/bits.tsx';
import { NewProjectForm } from './NewProject.tsx';

const KINDS: readonly (readonly [CarryQuestion['kind'], string])[] = [
  ['claim', '결론이 나지 않은 주장'],
  ['followup', '후속으로 미룬 것'],
  ['todo', '남은 할 일'],
];
/** 서버의 `CARRY_QUESTIONS_MAX` 와 같다 */
const MAX = 30;

/** 닫은 연구의 「다음 연구 시작」: 이어받을 질문과 문헌을 고르고 새 연구 시작하기로 간다. */
export function NextStudy() {
  const project = useProject();
  const id = project?.id ?? 0;
  const res = useResource(`carry:${id}`, (signal) => api.projects.carry(id, signal), { projectId: id });
  if (project === null) {
    return null;
  }
  if (res.data === null) {
    return res.error === null ? <Skeleton lines={4} /> : <div className="form-err">{res.error}</div>;
  }
  return <NextStudyForm key={id} from={id} name={project.name} view={res.data} />;
}

function NextStudyForm({ from, name, view }: { readonly from: number; readonly name: string; readonly view: CarryView }) {
  const [picked, setPicked] = useState<ReadonlySet<CarryQuestion>>(new Set());
  const [references, setReferences] = useState(view.references > 0);
  const toggle = (q: CarryQuestion) => {
    const next = new Set(picked);
    if (!next.delete(q)) {
      next.add(q);
    }
    setPicked(next);
  };
  const questions = view.questions.filter((q) => picked.has(q)).map((q) => q.text);
  return (
    <NewProjectForm start carry={{ from, questions, references }}>
      <p className="hint">
        「{name}」의 질문과 결과 요약을 새 폴더의 PREVIOUS.md에 적어 Claude가 이어서 읽게 합니다. 앞 연구는 바뀌지 않습니다.
      </p>
      {view.questions.length === 0 ? null : (
        <fieldset className="field ns-q">
          <legend className="lb">
            이어받을 질문 <span className="muted">{picked.size}개 선택</span>
          </legend>
          <div className="ns-list">
            {KINDS.map(([kind, label]) => {
              const list = view.questions.filter((q) => q.kind === kind);
              return list.length === 0 ? null : (
                <div key={kind}>
                  <b>{label}</b>
                  {list.map((q, i) => (
                    <label key={i} className="check">
                      <input
                        type="checkbox"
                        checked={picked.has(q)}
                        disabled={!picked.has(q) && picked.size >= MAX}
                        onChange={() => toggle(q)}
                      />
                      <span>{q.text}</span>
                    </label>
                  ))}
                </div>
              );
            })}
          </div>
        </fieldset>
      )}
      {view.references === 0 ? null : (
        <div className="field">
          <label className="check">
            <input type="checkbox" checked={references} onChange={(e) => setReferences(e.target.checked)} />
            <span>
              <b>문헌 {view.references}편 이어받기</b>
              <br />
              <span className="hint">PDF, 분석, 메모를 새 폴더에 복사합니다. 내 연구와의 비교는 새 주장으로 다시 합니다.</span>
            </span>
          </label>
        </div>
      )}
    </NewProjectForm>
  );
}
