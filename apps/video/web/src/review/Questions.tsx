import type { QuestionView } from '@api/types.ts';
import { useState } from 'react';

import { api } from '../lib/api.ts';
import { ago } from '../lib/format.ts';
import { Question } from '../ui/icons.tsx';
import { toast, toastError } from '../ui/toast.tsx';

/** 「확인할 것」: Claude 가 남긴 질문과 묻는 이유, 답 칸. 답은 다음 실행(피드백·다시 만들기)의 시스템 프롬프트에 실린다. */
export function Questions({ projectId, questions }: { readonly projectId: number; readonly questions: readonly QuestionView[] }) {
  if (questions.length === 0) {
    return null;
  }
  const open = questions.filter((q) => q.status === 'OPEN').length;
  return (
    <section className="card">
      <h2>
        <span className="ic">
          <Question />
        </span>
        확인할 것{open > 0 && <span className="badge wait">답 대기 {open}</span>}
        <span className="sp" />
        <span className="hint" style={{ fontWeight: 400 }}>
          답변은 다음 버전을 만들 때 Claude에게 함께 전달됩니다.
        </span>
      </h2>
      <div className="qlist">
        {questions.map((q) => (
          <QuestionCard key={q.id} projectId={projectId} q={q} />
        ))}
      </div>
    </section>
  );
}

function QuestionCard({ projectId, q }: { readonly projectId: number; readonly q: QuestionView }) {
  const [editing, setEditing] = useState(q.status === 'OPEN');
  const [answer, setAnswer] = useState(q.answer ?? '');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await api.answer(projectId, q.id, answer);
      setEditing(false);
      toast('답을 저장했습니다.', 'ok');
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={`q ${q.status === 'ANSWERED' ? 'done' : ''}`}>
      <div className="qt">{q.text}</div>
      <div className="qw">
        묻는 이유: {q.why} · {ago(q.createdAt)}
      </div>
      {editing ? (
        <div className="row">
          <div className="field">
            <input
              value={answer}
              onChange={(e) => setAnswer(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && answer.trim() !== '' && void save()}
              placeholder="답을 입력하세요"
              aria-label={`답: ${q.text}`}
            />
          </div>
          <button className="btn sm primary" onClick={save} disabled={busy || answer.trim() === ''}>
            답하기
          </button>
          {q.status === 'ANSWERED' && (
            <button className="btn sm" onClick={() => setEditing(false)}>
              취소
            </button>
          )}
        </div>
      ) : (
        <div className="row">
          <span className="qa">답: {q.answer}</span>
          <span style={{ flex: 1 }} />
          <button className="link-btn" onClick={() => setEditing(true)}>
            수정
          </button>
        </div>
      )}
    </div>
  );
}
