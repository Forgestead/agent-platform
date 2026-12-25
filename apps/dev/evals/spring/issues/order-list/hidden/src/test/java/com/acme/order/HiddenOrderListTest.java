package com.acme.order;

import static org.hamcrest.Matchers.contains;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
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
class HiddenOrderListTest {

    @Autowired
    MockMvc mvc;
    @Autowired
    JdbcTemplate db;

    @BeforeEach
    void seed() {
        db.update("DELETE FROM order_item");
        db.update("DELETE FROM orders");
        db.update("DELETE FROM product");
        insert(1, "PAID", "2026-01-01 00:00:00");
        insert(2, "SHIPPED", "2026-01-02 00:00:00");
        insert(3, "PAID", "2026-01-02 00:00:00");
        insert(4, "CANCELLED", "2026-01-03 00:00:00");
        insert(5, "PAID", "2026-01-03 12:00:00");
    }

    private void insert(int id, String status, String at) {
        db.update("INSERT INTO orders VALUES (?, ?, ?, CAST(? AS TIMESTAMP))", id, "고객" + id, status, at);
    }

    @Test
    void 기본값은_최근_것부터_20개() throws Exception {
        mvc.perform(get("/orders"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[*].id").value(contains(5, 4, 3, 2, 1)))
                .andExpect(jsonPath("$.items[0].customer").value("고객5"))
                .andExpect(jsonPath("$.items[0].status").value("PAID"))
                .andExpect(jsonPath("$.items[0].createdAt").value("2026-01-03T12:00:00"))
                .andExpect(jsonPath("$.total").value(5))
                .andExpect(jsonPath("$.page").value(0))
                .andExpect(jsonPath("$.size").value(20));
    }

    @Test
    void 상태로_거른다() throws Exception {
        mvc.perform(get("/orders?status=PAID"))
                .andExpect(jsonPath("$.items[*].id").value(contains(5, 3, 1)))
                .andExpect(jsonPath("$.total").value(3));
    }

    @Test
    void 기간은_시작을_포함하고_끝을_뺀다() throws Exception {
        mvc.perform(get("/orders?from=2026-01-02T00:00:00&to=2026-01-03T00:00:00"))
                .andExpect(jsonPath("$.items[*].id").value(contains(3, 2)))
                .andExpect(jsonPath("$.total").value(2));
        mvc.perform(get("/orders?from=2026-01-03T00:00:00")).andExpect(jsonPath("$.items[*].id").value(contains(5, 4)));
        mvc.perform(get("/orders?to=2026-01-02T00:00:00")).andExpect(jsonPath("$.items[*].id").value(contains(1)));
    }

    @Test
    void 쪽을_나눠도_전체_개수는_그대로다() throws Exception {
        mvc.perform(get("/orders?page=1&size=2"))
                .andExpect(jsonPath("$.items[*].id").value(contains(3, 2)))
                .andExpect(jsonPath("$.total").value(5))
                .andExpect(jsonPath("$.page").value(1))
                .andExpect(jsonPath("$.size").value(2));
        mvc.perform(get("/orders?page=9&size=2&status=PAID"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items").isEmpty())
                .andExpect(jsonPath("$.total").value(3));
    }

    @Test
    void 틀린_값은_400() throws Exception {
        for (String query : new String[] {"page=-1", "size=0", "size=101", "size=x", "status=NOPE", "from=yesterday"}) {
            mvc.perform(get("/orders?" + query)).andExpect(status().isBadRequest());
        }
        mvc.perform(get("/orders?size=100")).andExpect(status().isOk());
    }

    @Test
    void 하나_조회는_그대로다() throws Exception {
        mvc.perform(get("/orders/3")).andExpect(jsonPath("$.customer").value("고객3"));
        mvc.perform(get("/orders/99")).andExpect(status().isNotFound());
    }
}
