package com.acme.shop.coupon;

import java.time.LocalDateTime;

public record Coupon(Long id, String name, Integer discount, LocalDateTime createdAt) {
}
