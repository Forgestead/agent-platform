# 코드 관례
## 오류 처리
- 서버는 `src/lib/http.js`의 `request(method, path, body)`로만 부릅니다. 컴포넌트에서 `fetch`를 직접 부르지 않습니다. `NoticeList.vue`만 예외이고, 따라 하면 안 됩니다. 근거는 `http.js:1`의 주석 "서버를 부르는 한 곳"입니다. (예: `src/api/coupons.js:3`, `src/lib/http.js:1`)
- `request`는 응답 `{ data }`에서 `data`만 꺼내 돌려줍니다. 실패하면 `error.message`를 담은 `Error`를 던집니다. 그래서 호출하는 쪽에서 `res.ok`를 보거나 오류 문구를 따로 만들지 않습니다. (예: `src/lib/http.js:8-12`)
- `/api/notices`는 `{ data }`로 감싸지 않은 배열을 돌려줍니다. 그래서 그대로 `request`로 옮기면 깨집니다. 서버 응답 형식은 확인 필요. (예: `test/lists.test.js:31`, `src/views/NoticeList.vue:19-20`)
- API 호출은 `try/catch`로 감쌉니다. 실패하면 `notify.error(e.message)`를 쓰고, `alert`는 쓰지 않습니다. (예: `src/views/CouponList.vue:27-31`, `src/views/MemberList.vue:43-50`)
- 되돌릴 수 없는 동작 앞에서는 `window.confirm` 대신 `if (!(await confirmAction('…할까요?'))) { return; }`로 묻습니다. (예: `src/lib/confirm.js:3`, `src/views/CouponList.vue:35`, `src/views/MemberList.vue:41`)
- 성공하면 `notify.success('…했습니다')`로 알립니다. (예: `src/views/CouponList.vue:42`, `src/views/MemberList.vue:48`)

## 구조
- 엔드포인트는 `src/api/<복수 자원>.js`에 한 줄짜리 화살표 함수로 export합니다. 경로에는 `/api`를 붙이지 않습니다. (예: `request('GET', '/members')`, `src/api/members.js:3-4`)
- API 함수 이름은 목록이면 `fetch<복수형>`, 동작이면 `<동사><단수형>`으로 짓습니다. (예: `fetchCoupons`/`deleteCoupon`, `fetchMembers`/`blockMember`)
- 화면은 `src/views/<자원>List.vue`에 둡니다. `App.vue`의 `components`와 `tabs`에 함께 등록합니다. (예: `src/App.vue:25-27`)
- 컴포넌트는 Options API로 쓰고, `name`을 파일 이름과 같게 둡니다. 루트 `App.vue`(`AdminApp`)만 예외입니다. (예: `src/components/BaseButton.vue:7`, `src/views/MemberList.vue:27`)
- props는 객체 형식(`{ type, required | default }`)으로 선언합니다. (예: `src/components/BaseButton.vue:8-12`, `src/components/EmptyState.vue:8`)
- import 순서: 외부 패키지를 먼저 쓰고 빈 줄을 둡니다. 그다음 상대 경로를 경로 알파벳순으로 씁니다. `.vue`는 확장자를 붙이고 `.js`는 뺍니다. (예: `src/views/CouponList.vue:14-18`, `test/lists.test.js:1-7`)

## 화면
- 빈 목록은 `<EmptyState v-if="xs.length === 0" text="…이 없습니다" />`와 `<ul v-else>`로 그립니다. (예: `src/views/CouponList.vue:3-4`, `src/views/MemberList.vue:3-4`)
- 요청을 보내는 버튼은 `BaseButton`에 `:busy="busyId === x.id"`를 줍니다. `busyId`는 `data`에 `null`로 두고, 요청 전에 id를 넣었다가 끝나면 `null`로 되돌립니다. (예: `src/views/CouponList.vue:7,24,38,46`, `src/views/MemberList.vue:10,30,44,52`)
- 처음 불러오기는 `async created()`에서 합니다. 동작이 끝나면 목록을 다시 받지 않고 로컬 배열만 고칩니다. 삭제는 `filter`, 변경은 서버가 돌려준 항목으로 `map` 교체합니다. (예: `src/views/CouponList.vue:26,41`, `src/views/MemberList.vue:32,47`)
- `data-test` 값은 행이면 `<자원>-<id>`, 버튼이면 `<동작>-<id>`로 붙입니다. (예: `coupon-1`/`delete-1`, `member-1`/`block-1`)

## 시험
- 시험 파일은 `test/*.test.js`에 두고, vitest의 `test('…한다')`처럼 한국어 문장으로 이름 붙입니다. (예: `test/lists.test.js:19,30`)
- `fetch`는 `vi.stubGlobal('fetch', vi.fn().mockResolvedValue(answer({ data })))`로 흉내 냅니다. `confirm`/`notify` 모듈은 `vi.mock`으로 바꾸고, `beforeEach`에서 `vi.clearAllMocks()`를 부릅니다. (예: `test/lists.test.js:9-17,20`)
- `mount` 뒤와 `trigger` 뒤마다 `await flush()`로 비동기 처리를 끝까지 기다린 다음 검사합니다. (예: `test/lists.test.js:23,25,33`)
