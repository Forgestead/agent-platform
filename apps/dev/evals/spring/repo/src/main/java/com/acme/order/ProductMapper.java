package com.acme.order;

import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

@Mapper
public interface ProductMapper {

    Integer findStock(Long id);

    int addStock(@Param("id") Long id, @Param("quantity") int quantity);
}
