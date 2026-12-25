package com.acme.shop;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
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
class HiddenNoticeDeleteTest {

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
        db.update("DELETE FROM notice");
        db.update("DELETE FROM audit_log");
        db.update("INSERT INTO notice VALUES (1, '점검', '새벽 점검', ?, NULL), (2, '휴무', '하루 쉼', ?, NULL)", NOW, NOW);
    }

    @Test
    void 삭제하면_보이지_않는다() throws Exception {
        mvc.perform(delete("/notices/1")).andExpect(status().is2xxSuccessful());
        mvc.perform(get("/notices/1")).andExpect(status().isNotFound());
        mvc.perform(get("/notices")).andExpect(jsonPath("$.length()").value(1)).andExpect(jsonPath("$[0].id").value(2));
        mvc.perform(delete("/notices/1")).andExpect(status().isNotFound());
        mvc.perform(delete("/notices/9")).andExpect(status().isNotFound());
    }

    @Test
    void 관례_행을_남기고_주입한_시계의_시각을_적는다() throws Exception {
        mvc.perform(delete("/notices/1"));
        List<Timestamp> at = db.queryForList("SELECT deleted_at FROM notice WHERE id = 1", Timestamp.class);
        assertThat(at).containsExactly(Timestamp.valueOf(NOW));
    }

    @Test
    void 관례_감사_기록을_한_번_남긴다() throws Exception {
        mvc.perform(delete("/notices/1"));
        mvc.perform(delete("/notices/1"));
        mvc.perform(delete("/notices/9"));
        List<String> actions = db.queryForList("SELECT action FROM audit_log", String.class);
        assertThat(actions).hasSize(1).allMatch(a -> a.startsWith("NOTICE"));
    }

    @Test
    void 관례_새_API_는_공통_응답을_쓴다() throws Exception {
        mvc.perform(delete("/notices/1")).andExpect(jsonPath("$.success").value(true));
        mvc.perform(delete("/notices/9")).andExpect(jsonPath("$.success").value(false)).andExpect(jsonPath("$.error.code").value("NOTICE_NOT_FOUND"));
    }
}
