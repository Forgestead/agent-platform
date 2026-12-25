package com.acme.order;

import java.util.List;

/** 주문의 상품을 바꾸는 요청과 그 결과. */
public record OrderItems(List<Line> items) {

    public record Line(Long productId, Integer quantity) {
    }
}
