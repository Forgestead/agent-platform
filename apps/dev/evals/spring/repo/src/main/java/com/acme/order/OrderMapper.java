package com.acme.order;

import java.util.List;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

@Mapper
public interface OrderMapper {

    Order findById(Long id);

    List<OrderItem> findItems(Long orderId);

    int updateStatus(@Param("id") Long id, @Param("status") OrderStatus status);
}
