package com.acme.shop.product;

import com.acme.shop.common.ApiResponse;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/products")
public class ProductController {

    private final ProductService products;

    public ProductController(ProductService products) {
        this.products = products;
    }

    @GetMapping("/{id}")
    public ApiResponse<Product> get(@PathVariable Long id) {
        return ApiResponse.ok(products.get(id));
    }

    @PutMapping("/{id}/price")
    public ApiResponse<Product> changePrice(@PathVariable Long id, @RequestParam int value) {
        return ApiResponse.ok(products.changePrice(id, value));
    }
}
