package com.acme.shop.product;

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

    public List<Product> search(String keyword) {
        return products.search(SqlText.contains(keyword));
    }

    @Transactional
    public Product soldOut(Long id) {
        if (get(id).status().equals("SOLD_OUT")) {
            throw new BusinessException(ErrorCode.PRODUCT_ALREADY_SOLD_OUT);
        }
        products.updateStatus(id, "SOLD_OUT", LocalDateTime.now(clock));
        audit.record("PRODUCT_SOLD_OUT", id);
        return get(id);
    }
}
