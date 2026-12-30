package com.snowrush;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.web.client.RestTemplate;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * 桌面旧版离线档案迁移：令牌与回环校验、幂等导入、旧密码 claim 后可用 BCrypt 登录、成绩/皮肤同批写入。
 */
@ActiveProfiles("test")
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
        "spring.datasource.url=jdbc:h2:mem:legacyimportdb;MODE=MySQL;DB_CLOSE_DELAY=-1",
        "snowrush.local-import.token=test-local-token"
})
class LocalImportControllerTest {

    private static final String TOKEN = "test-local-token";

    @LocalServerPort
    int port;

    @Autowired
    JdbcTemplate jdbc;

    private final RestTemplate rest = quietRest();

    private String url(String path) {
        return "http://localhost:" + port + path;
    }

    private HttpHeaders headers(String token) {
        HttpHeaders h = new HttpHeaders();
        if (token != null) h.set("X-Legacy-Token", token);
        return h;
    }

    private static RestTemplate quietRest() {
        RestTemplate t = new RestTemplate();
        t.setErrorHandler(new org.springframework.web.client.ResponseErrorHandler() {
            public boolean hasError(org.springframework.http.client.ClientHttpResponse r) { return false; }
            public void handleError(org.springframework.http.client.ClientHttpResponse r) {}
        });
        return t;
    }

    private static Map<String, Object> samplePayload() {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("users", List.of(Map.of(
                "username", "legacy_ace", "nickname", "老档案", "points", 65, "createdAt", "2026-12-24T07:36:09.795Z")));
        body.put("records", List.of(Map.of(
                "username", "legacy_ace", "track", "aurora", "mode", "sprint",
                "totalMs", 94584, "bestLapMs", 94584, "laps", 1,
                "topSpeedKph", 700, "boostCount", 7, "collisions", 11, "createdAt", "2026-12-24T07:37:58.064Z")));
        body.put("purchases", List.of(Map.of(
                "username", "legacy_ace", "skinId", "ship03", "pricePaid", 13, "createdAt", "2026-12-24T07:40:00.000Z")));
        return body;
    }

    @Test
    void legacyImportThenClaimThenLogin() {
        // 1) 令牌缺失或错误一律 403
        ResponseEntity<Map> noToken = rest.postForEntity(url("/api/internal/legacy/import"), new HttpEntity<>(samplePayload(), headers(null)), Map.class);
        assertEquals(403, noToken.getStatusCode().value());
        ResponseEntity<Map> badToken = rest.postForEntity(url("/api/internal/legacy/import"), new HttpEntity<>(samplePayload(), headers("wrong")), Map.class);
        assertEquals(403, badToken.getStatusCode().value());

        // 2) 首次导入：用户/成绩/皮肤各 1 条；再次导入完全幂等
        ResponseEntity<Map> first = rest.postForEntity(url("/api/internal/legacy/import"), new HttpEntity<>(samplePayload(), headers(TOKEN)), Map.class);
        assertEquals(200, first.getStatusCode().value());
        assertEquals(true, first.getBody().get("ok"));
        assertEquals(1, first.getBody().get("usersAdded"));
        assertEquals(1, first.getBody().get("recordsAdded"));
        assertEquals(1, first.getBody().get("skinsAdded"));
        ResponseEntity<Map> again = rest.postForEntity(url("/api/internal/legacy/import"), new HttpEntity<>(samplePayload(), headers(TOKEN)), Map.class);
        assertEquals(200, again.getStatusCode().value());
        assertEquals(0, again.getBody().get("usersAdded"));
        assertEquals(0, again.getBody().get("recordsAdded"));
        assertEquals(0, again.getBody().get("skinsAdded"));

        // 3) 认领前旧账号无法登录（占位哈希），管理员列表已能看到该用户
        ResponseEntity<Map> before = rest.postForEntity(url("/api/auth/login"),
                Map.of("username", "legacy_ace", "password", "legacy123"), Map.class);
        assertEquals(401, before.getStatusCode().value());
        Long userId = jdbc.queryForObject("SELECT id FROM `user` WHERE username = 'legacy_ace'", Long.class);
        assertNotNull(userId);
        assertEquals("老档案", jdbc.queryForObject("SELECT nickname FROM `user` WHERE id = ?", String.class, userId));
        assertEquals(65, jdbc.queryForObject("SELECT points FROM `user` WHERE id = ?", Integer.class, userId));
        assertEquals(1, jdbc.queryForObject("SELECT COUNT(*) FROM race_record WHERE user_id = ?", Integer.class, userId));
        assertEquals(1, jdbc.queryForObject("SELECT COUNT(*) FROM user_skin WHERE user_id = ? AND skin_id = 'ship03'", Integer.class, userId));

        // 4) 认领密码：错误令牌 403；正确令牌写入 BCrypt；重复认领 409
        ResponseEntity<Map> badClaim = rest.postForEntity(url("/api/internal/legacy/claim"),
                new HttpEntity<>(Map.of("username", "legacy_ace", "password", "legacy123"), headers("wrong")), Map.class);
        assertEquals(403, badClaim.getStatusCode().value());
        ResponseEntity<Map> claim = rest.postForEntity(url("/api/internal/legacy/claim"),
                new HttpEntity<>(Map.of("username", "legacy_ace", "password", "legacy123"), headers(TOKEN)), Map.class);
        assertEquals(200, claim.getStatusCode().value());
        assertEquals(true, claim.getBody().get("ok"));
        ResponseEntity<Map> reclaim = rest.postForEntity(url("/api/internal/legacy/claim"),
                new HttpEntity<>(Map.of("username", "legacy_ace", "password", "another456"), headers(TOKEN)), Map.class);
        assertEquals(409, reclaim.getStatusCode().value());

        // 5) 认领后可用原密码登录并访问个人资料；导入的成绩出现在排行榜
        ResponseEntity<Map> login = rest.postForEntity(url("/api/auth/login"),
                Map.of("username", "legacy_ace", "password", "legacy123"), Map.class);
        assertEquals(200, login.getStatusCode().value());
        String token = (String) login.getBody().get("token");
        assertNotNull(token);
        HttpHeaders auth = new HttpHeaders();
        auth.setBearerAuth(token);
        ResponseEntity<Map> me = rest.exchange(url("/api/auth/me"), HttpMethod.GET, new HttpEntity<>(auth), Map.class);
        assertEquals(200, me.getStatusCode().value());
        assertEquals("legacy_ace", me.getBody().get("username"));
        assertEquals("老档案", me.getBody().get("nickname"));

        ResponseEntity<List> board = rest.getForEntity(url("/api/leaderboard?track=aurora&mode=sprint"), List.class);
        assertEquals(200, board.getStatusCode().value());
        boolean found = board.getBody().stream().anyMatch(o -> o instanceof Map<?, ?> m
                && "legacy_ace".equals(m.get("username")) && ((Number) m.get("totalMs")).longValue() == 94584L);
        assertTrue(found, "导入的成绩应出现在 aurora/sprint 排行榜：" + board.getBody());

        // 6) 新注册用户走正常 BCrypt 路径（回归）
        ResponseEntity<Map> reg = rest.postForEntity(url("/api/auth/register"),
                Map.of("username", "fresh_racer", "password", "fresh123456"), Map.class);
        assertEquals(200, reg.getStatusCode().value());
        assertEquals(200, rest.postForEntity(url("/api/auth/login"),
                Map.of("username", "fresh_racer", "password", "fresh123456"), Map.class).getStatusCode().value());
    }
}
