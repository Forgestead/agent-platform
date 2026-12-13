import pkg from '../package.json' with { type: 'json' };

/** 앱 이름과 홈 폴더에 두는 파일 이름. */
export const APP_NAME = 'Research Agent';
export const APP_VERSION: string = pkg.version;
export const DB_FILE = 'research-agent.db';
export const DB_BACKUP_FILE = 'research-agent.db.before-upgrade';
export const LOG_FILE = 'research-agent.log';
export const DEFAULT_PORT = 8780;
/** 화면 앱 빌드 결과가 놓이는 곳(`server/static/app`). */
export const APP_DIR = 'app';
