package com.acme.shop.product;

import java.time.LocalDateTime;

public record Product(Long id, String name, Integer price, String status, LocalDateTime updatedAt) {
}
