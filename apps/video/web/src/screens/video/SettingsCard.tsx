import type { LectureSettings } from '@api/lecture.ts';
import { useState } from 'react';

import { api } from '../../lib/api.ts';
import { toast, toastError } from '../../ui/toast.tsx';

type SettingKey = 'approveTopics' | 'approveScripts' | 'checkContent' | 'checkVideo' | 'approvePublish' | 'makeShorts' | 'course';

const LABELS: Readonly<Record<SettingKey, string>> = {
  approveTopics: '만들 영상 선택',
  approveScripts: '대본 승인',
  checkContent: '내용 검증',
  checkVideo: '영상 검증',
  approvePublish: '업로드 전 확인',
  makeShorts: '쇼츠 함께 만들기',
  course: '재생목록 이름',
};

/** 영상 하나에서 다르게 부르는 것. */
const SINGLE_LABELS: Readonly<Partial<Record<SettingKey, string>>> = { approveScripts: '화면 구성 승인', course: '유튜브 재생목록' };

/** 자동 진행 설정과 유튜브 재생목록 이름. 프로젝트의 모든 영상에 적용한다. */
export function SettingsCard({
  projectId,
  projectName,
  settings,
  show,
  single = false,
}: {
  readonly projectId: number;
  readonly projectName: string;
  readonly settings: LectureSettings;
  readonly show: readonly SettingKey[];
  /** 승인한 대본으로 만드는 영상의 화면. */
  readonly single?: boolean;
}) {
  const [course, setCourse] = useState(settings.course ?? '');
  const label = (key: SettingKey) => (single ? (SINGLE_LABELS[key] ?? LABELS[key]) : LABELS[key]);
  const save = async (patch: Partial<LectureSettings>) => {
    try {
      const { playlistError } = await api.lectureSettings(projectId, patch);
      if (playlistError !== null) {
        toast(`저장했지만 유튜브의 재생목록 이름은 바꾸지 못했습니다: ${playlistError}`, 'err');
      }
    } catch (e) {
      toastError(e);
    }
  };
  const toggle = (
    key: Exclude<SettingKey, 'course'>,
    hint: string,
    checked = settings[key],
    patch = (on: boolean): Partial<LectureSettings> => ({ [key]: on }),
  ) => (
    <label key={key} className="row lec-toggle">
      <span className="sw">
        <input type="checkbox" checked={checked} onChange={(e) => void save(patch(e.target.checked))} />
        <i />
      </span>
      <span>
        <b>{label(key)}</b> <span className="hint">{hint}</span>
      </span>
    </label>
  );
  return (
    <details className="card lec-settings">
      <summary>
        <b>진행 설정</b> <span className="hint">{show.map(label).join(', ')}</span>
      </summary>
      {show.includes('approveTopics') && toggle('approveTopics', '자료를 영상으로 나눈 뒤 만들 영상을 선택합니다. 끄면 모두 만듭니다')}
      {show.includes('checkContent') &&
        toggle('checkContent', '대본을 만들면 다른 에이전트가 자료와 대조하고, 지적을 한 번 자동으로 반영합니다')}
      {show.includes('approveScripts') &&
        toggle(
          'approveScripts',
          single ? '화면을 구성한 뒤 영상을 만들기 전에 승인을 기다립니다' : '영상마다 대본을 만든 뒤 승인을 기다립니다',
        )}
      {show.includes('checkVideo') &&
        toggle('checkVideo', '영상을 만들기 전에 다른 에이전트가 장면마다 화면을 확인하고, 지적을 두 번까지 자동으로 반영합니다')}
      {show.includes('approvePublish') &&
        toggle(
          'approvePublish',
          '썸네일, 제목, 설명을 확인하고 업로드합니다. 끄면 첫 후보로 바로 비공개 업로드합니다(유튜브를 연결했을 때)',
          settings.approvePublish || !settings.autoUpload,
          (on) => (on ? { approvePublish: true } : { approvePublish: false, autoUpload: true }),
        )}
      {show.includes('makeShorts') &&
        toggle('makeShorts', '공개 준비가 끝나면 본편을 짧게 요약한 세로 영상도 만듭니다(3D 장면이 있는 영상)')}
      {show.includes('course') && (
        <label className="fld">
          <span>{label('course')}</span>
          <input
            className="in"
            value={course}
            maxLength={100}
            placeholder={projectName}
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
