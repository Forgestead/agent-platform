import type { LectureSettings } from '@api/lecture.ts';
import { useState } from 'react';

import { api } from '../../lib/api.ts';
import { courseOf } from '../../lib/lecture.ts';
import { toastError } from '../../ui/toast.tsx';

type SettingKey = 'approveTopics' | 'approveScripts' | 'autoUpload' | 'course';

const LABELS: Readonly<Record<SettingKey, string>> = {
  approveTopics: '주제 승인',
  approveScripts: '대본 승인',
  autoUpload: '자동 업로드',
  course: '과목 이름',
};

/** 자동 진행 설정과 과목 이름(유튜브 재생목록). 단계 화면마다 그 단계부터 남은 것만 보인다. */
export function SettingsCard({
  projectId,
  projectName,
  settings,
  show,
}: {
  readonly projectId: number;
  readonly projectName: string;
  readonly settings: LectureSettings;
  readonly show: readonly SettingKey[];
}) {
  const [course, setCourse] = useState(settings.course ?? '');
  const save = async (patch: Partial<LectureSettings>) => {
    try {
      await api.lectureSettings(projectId, patch);
    } catch (e) {
      toastError(e);
    }
  };
  const toggle = (key: Exclude<SettingKey, 'course'>, label: string, hint: string) => (
    <label key={key} className="row lec-toggle">
      <span className="sw">
        <input type="checkbox" checked={settings[key]} onChange={(e) => void save({ [key]: e.target.checked })} />
        <i />
      </span>
      <span>
        <b>{label}</b> <span className="hint">{hint}</span>
      </span>
    </label>
  );
  return (
    <details className="card lec-settings">
      <summary>
        <b>진행 설정</b> <span className="hint">{show.map((k) => LABELS[k]).join(', ')}</span>
      </summary>
      {show.includes('approveTopics') && toggle('approveTopics', LABELS.approveTopics, '주제를 나눈 뒤 승인을 기다립니다')}
      {show.includes('approveScripts') && toggle('approveScripts', LABELS.approveScripts, '편마다 대본을 만든 뒤 승인을 기다립니다')}
      {show.includes('autoUpload') &&
        toggle('autoUpload', LABELS.autoUpload, '영상이 완성되면 유튜브에 비공개로 업로드합니다(연결했을 때)')}
      {show.includes('course') && (
        <label className="fld">
          <span>{LABELS.course}(유튜브 재생목록)</span>
          <input
            className="in"
            value={course}
            maxLength={100}
            placeholder={courseOf(null, projectName)}
            onChange={(e) => setCourse(e.target.value)}
            onBlur={() => {
              if (course.trim() !== (settings.course ?? '')) {
                void save({ course: course.trim() === '' ? null : course.trim() });
              }
            }}
          />
        </label>
      )}
    </details>
  );
}
