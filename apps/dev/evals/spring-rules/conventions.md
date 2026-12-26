# 코드 관례
## 구조
- 컨트롤러는 응답을 `ApiResponse<T>`로 감싸 `ApiResponse.ok(...)`로 돌려준다. 돌려줄 본문이 없으면 `ApiResponse<Void>`와 `ok(null)`을 쓴다. `ApiResponse`에 "모든 응답의 모양"이라는 주석이 있으므로 `List`나 `Map`을 그대로 돌려주지 않는다. (예: `src/main/java/com/acme/shop/member/MemberController.java:38-42`, 쓰지 말 것: `src/main/java/com/acme/shop/notice/NoticeController.java:26,40`)
- 도메인마다 `com.acme.shop.<도메인>` 패키지에 record `<Domain>`, `<Domain>Controller`, `<Domain>Service`, `<Domain>Mapper`를 두고, SQL은 `resources/mapper/<Domain>Mapper.xml`에 둔다. Service 없이 컨트롤러가 Mapper를 바로 부르는 notice 방식을 허용할지는 확인 필요. (예: `coupon/`, `member/`, `product/`)
- 의존성은 생성자로 받아 `private final` 필드에 담는다. 자기 도메인의 Mapper나 Service를 담는 필드는 복수형(`coupons`, `members`, `products`, `audits`)으로 짓는다. 가져다 쓰는 `AuditService`는 `audit`, `Clock`은 `clock`으로 짓는다. (예: `src/main/java/com/acme/shop/coupon/CouponService.java:16-24`, `src/main/java/com/acme/shop/audit/AuditService.java:11`)
- 경로 모양은 다음과 같다. 기준은 `@RequestMapping("/<복수형>")`이다. 검색은 `GET ?keyword=`(`defaultValue = ""`), 단건 조회는 `GET /{id}`, 필드 하나를 바꿀 때는 `PUT /{id}/<필드>?value=`, 동작은 `POST /{id}/<동작>`, 삭제는 `DELETE /{id}`를 쓴다. (예: `CouponController.java`, `ProductController.java`)

## 오류 처리
- 실패하면 `throw new BusinessException(ErrorCode.X)`를 던진다. 새 오류는 `ErrorCode`에 `HttpStatus`와 한국어 메시지를 붙여 추가한다. `ApiExceptionHandler`는 `BusinessException`만 받기 때문에 `ResponseStatusException`을 던지면 응답 모양이 달라지므로 쓰지 않는다. (예: `CouponService.java:29`, 쓰지 말 것: `NoticeController.java:34`)
- `ErrorCode` 이름은 찾지 못한 경우 `<도메인>_NOT_FOUND`(404), 입력값이 잘못된 경우 `INVALID_<필드>`(400)로 짓는다. 상태가 충돌하는 경우는 `MEMBER_ALREADY_BLOCKED`(409) 하나뿐이라 따로 정할 꼴이 없다. 확인 필요. (예: `src/main/java/com/acme/shop/common/ErrorCode.java:6-11`)
- 서비스의 `get(id)`는 `findById`가 null을 돌려주면 `NOT_FOUND`를 던진다. 바꾸는 메서드는 입력 검증 → `get(id)` → 변경 → `get(id)` 반환 순서로 쓴다. (예: `ProductService.java:24-41`, `CouponService.java:38-47`)
- 삭제할 때 매퍼가 돌려준 영향 행 수가 0이면 `NOT_FOUND`를 던진다. (예: `CouponService.java:51`, `MemberService.java:50`)

## 데이터 접근
- 삭제는 소프트 삭제(`UPDATE ... SET deleted_at = #{now}`)로 하고, 모든 조회·수정 SQL에 `AND deleted_at IS NULL`을 붙인다. `notice` 테이블에도 `deleted_at` 컬럼이 있는데 `NoticeMapper.xml`에는 이 조건이 없다. 의도인지는 확인 필요. (예: `CouponMapper.xml`, `MemberMapper.xml`, `ProductMapper.xml`)
- 현재 시각은 주입받은 `Clock`으로 `LocalDateTime.now(clock)`을 쓰고, 매퍼에는 `@Param("now")`로 넘긴다. 시험은 `Clock`을 고정해 놓고 시각을 비교하므로 인자 없는 `LocalDateTime.now()`는 쓰지 않는다. (예: `ProductService.java:38`, `AuditMapper.java:10`, 쓰지 말 것: `NoticeController.java:41`)
- 데이터를 바꾸는 서비스 메서드에는 `@Transactional`을 붙이고, 끝에서 `audit.record("<도메인>_<동작>", id)`를 부른다. (예: `CouponService.java:38-55`, `MemberService.java:38-54`)
- 키워드 검색은 서비스에서 `SqlText.contains(keyword)`로 변환해 넘기고, SQL은 `name LIKE #{pattern} ESCAPE '!'`와 `ORDER BY id`로 쓴다. (예: `CouponService.java:35`, `MemberMapper.xml:12-18`)
- SQL은 XML 매퍼에만 쓴다. namespace는 인터페이스의 FQCN, `resultType`은 전체 경로로 적고 컬럼을 하나씩 나열한다. 인터페이스에는 `@Mapper`를 붙이고 인자에는 `@Param`을 붙인다(`findById(Long id)`만 생략). 바꾸는 메서드는 `int`를 돌려준다. (예: `CouponMapper.java`, `CouponMapper.xml`)
- DB 컬럼은 snake_case, record 필드는 camelCase로 두고 `map-underscore-to-camel-case`가 둘을 이어 준다. (예: `src/main/resources/application.properties:3`, `Coupon.java`)

## 시험
- 시험은 `@SpringBootTest`와 `MockMvc`로 API를 부르고, `$.success`·`$.data`·`$.error.code`와 함께 DB 값(`JdbcTemplate`, 고정 시각 `NOW`)과 `audits(id)`도 확인한다. (예: `src/test/java/com/acme/shop/ShopApiTest.java:66-86`)
- 새 테이블을 만들면 `src/test/resources/schema.sql`과 `seed()`의 삭제 목록·시드 데이터에도 추가한다. (예: `ShopApiTest.java:53-59`)
- 시험 메서드 이름은 목적어와 동사를 밑줄로 이은 한국어 문장으로, `~다`로 끝맺는다. (예: `ShopApiTest.java:67,76,83,89`)
