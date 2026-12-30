package com.snowrush;

import com.snowrush.payment.MockPaymentService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.http.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.web.client.RestTemplate;

import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** v12：资料自助修改、管理员改属性、模拟支付幂等/状态机/对账、运营端与角色隔离。 */
@ActiveProfiles("test")
@AutoConfigureMockMvc
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = "spring.datasource.url=jdbc:h2:mem:completiondb;MODE=MySQL;DB_CLOSE_DELAY=-1")
class CompletionFeaturesTest {
    @LocalServerPort int port;
    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;
    @Autowired MockPaymentService payments;

    private final RestTemplate rest = quietRest();
    private String url(String p) { return "http://localhost:" + port + p; }

    private static RestTemplate quietRest() {
        RestTemplate t = new RestTemplate();
        t.setErrorHandler(new org.springframework.web.client.ResponseErrorHandler() {
            public boolean hasError(org.springframework.http.client.ClientHttpResponse r) { return false; }
            public void handleError(org.springframework.http.client.ClientHttpResponse r) {}
        });
        return t;
    }

    @SuppressWarnings("unchecked")
    private String register(String username, String password) {
        ResponseEntity<Map> r = rest.postForEntity(url("/api/auth/register"),
                Map.of("username", username, "password", password, "nickname", "车手" + username), Map.class);
        assertEquals(HttpStatus.OK, r.getStatusCode());
        return (String) r.getBody().get("token");
    }

    private HttpHeaders bearer(String token) {
        HttpHeaders h = new HttpHeaders();
        h.setBearerAuth(token);
        h.setContentType(MediaType.APPLICATION_JSON);
        return h;
    }

    @Test
    void userCanEditProfileAndChangePassword() {
        String token = register("profile_user", "secret123");
        Map<String, Object> body = Map.of("nickname", "星尘车手", "shipId", "overtone", "soundVolume", 65, "motionEnabled", false);
        ResponseEntity<Map> updated = rest.exchange(url("/api/auth/profile"), HttpMethod.PUT,
                new HttpEntity<>(body, bearer(token)), Map.class);
        assertEquals(HttpStatus.OK, updated.getStatusCode());
        assertEquals("星尘车手", updated.getBody().get("nickname"));
        assertEquals("overtone", updated.getBody().get("shipId"));
        assertEquals(65, updated.getBody().get("soundVolume"));
        assertEquals(false, updated.getBody().get("motionEnabled"));

        ResponseEntity<Map> wrong = rest.exchange(url("/api/auth/password"), HttpMethod.POST,
                new HttpEntity<>(Map.of("currentPassword", "wrong", "newPassword", "newsecret456"), bearer(token)), Map.class);
        assertEquals(HttpStatus.BAD_REQUEST, wrong.getStatusCode());
        ResponseEntity<Map> changed = rest.exchange(url("/api/auth/password"), HttpMethod.POST,
                new HttpEntity<>(Map.of("currentPassword", "secret123", "newPassword", "newsecret456"), bearer(token)), Map.class);
        assertEquals(HttpStatus.OK, changed.getStatusCode());
        assertEquals(HttpStatus.UNAUTHORIZED, rest.postForEntity(url("/api/auth/login"),
                Map.of("username", "profile_user", "password", "secret123"), Map.class).getStatusCode());
        assertEquals(HttpStatus.OK, rest.postForEntity(url("/api/auth/login"),
                Map.of("username", "profile_user", "password", "newsecret456"), Map.class).getStatusCode());
    }

    @Test
    @SuppressWarnings("unchecked")
    void mockPaymentsAreIdempotentAndReconcile() {
        String token = register("pay_user", "secret123");
        HttpHeaders h = bearer(token);
        h.set("Idempotency-Key", "idem-create-001");
        ResponseEntity<Map> first = rest.exchange(url("/api/pay/orders"), HttpMethod.POST,
                new HttpEntity<>(Map.of("productId", "ship-overtone"), h), Map.class);
        assertEquals(HttpStatus.OK, first.getStatusCode());
        assertEquals("PENDING", first.getBody().get("status"));
        assertEquals(false, first.getBody().get("idempotentReplay"));
        String orderNo = (String) first.getBody().get("orderNo");
        ResponseEntity<Map> replay = rest.exchange(url("/api/pay/orders"), HttpMethod.POST,
                new HttpEntity<>(Map.of("productId", "ship-overtone"), h), Map.class);
        assertEquals(HttpStatus.OK, replay.getStatusCode());
        assertEquals(orderNo, replay.getBody().get("orderNo"));
        assertEquals(true, replay.getBody().get("idempotentReplay"));

        ResponseEntity<Map> paid = rest.exchange(url("/api/pay/orders/" + orderNo + "/pay"), HttpMethod.POST,
                new HttpEntity<>(Map.of("result", "success"), bearer(token)), Map.class);
        assertEquals(HttpStatus.OK, paid.getStatusCode());
        assertEquals("FULFILLED", paid.getBody().get("status"));
        assertEquals("SUCCESS", ((Map<String, Object>) paid.getBody().get("receipt")).get("status"));
        assertEquals("ship-overtone", ((Map<String, Object>) paid.getBody().get("entitlement")).get("productId"));
        ResponseEntity<Map> paidAgain = rest.exchange(url("/api/pay/orders/" + orderNo + "/pay"), HttpMethod.POST,
                new HttpEntity<>(Map.of("result", "success"), bearer(token)), Map.class);
        assertEquals(HttpStatus.OK, paidAgain.getStatusCode());
        assertEquals(true, paidAgain.getBody().get("idempotentReplay"));
        List<MockPaymentService.OrderEvent> events = payments.events(
                ((Number) first.getBody().get("userId")).longValue(), orderNo);
        assertEquals(List.of("ORDER_CREATED", "PAYMENT_SUCCEEDED", "ENTITLEMENT_GRANTED"),
                events.stream().map(MockPaymentService.OrderEvent::eventType).toList());
        assertEquals(HttpStatus.CONFLICT, rest.exchange(url("/api/pay/orders"), HttpMethod.POST,
                new HttpEntity<>(Map.of("productId", "ship-overtone", "idempotencyKey", "new-key-owned"), bearer(token)), Map.class).getStatusCode());

        // 失败分支不发放权益；待支付订单可取消。
        HttpHeaders h2 = bearer(token);
        ResponseEntity<Map> second = rest.exchange(url("/api/pay/orders"), HttpMethod.POST,
                new HttpEntity<>(Map.of("productId", "ship-xstarfighter", "idempotencyKey", "idem-fail-002"), h2), Map.class);
        String failNo = (String) second.getBody().get("orderNo");
        ResponseEntity<Map> failed = rest.exchange(url("/api/pay/orders/" + failNo + "/pay"), HttpMethod.POST,
                new HttpEntity<>(Map.of("result", "fail"), bearer(token)), Map.class);
        assertEquals(HttpStatus.OK, failed.getStatusCode());
        assertEquals("FAILED", failed.getBody().get("status"));
        assertEquals(HttpStatus.CONFLICT, rest.exchange(url("/api/pay/orders/" + failNo + "/pay"), HttpMethod.POST,
                new HttpEntity<>(Map.of("result", "success"), bearer(token)), Map.class).getStatusCode());
        ResponseEntity<Map> third = rest.exchange(url("/api/pay/orders"), HttpMethod.POST,
                new HttpEntity<>(Map.of("productId", "ship-fighter", "idempotencyKey", "idem-cancel-003"), bearer(token)), Map.class);
        String cancelNo = (String) third.getBody().get("orderNo");
        ResponseEntity<Map> cancelled = rest.exchange(url("/api/pay/orders/" + cancelNo + "/cancel"), HttpMethod.POST,
                new HttpEntity<>(bearer(token)), Map.class);
        assertEquals("CANCELLED", cancelled.getBody().get("status"));

        Map<String, Object> report = payments.reconcile(1L);
        assertEquals(true, report.get("matched"));
        assertEquals(report.get("localTotalCents"), report.get("channelTotalCents"));
        assertEquals(0L, report.get("differenceCents"));
        long localPaid = ((Number) report.get("localPaidOrders")).longValue();
        long successful = ((Number) report.get("channelSuccessCount")).longValue();
        assertEquals(localPaid, successful);
    }

    @Test
    void adminEditsProfileAndOpsDashboardEnforcesRoles() throws Exception {
        String token = register("ops_target", "secret123");
        // 用现有管理员登录，可同时访问 /admin 与 /ops。
        MvcResult adminLogin = mvc.perform(post("/admin/login").param("username", "admin").param("password", "admin123"))
                .andExpect(status().is3xxRedirection()).andReturn();
        var adminSession = adminLogin.getRequest().getSession();
        assertNotNull(adminSession);
        Long uid = jdbc.queryForObject("SELECT id FROM `user` WHERE username='ops_target'", Long.class);
        mvc.perform(post("/admin/users/" + uid + "/profile").sessionAttr("adminId", adminSession.getAttribute("adminId"))
                .param("nickname", "运营改名").param("shipId", "ship03").param("soundVolume", "40")
                .param("motionEnabled", "true")).andExpect(status().is3xxRedirection());
        Map<String, Object> row = jdbc.queryForMap("SELECT nickname,ship_id,sound_volume,motion_enabled FROM `user` WHERE id=?", uid);
        assertEquals("运营改名", row.get("NICKNAME") != null ? row.get("NICKNAME") : row.get("nickname"));
        assertEquals("ship03", row.get("SHIP_ID") != null ? row.get("SHIP_ID") : row.get("ship_id"));
        Integer audit = jdbc.queryForObject("SELECT COUNT(*) FROM admin_audit_log WHERE action='USER_PROFILE_UPDATE' AND target=?", Integer.class, "user:" + uid);
        assertEquals(1, audit);
        mvc.perform(get("/ops").sessionAttr("adminId", adminSession.getAttribute("adminId")))
                .andExpect(status().isOk()).andExpect(content().string(org.hamcrest.Matchers.containsString("运营端")))
                .andExpect(content().string(org.hamcrest.Matchers.containsString("财务对账")));

        String hash = new BCryptPasswordEncoder().encode("ops12345");
        jdbc.update("INSERT INTO admin_user (username,password_hash,role) VALUES (?,?,?)", "ops_only", hash, "OPS");
        MvcResult opsLogin = mvc.perform(post("/admin/login").param("username", "ops_only").param("password", "ops12345"))
                .andExpect(status().is3xxRedirection()).andReturn();
        Long opsId = jdbc.queryForObject("SELECT id FROM admin_user WHERE username='ops_only'", Long.class);
        mvc.perform(get("/ops").sessionAttr("adminId", opsId)).andExpect(status().isOk());
        mvc.perform(get("/ops/metrics").sessionAttr("adminId", opsId)).andExpect(status().isOk())
                .andExpect(jsonPath("$.gateway.status").value("UP")).andExpect(jsonPath("$.database.status").value("UP"));
        // OPS 角色没有用户管理权限。
        mvc.perform(get("/admin/users").sessionAttr("adminId", opsId)).andExpect(status().is3xxRedirection());
        // 未登录的运营访问跳回登录。
        mvc.perform(get("/ops").accept(MediaType.TEXT_HTML)).andExpect(status().is3xxRedirection());
    }

    @Test
    @SuppressWarnings("unchecked")
    void paidShipUnlocksRealShopSkinWithoutSpendingStars() {
        String token = register("paid_skin_user", "secret123");
        HttpHeaders h = bearer(token);
        h.set("Idempotency-Key", "shop-unlock-check-001");
        Map order = rest.exchange(url("/api/pay/orders"), HttpMethod.POST,
                new HttpEntity<>(Map.of("productId", "ship-overtone"), h), Map.class).getBody();
        String orderNo = (String) order.get("orderNo");
        Map paid = rest.exchange(url("/api/pay/orders/" + orderNo + "/pay"), HttpMethod.POST,
                new HttpEntity<>(Map.of("result", "success"), bearer(token)), Map.class).getBody();
        assertEquals("FULFILLED", paid.get("status"));
        assertEquals("overtone", paid.get("shipId"));

        Map shop = rest.exchange(url("/api/shop"), HttpMethod.GET, new HttpEntity<>(bearer(token)), Map.class).getBody();
        assertEquals(0, ((Number) shop.get("balanceStars")).intValue());
        List<Map<String, Object>> skins = (List<Map<String, Object>>) shop.get("skins");
        Map<String, Object> overtone = skins.stream().filter(s -> "overtone".equals(s.get("id"))).findFirst().orElseThrow();
        assertEquals(true, overtone.get("owned"));
    }

    @Test
    void gameInfoUpdatePublicApiAndCrossSitePostGuard() throws Exception {
        MvcResult adminLogin = mvc.perform(post("/admin/login").param("username", "admin").param("password", "admin123"))
                .andExpect(status().is3xxRedirection()).andReturn();
        Long adminId = (Long) adminLogin.getRequest().getSession().getAttribute("adminId");
        mvc.perform(post("/admin/game-info").sessionAttr("adminId", adminId)
                .param("gameTitle", "HexRush 验收测试版").param("seasonLabel", "第10组验收赛季")
                .param("recommendedTrack", "neon").param("defaultRoomSize", "6")
                .param("serverNotice", "局域网测试房间开放")).andExpect(status().is3xxRedirection());
        mvc.perform(get("/api/game/info")).andExpect(status().isOk())
                .andExpect(jsonPath("$.gameTitle").value("HexRush 验收测试版"))
                .andExpect(jsonPath("$.recommendedTrack").value("neon"))
                .andExpect(jsonPath("$.defaultRoomSize").value(6));
        Integer audit = jdbc.queryForObject("SELECT COUNT(*) FROM admin_audit_log WHERE action='GAME_INFO_UPDATE'", Integer.class);
        assertTrue(audit != null && audit >= 1);

        mvc.perform(post("/ops/reconcile").sessionAttr("adminId", adminId)
                .header("Origin", "https://evil.invalid"))
                .andExpect(status().isForbidden());
        mvc.perform(get("/admin/game-info").sessionAttr("adminId", adminId)).andExpect(status().isOk());
        mvc.perform(get("/account.html")).andExpect(status().isOk());
        mvc.perform(get("/pay/cashier.html")).andExpect(status().isOk());
        assertNotNull(adminId);
    }
}
