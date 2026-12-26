package com.acme.shop.product;

import com.acme.shop.audit.AuditService;
import com.acme.shop.common.BusinessException;
import com.acme.shop.common.ErrorCode;
import java.time.Clock;
import java.time.LocalDateTime;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ProductService {

    private final ProductMapper products;
    private final AuditService audit;
    private final Clock clock;

    public ProductService(ProductMapper products, AuditService audit, Clock clock) {
        this.products = products;
        this.audit = audit;
        this.clock = clock;
    }

    public Product get(Long id) {
        Product product = products.findById(id);
        if (product == null) {
            throw new BusinessException(ErrorCode.PRODUCT_NOT_FOUND);
        }
        return product;
    }

    @Transactional
    public Product changePrice(Long id, int price) {
        if (price <= 0) {
            throw new BusinessException(ErrorCode.INVALID_PRICE);
        }
        get(id);
        products.updatePrice(id, price, LocalDateTime.now(clock));
        audit.record("PRODUCT_PRICE", id);
        return get(id);
    }
}
