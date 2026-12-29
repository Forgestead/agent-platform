import type { ServerView } from '@api/harness.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { useId, useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import type { Resource } from '../../lib/resource.ts';
import { onLink } from '../../lib/router.ts';
import { toast } from '../../ui/toast.tsx';
import { placeOf } from '../experiments/rows.ts';
import { sectionHref } from './sections.ts';
import { Checked } from './ServersCard.tsx';

/** 연구 설정의 「실험 실행 위치」: 이 PC 나 등록한 서버와 그 서버의 저장소 경로. 서버 등록은 공통 설정에서 한다(`ServersCard`). */
export function RunPlace({
  value,
  onChange,
  servers,
}: {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly servers: Resource<ServerView[]>;
}) {
  const uid = useId();
  const [busy, setBusy] = useState(false);
  const list = servers.data ?? [];
  const place = placeOf(value);
  const picked = list.find((s) => s.host === place?.host);
  const pick = (to: string) => onChange(to === '' ? 'local' : `ssh:${to}:${place?.dir ?? '~/'}`);

  const check = async (id: number, dir: string) => {
    setBusy(true);
    try {
      await api.servers.check(id, dir);
      servers.reload();
    } catch (e) {
      toast(errorText(e), 'err');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="field">
      <label className="lb" htmlFor={`${uid}-place`}>
        실험 실행 위치
      </label>
      <div className="row">
        <select id={`${uid}-place`} className="in sm" value={place?.host ?? ''} onChange={(e) => pick(e.target.value)}>
          <option value="">이 PC</option>
          {list.map((s) => (
            <option key={s.id} value={s.host}>
              {s.name}
            </option>
          ))}
          {place !== null && picked === undefined ? <option value={place.host}>{place.host}(등록하지 않은 서버)</option> : null}
        </select>
        <a className="btn sm" href={appUrl(sectionHref('servers'))} onClick={onLink}>
          서버 관리
        </a>
      </div>
      {place === null ? null : (
        <>
          <label className="lb" htmlFor={`${uid}-dir`}>
            서버의 연구 저장소 경로
          </label>
          <div className="row">
            <input
              id={`${uid}-dir`}
              className="in sm mono"
              value={place.dir}
              onChange={(e) => onChange(`ssh:${place.host}:${e.target.value.trim()}`)}
              placeholder="~/my-study"
              autoComplete="off"
              spellCheck={false}
            />
            {picked === undefined ? null : (
              <button type="button" className="btn sm" disabled={busy} onClick={() => void check(picked.id, place.dir)}>
                {busy ? <span className="spin" aria-hidden="true" /> : null} 연결 확인
              </button>
            )}
          </div>
          {picked === undefined ? null : <Checked s={picked} />}
        </>
      )}
      <div className="hint">서버에 연결할 수 없으면 기다리며, 이 PC로 바꿔 실행하지 않습니다. 실행 중인 실험은 바뀌지 않습니다.</div>
    </div>
  );
}
