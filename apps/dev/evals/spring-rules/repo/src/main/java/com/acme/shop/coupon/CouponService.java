package com.acme.shop.coupon;

import com.acme.shop.audit.AuditService;
import com.acme.shop.common.BusinessException;
import com.acme.shop.common.ErrorCode;
import com.acme.shop.common.SqlText;
import java.time.Clock;
import java.time.LocalDateTime;
import java.util.List;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class CouponService {

    private final CouponMapper coupons;
    private final AuditService audit;
    private final Clock clock;

    public CouponService(CouponMapper coupons, AuditService audit, Clock clock) {
        this.coupons = coupons;
        this.audit = audit;
        this.clock = clock;
    }

    public Coupon get(Long id) {
        Coupon coupon = coupons.findById(id);
        if (coupon == null) {
            throw new BusinessException(ErrorCode.COUPON_NOT_FOUND);
        }
        return coupon;
    }

    public List<Coupon> search(String keyword) {
        return coupons.search(SqlText.contains(keyword));
    }

    @Transactional
    public Coupon changeDiscount(Long id, int discount) {
        if (discount < 1 || discount > 100) {
            throw new BusinessException(ErrorCode.INVALID_DISCOUNT);
        }
        get(id);
        coupons.updateDiscount(id, discount);
        audit.record("COUPON_DISCOUNT", id);
        return get(id);
    }

    @Transactional
    public void delete(Long id) {
        if (coupons.delete(id, LocalDateTime.now(clock)) == 0) {
            throw new BusinessException(ErrorCode.COUPON_NOT_FOUND);
        }
        audit.record("COUPON_DELETE", id);
    }
}
