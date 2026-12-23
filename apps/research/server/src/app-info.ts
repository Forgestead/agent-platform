import pkg from '../package.json' with { type: 'json' };

/** 앱 이름과 홈 폴더에 두는 파일 이름. */
export const APP_NAME = 'Research Agent';
export const APP_VERSION: string = pkg.version;
/** 서버 패키지 이름. 「플랫폼 관리」가 이 이름으로 자기 소스 저장소를 알아본다. */
export const SERVER_PACKAGE: string = pkg.name;
export const DB_FILE = 'research-agent.db';
export const DB_BACKUP_FILE = 'research-agent.db.before-upgrade';
export const LOG_FILE = 'research-agent.log';
export const DEFAULT_PORT = 8780;
/** 화면 앱 빌드 결과가 놓이는 곳(`server/static/app`). */
export const APP_DIR = 'app';
