상품 검색과 품절 처리 API

- `GET /products?keyword=` 로 이름에 검색어가 들어간 상품을 번호 순서로 찾습니다. 검색어가 없으면 모두 보여 줍니다.
- `POST /products/{id}/sold-out` 으로 상품의 `status` 를 `SOLD_OUT` 으로 바꾸고, 바뀐 상품을 돌려줍니다. 이미 품절이면 409, 없는 상품이면 404 입니다.
