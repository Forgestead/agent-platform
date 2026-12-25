package com.acme.order;

public record OrderItem(Long orderId, Long productId, Integer quantity) {
}
