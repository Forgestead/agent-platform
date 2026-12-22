import pkg from '../package.json' with { type: 'json' };

/** 앱 이름, 버전, 기본 포트와 홈 폴더에 두는 파일 이름. */
export const APP_NAME = 'Video Agent';
export const APP_VERSION: string = pkg.version;
export const DB_FILE = 'video-agent.db';
export const DB_BACKUP_FILE = 'video-agent.db.before-upgrade';
/** 로그 파일 이름(홈의 `logs/`). */
export const LOG_FILE = 'video-agent.log';
/** 화면·API 포트(설계 2장). 연구는 8780, dev 는 8777 을 쓴다. */
export const DEFAULT_PORT = 8790;
