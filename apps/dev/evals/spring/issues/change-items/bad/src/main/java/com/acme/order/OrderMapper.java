package com.acme.order;

import java.util.List;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

@Mapper
public interface OrderMapper {

    Order findById(Long id);

    /** 트랜잭션이 끝날 때까지 그 주문을 잠근다. */
    Order findByIdForUpdate(Long id);

    List<OrderItem> findItems(Long orderId);

    int updateStatus(@Param("id") Long id, @Param("status") OrderStatus status);

    int deleteItems(Long orderId);

    int insertItem(OrderItem item);
}
