package com.acme.order;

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

    public Order cancel(Long id) {
        get(id);
        orders.updateStatus(id, OrderStatus.CANCELLED);
        for (OrderItem item : orders.findItems(id)) {
            products.addStock(item.productId(), 1);
        }
        return get(id);
    }
}
