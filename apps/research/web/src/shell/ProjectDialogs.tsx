import { Modal } from '../ui/Modal.tsx';
import { closeDialog, useDialog } from './dialogs.ts';
import { NewProjectForm, ProjectChoice } from './NewProject.tsx';
import { NextStudy } from './NextStudy.tsx';

/** 새 프로젝트(기존 연구 열기, 새 연구 시작하기) 창. 모두 앱 어디서나 연다(`openDialog`). */
export function ProjectDialogs() {
  const which = useDialog();
  return (
    <>
      <Modal open={which === 'new-project'} onClose={closeDialog} title="새 프로젝트">
        <ProjectChoice />
      </Modal>
      <Modal open={which === 'open-project'} onClose={closeDialog} title="기존 연구 열기">
        <NewProjectForm start={false} />
      </Modal>
      <Modal open={which === 'start-project'} onClose={closeDialog} title="새 연구 시작하기">
        <NewProjectForm start />
      </Modal>
      <Modal open={which === 'next-study'} onClose={closeDialog} title="다음 연구 시작">
        <NextStudy />
      </Modal>
    </>
  );
}
