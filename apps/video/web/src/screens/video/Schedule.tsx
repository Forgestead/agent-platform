import { type EpisodeYouTube, SCHEDULE_MIN_AHEAD_MS } from '@api/lecture.ts';
import { type FormEvent, useState } from 'react';

import { api, type VideoRef } from '../../lib/api.ts';
import { defaultPublishAt, inputValue, whenText } from '../../lib/publish.ts';
import { toast, toastError } from '../../ui/toast.tsx';

/** 공개할 시각을 정하는 칸. 「업로드」와 「채널」 화면이 함께 쓴다. 공개는 유튜브가 하므로 이 PC 가 꺼져 있어도 된다. */
export function ScheduleForm(props: { readonly video: VideoRef; readonly youtube: EpisodeYouTube; readonly onDone: () => void }) {
  const { video, youtube, onDone } = props;
  const [value, setValue] = useState(() => inputValue(youtube.publishAt ?? defaultPublishAt()));
  const [busy, setBusy] = useState(false);
  const at = new Date(value).getTime();
  const save = async (publishAt: number | null) => {
    setBusy(true);
    try {
      await api.schedulePublish(video, publishAt);
      toast(publishAt === null ? '공개 예약을 취소했습니다.' : `${whenText(publishAt)}에 공개되도록 예약했습니다.`, 'ok');
      onDone();
    } catch (e) {
      toastError(e);
      setBusy(false);
    }
  };
  return (
    <form
      className="row yt-when"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        void save(at);
      }}
    >
      <label className="fld">
        <span>공개할 시각(이 PC의 시간대)</span>
        <input
          className="in"
          type="datetime-local"
          value={value}
          min={inputValue(Date.now() + SCHEDULE_MIN_AHEAD_MS)}
          onChange={(e) => setValue(e.target.value)}
          required
        />
      </label>
      <button type="submit" className="btn sm primary" disabled={busy || Number.isNaN(at)}>
        {youtube.publishAt === null ? '예약' : '예약 변경'}
      </button>
      {youtube.publishAt !== null && (
        <button type="button" className="btn sm" disabled={busy} onClick={() => void save(null)}>
          예약 취소
        </button>
      )}
      <p className="hint">시각이 되면 유튜브가 자동으로 공개합니다. PC가 꺼져 있어도 됩니다.</p>
    </form>
  );
}
