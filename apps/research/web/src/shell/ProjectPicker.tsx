import { CLOSE_LABELS, STAGE_LABELS } from '@api/research.ts';
import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';

import { navigate, tabPath, useRoute } from '../lib/router.ts';
import { app, useApp, useProject } from '../lib/store.ts';
import { studySettings } from '../screens/settings/sections.ts';
import { Chevron, Folder, Gear, Plus } from '../ui/icons.tsx';
import { openDialog } from './dialogs.ts';

/**
 * 프로젝트 고르기(상단바): 지금 프로젝트 이름 단추 -> 목록(폴더 없음 표시), 새 프로젝트, 연구 설정.
 * 키보드: 위/아래로 옮기고 Enter 로 고른다. Esc 는 닫고 단추로 돌아간다.
 */
export function ProjectPicker() {
  const projects = useApp((s) => s.projects);
  const project = useProject();
  const onSettings = useRoute().tab === 'settings';
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) {
      return;
    }
    const onDown = (e: MouseEvent) => {
      if (wrap.current !== null && !wrap.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    // 처음 초점: 고른 프로젝트(없으면 첫 항목)
    const items = menu.current?.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]');
    const checked = menu.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]');
    (checked ?? items?.[0])?.focus();
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const close = (focusButton: boolean) => {
    setOpen(false);
    if (focusButton) {
      btn.current?.focus();
    }
  };

  const onMenuKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const items = [...(menu.current?.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]:not(:disabled)') ?? [])];
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = e.key === 'ArrowDown' ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
      items[next]?.focus();
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      items[e.key === 'Home' ? 0 : items.length - 1]?.focus();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      close(true);
    } else if (e.key === 'Tab') {
      setOpen(false);
    }
  };

  const pick = (id: number) => {
    app.selectProject(id);
    // 설정을 보고 있었으면 고른 연구의 설정으로 바꾼다
    if (onSettings) {
      navigate(tabPath('settings'));
    }
    close(true);
  };

  if (projects === null || projects.length === 0) {
    return (
      <div className="picker-wrap">
        <button type="button" className="picker" onClick={() => openDialog('new-project')}>
          <Plus size={14} />
          <span className="pn">새 프로젝트</span>
        </button>
      </div>
    );
  }

  return (
    <div className="picker-wrap" ref={wrap}>
      <button
        ref={btn}
        type="button"
        className={`picker${project?.missing ? ' missing' : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        aria-label={`프로젝트 선택: 지금 ${project?.name ?? '없음'}`}
        onClick={() => setOpen(!open)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && !open) {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        <Folder size={14} />
        <span className="pn">{project?.name ?? '프로젝트 선택'}</span>
        {project?.missing ? <span className="badge err">폴더 없음</span> : null}
        <Chevron size={13} />
      </button>
      {open ? (
        <div className="pmenu" role="menu" id={menuId} ref={menu} aria-label="프로젝트" onKeyDown={onMenuKey}>
          <div className="pm-h">프로젝트 {projects.length}개</div>
          <div className="pm-list">
            {[...projects]
              .sort((a, b) => Number(a.closed !== null) - Number(b.closed !== null))
              .map((p) => (
                <button
                  key={p.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={p.id === project?.id}
                  className={`pm-item${p.id === project?.id ? ' sel' : ''}${p.closed === null ? '' : ' closed'}`}
                  onClick={() => pick(p.id)}
                >
                  <span className="pm-main">
                    <span className="pm-name">{p.name}</span>
                    <span className="pm-root mono" title={p.root}>
                      {/* 앞을 줄이려고 rtl 로 두므로, 양 끝의 / 가 자리를 바꾸지 않게 LRM 으로 감싼다 */}
                      {`‎${p.root}‎`}
                    </span>
                  </span>
                  <span className="pm-side">
                    {p.missing ? (
                      <span className="badge err">폴더 없음</span>
                    ) : (
                      <span className="badge gray">{p.closed === null ? STAGE_LABELS[p.stage] : CLOSE_LABELS[p.closed.as]}</span>
                    )}
                  </span>
                </button>
              ))}
          </div>
          <div className="pm-sep" role="separator" />
          <button
            type="button"
            role="menuitem"
            className="pm-act"
            onClick={() => {
              setOpen(false);
              openDialog('new-project');
            }}
          >
            <Plus size={14} /> 새 프로젝트
          </button>
          <button
            type="button"
            role="menuitem"
            className="pm-act"
            disabled={project === null}
            onClick={() => {
              setOpen(false);
              if (project !== null) {
                navigate(studySettings(project.id));
              }
            }}
          >
            <Gear size={14} /> 연구 설정
          </button>
        </div>
      ) : null}
    </div>
  );
}
