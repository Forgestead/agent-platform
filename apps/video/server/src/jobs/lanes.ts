/** 채팅 작업 종류. core `JobLanes` 의 곁줄에서 돌아, 영상 만들기(몇 분) 같은 다른 작업이 도는 동안에도 답한다. */
export const CHAT_KIND = 'CHAT';

/** 유튜브 업로드 작업의 종류. Claude 도 렌더러도 쓰지 않아 대본 작성, 영상 생성과 나란히 돈다(업로드끼리는 하나씩). */
export const UPLOAD_KIND = 'UPLOAD';
