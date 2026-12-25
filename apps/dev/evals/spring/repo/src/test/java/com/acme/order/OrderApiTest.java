package com.acme.order;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest
@AutoConfigureMockMvc
class OrderApiTest {

    @Autowired
    MockMvc mvc;
    @Autowired
    JdbcTemplate db;

    @BeforeEach
    void seed() {
        db.update("DELETE FROM order_item");
        db.update("DELETE FROM orders");
        db.update("DELETE FROM product");
        db.update("INSERT INTO product VALUES (1, '연필', 10)");
        db.update("INSERT INTO orders VALUES (100, '김하나', 'PAID', TIMESTAMP '2026-01-02 10:00:00')");
        db.update("INSERT INTO order_item VALUES (100, 1, 1)");
    }

    @Test
    void 주문을_조회한다() throws Exception {
        mvc.perform(get("/orders/100")).andExpect(status().isOk()).andExpect(jsonPath("$.customer").value("김하나"));
    }

    @Test
    void 없는_주문은_404() throws Exception {
        mvc.perform(get("/orders/1")).andExpect(status().isNotFound());
    }

    @Test
    void 주문을_취소한다() throws Exception {
        mvc.perform(post("/orders/100/cancel")).andExpect(status().isOk()).andExpect(jsonPath("$.status").value("CANCELLED"));
    }
}
