package com.acme.order;

import java.util.List;
import java.util.SortedMap;
import java.util.TreeMap;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class OrderService {

    private static final int MAX_QUANTITY = 1000;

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

    @Transactional
    public OrderItems changeItems(Long id, OrderItems request) {
        SortedMap<Long, Integer> wanted = merge(request.items());
        Order order = orders.findByIdForUpdate(id);
        if (order == null) {
            throw new NotFoundException("주문을 찾을 수 없습니다: " + id);
        }
        if (order.status() != OrderStatus.PAID) {
            throw new ConflictException("결제만 된 주문의 상품만 바꿀 수 있습니다: " + id);
        }
        for (Long product : wanted.keySet()) {
            if (products.findStock(product) == null) {
                throw new IllegalArgumentException("없는 상품입니다: " + product);
            }
        }

        SortedMap<Long, Integer> added = new TreeMap<>(wanted);
        for (OrderItem item : orders.findItems(id)) {
            added.merge(item.productId(), -item.quantity(), Integer::sum);
        }
        // 상품 번호 순서로 잠가, 동시에 바꾸는 다른 주문과 서로 기다리지 않게 한다
        added.forEach(this::moveStock);

        orders.deleteItems(id);
        wanted.forEach((product, quantity) -> orders.insertItem(new OrderItem(id, product, quantity)));
        return new OrderItems(wanted.entrySet().stream().map(e -> new OrderItems.Line(e.getKey(), e.getValue())).toList());
    }

    private void moveStock(Long product, int added) {
        if (added > 0 && products.takeStock(product, added) == 0) {
            throw new ConflictException("재고가 모자랍니다: " + product);
        }
        if (added < 0) {
            products.addStock(product, -added);
        }
    }

    private static SortedMap<Long, Integer> merge(List<OrderItems.Line> lines) {
        if (lines == null || lines.isEmpty()) {
            throw new IllegalArgumentException("상품이 하나는 있어야 합니다");
        }
        SortedMap<Long, Integer> merged = new TreeMap<>();
        for (OrderItems.Line line : lines) {
            if (line == null || line.productId() == null || line.quantity() == null || line.quantity() < 1) {
                throw new IllegalArgumentException("상품 번호와 1 이상의 수량이 있어야 합니다");
            }
            int before = merged.getOrDefault(line.productId(), 0);
            if (line.quantity() > MAX_QUANTITY - before) {
                throw new IllegalArgumentException("한 상품은 " + MAX_QUANTITY + "개까지입니다: " + line.productId());
            }
            merged.put(line.productId(), before + line.quantity());
        }
        return merged;
    }
}
