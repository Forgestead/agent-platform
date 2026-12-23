import pkg from '../package.json' with { type: 'json' };

/** 앱 이름, 버전, 기본 포트와 홈 폴더에 두는 파일 이름. 세 제품이 같은 이름으로 둔다(core README 「서버 모듈 이름」). */
export const APP_NAME = 'Dev Agent';
export const APP_VERSION: string = pkg.version;
export const DB_FILE = 'dev-agent.db';
/** 로그 파일 이름(홈의 `logs/`). */
export const LOG_FILE = 'dev-agent.log';
/** 화면·API 포트(`ADMIN_PORT` 의 기본값). 연구는 8780, 영상은 8790 을 쓴다. */
export const DEFAULT_PORT = 8777;
