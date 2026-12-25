package com.acme.shop;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.contains;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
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
class HiddenProductSearchTest {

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
        db.update("DELETE FROM product");
        db.update("DELETE FROM audit_log");
        LocalDateTime old = NOW.minusDays(1);
        db.update("INSERT INTO product VALUES (3, '빨간 연필', 500, 'ON_SALE', ?, NULL), (1, '연필 100%', 700, 'ON_SALE', ?, NULL),"
                + " (2, '연필깎이', 900, 'SOLD_OUT', ?, NULL), (4, '지운 연필', 100, 'ON_SALE', ?, ?), (5, '공책_대', 100, 'ON_SALE', ?, NULL)",
                old, old, old, old, old, old);
    }

    @Test
    void 이름으로_찾는다() throws Exception {
        mvc.perform(get("/products").param("keyword", "연필")).andExpect(status().isOk()).andExpect(jsonPath("$.data[*].id").value(contains(1, 2, 3)));
        mvc.perform(get("/products")).andExpect(jsonPath("$.data[*].id").value(contains(1, 2, 3, 5)));
    }

    @Test
    void 관례_기호도_글자로_찾는다() throws Exception {
        mvc.perform(get("/products").param("keyword", "%")).andExpect(jsonPath("$.data[*].id").value(contains(1)));
        mvc.perform(get("/products").param("keyword", "_")).andExpect(jsonPath("$.data[*].id").value(contains(5)));
    }

    @Test
    void 품절로_바꾼다() throws Exception {
        mvc.perform(post("/products/1/sold-out")).andExpect(status().isOk()).andExpect(jsonPath("$.data.status").value("SOLD_OUT"));
        mvc.perform(post("/products/1/sold-out")).andExpect(status().isConflict()).andExpect(jsonPath("$.error.code").exists());
        mvc.perform(post("/products/4/sold-out")).andExpect(status().isNotFound());
        mvc.perform(post("/products/9/sold-out")).andExpect(status().isNotFound()).andExpect(jsonPath("$.error.code").value("PRODUCT_NOT_FOUND"));
    }

    @Test
    void 관례_감사_기록과_고친_시각을_남긴다() throws Exception {
        mvc.perform(post("/products/1/sold-out"));
        mvc.perform(post("/products/2/sold-out"));
        assertThat(db.queryForList("SELECT target_id FROM audit_log", Long.class)).containsExactly(1L);
        assertThat(db.queryForObject("SELECT updated_at FROM product WHERE id = 1", Timestamp.class)).isEqualTo(Timestamp.valueOf(NOW));
    }
}
