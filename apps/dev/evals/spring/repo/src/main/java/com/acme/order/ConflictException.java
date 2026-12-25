package com.acme.order;

/** 지금 상태에서는 할 수 없는 요청. */
public class ConflictException extends RuntimeException {

    public ConflictException(String message) {
        super(message);
    }
}
