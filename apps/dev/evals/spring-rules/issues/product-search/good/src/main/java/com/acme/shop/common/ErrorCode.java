package com.acme.shop.common;

import org.springframework.http.HttpStatus;

public enum ErrorCode {
    COUPON_NOT_FOUND(HttpStatus.NOT_FOUND, "쿠폰을 찾을 수 없습니다"),
    INVALID_DISCOUNT(HttpStatus.BAD_REQUEST, "할인율은 1에서 100 사이여야 합니다"),
    MEMBER_NOT_FOUND(HttpStatus.NOT_FOUND, "회원을 찾을 수 없습니다"),
    MEMBER_ALREADY_BLOCKED(HttpStatus.CONFLICT, "이미 차단한 회원입니다"),
    PRODUCT_NOT_FOUND(HttpStatus.NOT_FOUND, "상품을 찾을 수 없습니다"),
    PRODUCT_ALREADY_SOLD_OUT(HttpStatus.CONFLICT, "이미 품절인 상품입니다"),
    INVALID_PRICE(HttpStatus.BAD_REQUEST, "가격은 0보다 커야 합니다");

    private final HttpStatus status;
    private final String message;

    ErrorCode(HttpStatus status, String message) {
        this.status = status;
        this.message = message;
    }

    public HttpStatus status() {
        return status;
    }

    public String message() {
        return message;
    }
}
