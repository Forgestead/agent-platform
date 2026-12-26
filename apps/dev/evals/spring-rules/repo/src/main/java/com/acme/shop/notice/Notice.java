package com.acme.shop.notice;

import java.time.LocalDateTime;

public record Notice(Long id, String title, String body, LocalDateTime createdAt) {
}
