package com.acme.shop.product;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

@Mapper
public interface ProductMapper {

    Product findById(Long id);

    int updatePrice(@Param("id") Long id, @Param("price") int price, @Param("now") LocalDateTime now);

    List<Product> search(@Param("pattern") String pattern);

    int updateStatus(@Param("id") Long id, @Param("status") String status, @Param("now") LocalDateTime now);
}
