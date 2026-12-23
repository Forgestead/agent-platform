---
paths:
  - "src/db/**"
  - "src/jobs/schema.ts"
  - "test/db.test.ts"
  - "test/support/*.ts"
---

# DB (`src/db/`)

SQLite(`bun:sqlite`)를 drizzle 로 쓴다. 스키마와 마이그레이션 SQL 은 제품에 있고, core 는 열기와 적용만 한다.

## 열기

- `openDatabase(home, { schema, migrations, appName?, file?, backupFile? })` 가 홈의 DB 파일을 열고 마이그레이션을 적용한다.
  파일 이름 기본값은 dev 의 `dev-agent.db`, 사본은 `dev-agent.db.before-upgrade` 다. 제품은 자기 이름을 준다.
- 시험은 `openMemoryDatabase({ schema, migrations })` 를 쓴다.
- 기능 코드는 `AppDatabase.db`(drizzle)를 쓴다. 원본 연결 `sqlite` 는 마이그레이션, 사본, 닫기에만 쓴다.
- WAL 모드다. 실행 중에는 파일을 그냥 복사하지 않고 `db/migrate.ts` 의 `snapshot`(`VACUUM INTO`)을 쓴다.

## 문장 정리

문장은 정리(`finalize`)되어야 한다. 정리하지 않은 문장이 남으면 `close()` 뒤에도 연결이 닫히지 않고,
Windows 에서 DB 파일이 잠긴 채 남는다. CI 에서 닫은 뒤 폴더 삭제가 `EBUSY` 로 실패했다.

- drizzle 은 질의마다 `prepare` 를 부르고 정리하지 않는다. 그래서 `db/database.ts` 의 `StatementCache` 가
  같은 SQL 의 문장을 다시 쓰고, 최근 500개를 기억하고, 밀려난 것과 닫을 때 남은 것을 정리한다.
- drizzle 에 원본 연결을 직접 넘기지 않는다. drizzle 의 `.prepare()` 를 쓰지 않는다.
- Bun 의 `sqlite.query()` 는 문장을 20개까지만 기억하고, 그 뒤로는 기억하지도 정리하지도 않는 문장을 준다.
  원본 연결의 `query()` 는 마이그레이션처럼 문장 몇 개만 쓰는 곳에만 쓴다.

## 마이그레이션

`db/migrate.ts` 의 `migrate` 가 적용한다. drizzle 의 `migrate()` 는 쓰지 않는다.

- 밀린 마이그레이션 전부가 트랜잭션 하나다. 하나라도 실패하면 DB 는 올리기 전 그대로다.
- 모르는 마이그레이션이 적용된 DB(더 새 버전이 쓰던 DB)는 손대지 않고 멈춘다.
- 쓰던 DB 를 올릴 때는 적용 전 사본을 뜬다.
- 적용하는 동안 외래 키 검사를 끄고, 끝에 `foreign_key_check` 를 돌린다.
  외래 키가 켜진 채 테이블을 다시 만들면 자식 행이 지워진다.
- 적용 여부는 이름으로만 본다. 이미 병합된 마이그레이션은 고치거나 지우지 않는다.
- 제품은 SQL 을 `with { type: 'text' }` 로 가져온다. 실행 파일 하나로 묶으면 폴더가 없기 때문이다.

## 형식

- 시각은 밀리초 정수(`integer` + `mode: 'timestamp_ms'`)다. 기본값은 `julianday` 식으로 쓴다.
- id 는 AUTOINCREMENT 다. 지운 번호를 다시 쓰지 않는다.

## macOS 의 SQLite

macOS 에서는 `bun:sqlite` 가 OS 의 SQLite 를 쓴다. macOS 13 은 3.39 다.

- 새 SQL 기능을 쓰기 전에 도입 버전을 확인한다. `unixepoch('subsec')` 는 3.42 부터라 쓰지 않는다.
- macOS 에서는 정상 종료 뒤에도 `-wal`, `-shm` 파일이 남는다. Apple 판의 동작이다.
