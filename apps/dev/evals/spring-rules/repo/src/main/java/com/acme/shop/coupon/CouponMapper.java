package com.acme.shop.coupon;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

@Mapper
public interface CouponMapper {

    Coupon findById(Long id);

    List<Coupon> search(@Param("pattern") String pattern);

    int updateDiscount(@Param("id") Long id, @Param("discount") int discount);

    int delete(@Param("id") Long id, @Param("now") LocalDateTime now);
}
