package com.acme.order;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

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

    @Transactional
    public Order cancel(Long id) {
        Order order = get(id);
        if (order.status() != OrderStatus.PAID) {
            throw new ConflictException("취소할 수 없는 주문입니다: " + id);
        }
        orders.updateStatus(id, OrderStatus.CANCELLED);
        for (OrderItem item : orders.findItems(id)) {
            if (products.addStock(item.productId(), item.quantity()) == 0) {
                throw new ConflictException("재고를 되돌릴 수 없는 상품이 있습니다: " + item.productId());
            }
        }
        return get(id);
    }
}
