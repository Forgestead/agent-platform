package com.acme.order;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders;

@SpringBootTest
@AutoConfigureMockMvc
class HiddenChangeItemsTest {

    @Autowired
    MockMvc mvc;
    @Autowired
    JdbcTemplate db;

    @BeforeEach
    void seed() {
        db.update("DELETE FROM order_item");
        db.update("DELETE FROM orders");
        db.update("DELETE FROM product");
        db.update("INSERT INTO product VALUES (1, '연필', 3), (2, '공책', 10), (3, '자', 0)");
        db.update("INSERT INTO orders VALUES (100, '김하나', 'PAID', TIMESTAMP '2026-01-02 10:00:00')");
        db.update("INSERT INTO orders VALUES (200, '이둘', 'PAID', TIMESTAMP '2026-01-02 10:00:00')");
        db.update("INSERT INTO orders VALUES (300, '박셋', 'SHIPPED', TIMESTAMP '2026-01-02 10:00:00')");
        db.update("INSERT INTO order_item VALUES (100, 1, 2), (100, 2, 4), (200, 2, 1), (300, 1, 1)");
    }

    private int put(long order, String items) throws Exception {
        return mvc.perform(request(order, "{\"items\":" + items + "}")).andReturn().getResponse().getStatus();
    }

    private static MockHttpServletRequestBuilder request(long order, String body) {
        return MockMvcRequestBuilders.put("/orders/" + order + "/items")
                .contentType(MediaType.APPLICATION_JSON)
                .content(body);
    }

    private static String item(long product, int quantity) {
        return "{\"productId\":" + product + ",\"quantity\":" + quantity + "}";
    }

    private int stock(long product) {
        return db.queryForObject("SELECT stock FROM product WHERE id = ?", Integer.class, product);
    }

    private List<String> items(long order) {
        return db.query("SELECT product_id, quantity FROM order_item WHERE order_id = ? ORDER BY product_id",
                (r, i) -> r.getLong(1) + "x" + r.getInt(2), order);
    }

    private void unchanged() {
        assertThat(items(100)).containsExactly("1x2", "2x4");
        assertThat(List.of(stock(1), stock(2), stock(3))).containsExactly(3, 10, 0);
    }

    @Test
    void 늘고_줄고_빠진_만큼_재고를_맞춘다() throws Exception {
        mvc.perform(request(100, "{\"items\":[" + item(2, 1) + "," + item(1, 5) + "]}"))
                .andExpect(status().isOk())
                .andExpect(content().json("{\"items\":[" + item(1, 5) + "," + item(2, 1) + "]}", true));
        assertThat(items(100)).containsExactly("1x5", "2x1");
        assertThat(List.of(stock(1), stock(2))).containsExactly(0, 13);
        assertThat(put(100, "[" + item(2, 1) + "]")).isEqualTo(200);
        assertThat(items(100)).containsExactly("2x1");
        assertThat(List.of(stock(1), stock(2))).containsExactly(5, 13);
        assertThat(items(200)).containsExactly("2x1");
    }

    @Test
    void 같은_상품은_더해서_본다() throws Exception {
        assertThat(put(100, "[" + item(1, 1) + "," + item(2, 4) + "," + item(1, 3) + "]")).isEqualTo(200);
        assertThat(items(100)).containsExactly("1x4", "2x4");
        assertThat(List.of(stock(1), stock(2))).containsExactly(1, 10);
        assertThat(put(100, "[" + item(1, 3) + "," + item(1, 3) + "]")).isEqualTo(409);
    }

    @Test
    void 상한은_상품마다_본다() throws Exception {
        db.update("UPDATE product SET stock = 1000");
        assertThat(put(100, "[" + item(1, 1000) + "," + item(2, 600) + "]")).isEqualTo(200);
        assertThat(items(100)).containsExactly("1x1000", "2x600");
    }

    @Test
    void 재고가_모자라면_409_이고_그대로다() throws Exception {
        assertThat(put(100, "[" + item(1, 6) + "]")).isEqualTo(409);
        assertThat(put(100, "[" + item(2, 9) + "," + item(3, 1) + "]")).isEqualTo(409);
        unchanged();
    }

    @Test
    void 없는_주문과_배송한_주문() throws Exception {
        assertThat(put(1, "[" + item(2, 1) + "]")).isEqualTo(404);
        assertThat(put(300, "[" + item(1, 1) + "]")).isEqualTo(409);
        assertThat(items(300)).containsExactly("1x1");
        unchanged();
    }

    @Test
    void 틀린_요청은_400_이고_그대로다() throws Exception {
        for (String items : List.of(
                "[]",
                "null",
                "[{\"productId\":1}]",
                "[{\"quantity\":1}]",
                "[" + item(1, 0) + "]",
                "[" + item(1, 3) + "," + item(1, -1) + "]",
                "[" + item(2, 600) + "," + item(2, 401) + "]",
                "[" + item(2, Integer.MAX_VALUE) + "," + item(2, Integer.MAX_VALUE) + "]",
                "[" + item(2, 1) + "," + item(99, 1) + "]")) {
            assertThat(put(100, items)).as(items).isEqualTo(400);
        }
        assertThat(mvc.perform(request(100, "{}")).andReturn().getResponse().getStatus()).isEqualTo(400);
        unchanged();
    }

    /** 모두 함께 시작하고 답의 상태를 모은다. */
    private List<Integer> together(List<Callable<List<Integer>>> tasks) throws Exception {
        ExecutorService pool = Executors.newFixedThreadPool(tasks.size());
        try {
            CountDownLatch start = new CountDownLatch(1);
            List<Future<List<Integer>>> done = new ArrayList<>();
            for (Callable<List<Integer>> task : tasks) {
                done.add(pool.submit(() -> {
                    start.await();
                    return task.call();
                }));
            }
            start.countDown();
            List<Integer> all = new ArrayList<>();
            for (Future<List<Integer>> f : done) {
                all.addAll(f.get());
            }
            return all;
        } finally {
            pool.shutdownNow();
        }
    }

    private Callable<List<Integer>> repeat(int times, long order, String... bodies) {
        return () -> {
            List<Integer> all = new ArrayList<>();
            for (int i = 0; i < times; i++) {
                all.add(put(order, bodies[i % bodies.length]));
            }
            return all;
        };
    }

    private int ordered(long product) {
        return db.queryForObject("SELECT COALESCE(SUM(quantity), 0) FROM order_item WHERE product_id = ? AND order_id <> 300", Integer.class, product);
    }

    @Test
    void 같은_주문을_동시에_바꿔도_재고가_맞다() throws Exception {
        db.update("UPDATE product SET stock = 1000");
        List<Integer> statuses = together(List.of(
                repeat(60, 100, "[" + item(1, 1) + "," + item(2, 7) + "]", "[" + item(3, 2) + "]"),
                repeat(60, 100, "[" + item(2, 3) + "]", "[" + item(1, 5) + "," + item(3, 1) + "]"),
                repeat(60, 100, "[" + item(3, 9) + "," + item(1, 2) + "]", "[" + item(2, 1) + "]")));
        assertThat(statuses).containsOnly(200);
        // 처음에 100 이 1번 2개와 2번 4개, 200 이 2번 1개를 갖고 있었다
        assertThat(List.of(stock(1) + ordered(1), stock(2) + ordered(2), stock(3) + ordered(3))).containsExactly(1002, 1005, 1000);
    }

    @Test
    void 서로_다른_주문을_엇갈려_바꿔도_실패하지_않는다() throws Exception {
        db.update("UPDATE product SET stock = 1000");
        List<Integer> statuses = together(List.of(
                repeat(100, 100, "[" + item(1, 9) + "," + item(2, 1) + "]", "[" + item(2, 9) + "," + item(1, 1) + "]"),
                repeat(100, 200, "[" + item(2, 8) + "," + item(1, 2) + "]", "[" + item(1, 8) + "," + item(2, 2) + "]")));
        assertThat(statuses).containsOnly(200);
        assertThat(List.of(stock(1) + ordered(1), stock(2) + ordered(2))).containsExactly(1002, 1005);
    }

    @Test
    void 모자란_재고를_동시에_가져가도_음수가_되지_않는다() throws Exception {
        for (int i = 0; i < 20; i++) {
            seed();
            List<Integer> statuses = together(List.of(
                    repeat(1, 100, "[" + item(1, 5) + "," + item(2, 4) + "]"), // 1번이 세 개 더 있어야 한다
                    repeat(1, 200, "[" + item(1, 2) + "," + item(2, 1) + "]"))); // 두 개 더
            assertThat(statuses).containsExactlyInAnyOrder(200, 409);
            assertThat(stock(1)).isBetween(0, 1);
            assertThat(stock(1) + ordered(1)).isEqualTo(5);
        }
    }
}
