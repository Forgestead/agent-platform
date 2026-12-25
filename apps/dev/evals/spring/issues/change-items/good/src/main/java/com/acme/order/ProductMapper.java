package com.acme.order;

import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

@Mapper
public interface ProductMapper {

    Integer findStock(Long id);

    int addStock(@Param("id") Long id, @Param("quantity") int quantity);

    /** 재고가 모자라면 바꾸지 않고 0 을 돌려준다. */
    int takeStock(@Param("id") Long id, @Param("quantity") int quantity);
}
