package com.acme.order;

import java.time.LocalDateTime;

public record Order(Long id, String customer, OrderStatus status, LocalDateTime createdAt) {
}
