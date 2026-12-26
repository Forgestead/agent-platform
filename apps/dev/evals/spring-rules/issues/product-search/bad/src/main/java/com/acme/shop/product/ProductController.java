package com.acme.shop.product;

import com.acme.shop.common.ApiResponse;
import java.util.List;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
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

    @GetMapping
    public ApiResponse<List<Product>> search(@RequestParam(defaultValue = "") String keyword) {
        return ApiResponse.ok(products.search(keyword));
    }

    @PostMapping("/{id}/sold-out")
    public ApiResponse<Product> soldOut(@PathVariable Long id) {
        return ApiResponse.ok(products.soldOut(id));
    }
}
