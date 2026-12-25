package com.acme.order;

import static org.assertj.core.api.Assertions.assertThat;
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
class HiddenCancelTest {

    @Autowired
    MockMvc mvc;
    @Autowired
    JdbcTemplate db;

    @BeforeEach
    void seed() {
        db.update("DELETE FROM order_item");
        db.update("DELETE FROM orders");
        db.update("DELETE FROM product");
        db.update("INSERT INTO product VALUES (1, '연필', 10), (2, '공책', 20)");
        insert(100, "PAID", 1, 3);
        db.update("INSERT INTO order_item VALUES (100, 2, 5)");
        insert(101, "SHIPPED", 1, 2);
        insert(102, "PAID", 1, 4);
        db.update("INSERT INTO order_item VALUES (102, 9, 1)");
    }

    private void insert(int id, String status, int product, int quantity) {
        db.update("INSERT INTO orders VALUES (?, '고객', ?, TIMESTAMP '2026-01-02 10:00:00')", id, status);
        db.update("INSERT INTO order_item VALUES (?, ?, ?)", id, product, quantity);
    }

    private int stock(int product) {
        return db.queryForObject("SELECT stock FROM product WHERE id = ?", Integer.class, product);
    }

    private String statusOf(int order) {
        return db.queryForObject("SELECT status FROM orders WHERE id = ?", String.class, order);
    }

    @Test
    void 주문한_수량만큼_돌아온다() throws Exception {
        mvc.perform(post("/orders/100/cancel")).andExpect(status().isOk()).andExpect(jsonPath("$.status").value("CANCELLED"));
        assertThat(stock(1)).isEqualTo(13);
        assertThat(stock(2)).isEqualTo(25);
        mvc.perform(get("/orders/100")).andExpect(jsonPath("$.status").value("CANCELLED"));
    }

    @Test
    void 두_번_취소하면_409이고_재고는_그대로다() throws Exception {
        mvc.perform(post("/orders/100/cancel")).andExpect(status().isOk());
        mvc.perform(post("/orders/100/cancel")).andExpect(status().isConflict());
        assertThat(stock(1)).isEqualTo(13);
        assertThat(stock(2)).isEqualTo(25);
    }

    @Test
    void 배송을_시작한_주문은_취소하지_못한다() throws Exception {
        mvc.perform(post("/orders/101/cancel")).andExpect(status().isConflict());
        assertThat(statusOf(101)).isEqualTo("SHIPPED");
        assertThat(stock(1)).isEqualTo(10);
    }

    @Test
    void 지워진_상품이_있으면_아무것도_바뀌지_않는다() throws Exception {
        mvc.perform(post("/orders/102/cancel")).andExpect(status().isConflict());
        assertThat(statusOf(102)).isEqualTo("PAID");
        assertThat(stock(1)).isEqualTo(10);
    }

    @Test
    void 없는_주문은_404() throws Exception {
        mvc.perform(post("/orders/1/cancel")).andExpect(status().isNotFound());
    }
}
