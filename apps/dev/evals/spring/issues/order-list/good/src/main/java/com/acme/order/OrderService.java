package com.acme.order;

import java.time.LocalDateTime;
import java.util.List;
import org.springframework.stereotype.Service;

@Service
public class OrderService {

    private final OrderMapper orders;
    private final ProductMapper products;

    public OrderService(OrderMapper orders, ProductMapper products) {
        this.orders = orders;
        this.products = products;
    }

    public Order get(Long id) {
        Order order = orders.findById(id);
        if (order == null) {
            throw new NotFoundException("주문을 찾을 수 없습니다: " + id);
        }
        return order;
    }

    public OrderPage list(OrderStatus status, LocalDateTime from, LocalDateTime to, int page, int size) {
        if (page < 0 || size < 1 || size > 100) {
            throw new IllegalArgumentException("page 는 0 이상, size 는 1 이상 100 이하여야 합니다");
        }
        List<Order> items = orders.findPage(status, from, to, size, (long) page * size);
        return new OrderPage(items, orders.count(status, from, to), page, size);
    }

    public Order cancel(Long id) {
        get(id);
        orders.updateStatus(id, OrderStatus.CANCELLED);
        for (OrderItem item : orders.findItems(id)) {
            products.addStock(item.productId(), 1);
        }
        return get(id);
    }
}
