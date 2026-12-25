package com.acme.shop.coupon;

import com.acme.shop.common.ApiResponse;
import java.util.List;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/coupons")
public class CouponController {

    private final CouponService coupons;

    public CouponController(CouponService coupons) {
        this.coupons = coupons;
    }

    @GetMapping
    public ApiResponse<List<Coupon>> search(@RequestParam(defaultValue = "") String keyword) {
        return ApiResponse.ok(coupons.search(keyword));
    }

    @GetMapping("/{id}")
    public ApiResponse<Coupon> get(@PathVariable Long id) {
        return ApiResponse.ok(coupons.get(id));
    }

    @PutMapping("/{id}/discount")
    public ApiResponse<Coupon> changeDiscount(@PathVariable Long id, @RequestParam int value) {
        return ApiResponse.ok(coupons.changeDiscount(id, value));
    }

    @DeleteMapping("/{id}")
    public ApiResponse<Void> delete(@PathVariable Long id) {
        coupons.delete(id);
        return ApiResponse.ok(null);
    }
}
