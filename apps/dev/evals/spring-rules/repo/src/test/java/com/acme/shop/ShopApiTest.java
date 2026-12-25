package com.acme.shop;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.contains;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest
@AutoConfigureMockMvc
class ShopApiTest {

    static final LocalDateTime NOW = LocalDateTime.of(2026, 3, 4, 5, 6, 7);

    @TestConfiguration
    static class FixedTime {
        @Bean
        @Primary
        Clock fixedClock() {
            ZoneId zone = ZoneId.systemDefault();
            Instant at = NOW.atZone(zone).toInstant();
            return Clock.fixed(at, zone);
        }
    }

    @Autowired
    MockMvc mvc;
    @Autowired
    JdbcTemplate db;

    @BeforeEach
    void seed() {
        for (String table : List.of("coupon", "member", "product", "notice", "audit_log")) {
            db.update("DELETE FROM " + table);
        }
        db.update("INSERT INTO coupon VALUES (1, '봄 10%', 10, ?, NULL), (2, '봄맞이', 5, ?, NULL)", NOW, NOW);
        db.update("INSERT INTO member VALUES (1, '김하나', 'one@example.com', 'ACTIVE', NULL)");
        db.update("INSERT INTO product VALUES (1, '연필', 500, 'ON_SALE', ?, NULL)", NOW);
        db.update("INSERT INTO notice VALUES (1, '점검', '새벽 점검', ?, NULL)", NOW);
    }

    List<String> audits(long id) {
        return db.queryForList("SELECT action FROM audit_log WHERE target_id = ?", String.class, id);
    }

    @Test
    void 쿠폰을_찾고_삭제한다() throws Exception {
        mvc.perform(get("/coupons").param("keyword", "0%")).andExpect(jsonPath("$.data[*].id").value(contains(1)));
        mvc.perform(delete("/coupons/1")).andExpect(status().isOk()).andExpect(jsonPath("$.success").value(true));
        mvc.perform(get("/coupons/1")).andExpect(status().isNotFound()).andExpect(jsonPath("$.error.code").value("COUPON_NOT_FOUND"));
        assertThat(db.queryForObject("SELECT deleted_at FROM coupon WHERE id = 1", Timestamp.class).toLocalDateTime()).isEqualTo(NOW);
        assertThat(audits(1)).containsExactly("COUPON_DELETE");
    }

    @Test
    void 회원을_차단한다() throws Exception {
        mvc.perform(post("/members/1/block")).andExpect(jsonPath("$.data.status").value("BLOCKED"));
        mvc.perform(post("/members/1/block")).andExpect(status().isConflict());
        assertThat(audits(1)).containsExactly("MEMBER_BLOCK");
    }

    @Test
    void 상품의_가격을_바꾼다() throws Exception {
        mvc.perform(put("/products/1/price").param("value", "700")).andExpect(jsonPath("$.data.price").value(700));
        assertThat(audits(1)).containsExactly("PRODUCT_PRICE");
    }

    @Test
    void 공지를_본다() throws Exception {
        mvc.perform(get("/notices")).andExpect(jsonPath("$[0].title").value("점검"));
        mvc.perform(get("/notices/9")).andExpect(status().isNotFound());
    }
}
