# order-api

주문을 조회하고 취소하는 API. Spring Boot 와 MyBatis 를 쓴다.

- 컨트롤러는 요청과 응답만 다루고, 규칙은 서비스에 둔다.
- SQL 은 `src/main/resources/mapper/` 의 매퍼 XML 에 적는다. 애너테이션 SQL 은 쓰지 않는다.
- 시험은 H2 의 PostgreSQL 모드로 돈다: `mvn test`
