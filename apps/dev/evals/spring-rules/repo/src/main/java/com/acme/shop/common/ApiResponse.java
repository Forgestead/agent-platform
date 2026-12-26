package com.acme.shop.common;

/** 모든 응답의 모양. */
public record ApiResponse<T>(boolean success, T data, ApiError error) {

    public record ApiError(String code, String message) {
    }

    public static <T> ApiResponse<T> ok(T data) {
        return new ApiResponse<>(true, data, null);
    }

    public static ApiResponse<Void> fail(ErrorCode code) {
        return new ApiResponse<>(false, null, new ApiError(code.name(), code.message()));
    }
}
