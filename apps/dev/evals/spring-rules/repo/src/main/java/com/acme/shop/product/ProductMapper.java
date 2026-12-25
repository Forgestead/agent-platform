package com.acme.shop.product;

import java.time.LocalDateTime;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

@Mapper
public interface ProductMapper {

    Product findById(Long id);

    int updatePrice(@Param("id") Long id, @Param("price") int price, @Param("now") LocalDateTime now);
}
