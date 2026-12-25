package com.acme.order;

import java.util.List;

public record OrderPage(List<Order> items, long total, int page, int size) {
}
