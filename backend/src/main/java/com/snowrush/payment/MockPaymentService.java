package com.snowrush.payment;

import com.snowrush.common.ApiException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDateTime;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

/**
 * 课程模拟支付沙箱：仅用于演示订单状态机、幂等、权益发放与对账，不连接任何真实支付渠道。
 * 状态流转：CREATED → PENDING → PAID → FULFILLED；PENDING 可转 FAILED / CANCELLED。
 */
@Service
public class MockPaymentService {

    public static final String CHANNEL = "MOCK_SANDBOX";
    public static final String PENDING = "PENDING";
    public static final String PAID = "PAID";
    public static final String FULFILLED = "FULFILLED";
    public static final String FAILED = "FAILED";
    public static final String CANCELLED = "CANCELLED";

    public record Product(String id, String shipId, String name, int amountCents, String description) {}
    public record Order(String orderNo, long userId, String productId, String productName, int amountCents,
                        String status, String idempotencyKey, LocalDateTime paidAt, LocalDateTime createdAt) {}
    public record Entitlement(long id, long userId, String productId, String productName, String sourceOrderNo,
                              LocalDateTime grantedAt) {}
    public record OrderEvent(long id, String orderNo, String fromStatus, String toStatus, String eventType,
                             String detail, LocalDateTime createdAt) {}
    public record Transaction(String txnNo, String orderNo, String channel, int amountCents, String status,
                              String providerRef, LocalDateTime createdAt) {}

    private static final Map<String, Product> PRODUCTS = buildProducts();

    private static Map<String, Product> buildProducts() {
        Map<String, Product> m = new LinkedHashMap<>();
        m.put("ship-overtone", new Product("ship-overtone", "overtone", "Overtone 竞速飞艇", 600, "支付成功后解锁在线皮肤商店中的 Overtone（price_paid=0，不扣成就星）"));
        m.put("ship-xstarfighter", new Product("ship-xstarfighter", "xstarfighter", "X-Star 竞速飞艇", 1200, "支付成功后解锁在线皮肤商店中的 X-Star，可在商店装备"));
        m.put("ship-fighter", new Product("ship-fighter", "fighter", "Fighter 竞速飞艇", 1800, "支付成功后解锁在线皮肤商店中的 Fighter，可在商店装备"));
        return java.util.Collections.unmodifiableMap(m);
    }

    private final JdbcTemplate jdbc;

    public MockPaymentService(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public List<Product> products() {
        return List.copyOf(PRODUCTS.values());
    }

    @Transactional
    public Map<String, Object> createOrder(long userId, String productId, String idempotencyKey) {
        String key = idempotencyKey == null ? "" : idempotencyKey.trim();
        if (key.isEmpty() || key.length() > 96) {
            throw ApiException.badRequest("必须提供 1-96 字符的 Idempotency-Key 防止重复下单");
        }
        Product product = PRODUCTS.get(productId == null ? "" : productId.trim().toLowerCase(Locale.ROOT));
        if (product == null) throw ApiException.notFound("未知模拟商品: " + productId);
        Order existing = findByKey(userId, key);
        if (existing != null) {
            Map<String, Object> out = orderView(existing);
            out.put("idempotentReplay", true);
            return out;
        }
        Integer owned = jdbc.queryForObject(
                "SELECT COUNT(*) FROM user_entitlement WHERE user_id = ? AND product_id = ?",
                Integer.class, userId, product.id());
        Integer skinOwned = jdbc.queryForObject(
                "SELECT COUNT(*) FROM user_skin WHERE user_id = ? AND skin_id = ?",
                Integer.class, userId, product.shipId());
        if ((owned != null && owned > 0) || (skinOwned != null && skinOwned > 0)) {
            throw ApiException.conflict("该飞船已在皮肤商店拥有，无需重复购买");
        }
        String orderNo = "ORD" + java.time.format.DateTimeFormatter.ofPattern("yyyyMMddHHmmss")
                .format(LocalDateTime.now()) + UUID.randomUUID().toString().replace("-", "").substring(0, 8).toUpperCase(Locale.ROOT);
        try {
            jdbc.update("INSERT INTO mock_order (order_no,user_id,product_id,product_name,amount_cents,status,idempotency_key) VALUES (?,?,?,?,?,?,?)",
                    orderNo, userId, product.id(), product.name(), product.amountCents(), PENDING, key);
        } catch (org.springframework.dao.DuplicateKeyException race) {
            Order replay = findByKey(userId, key);
            if (replay != null) {
                Map<String, Object> out = orderView(replay);
                out.put("idempotentReplay", true);
                return out;
            }
            throw race;
        }
        event(orderNo, "CREATED", PENDING, "ORDER_CREATED", "商品=" + product.name() + "，金额(分)=" + product.amountCents());
        Map<String, Object> out = orderView(requireOwned(userId, orderNo));
        out.put("idempotentReplay", false);
        return out;
    }

    @Transactional
    public Map<String, Object> pay(long userId, String orderNo, String result) {
        Order order = requireOwned(userId, orderNo);
        String normalized = result == null || result.isBlank() ? "success" : result.trim().toLowerCase(Locale.ROOT);
        if (!normalized.equals("success") && !normalized.equals("fail")) {
            throw ApiException.badRequest("result 仅支持 success 或 fail");
        }
        if (FULFILLED.equals(order.status())) {
            Map<String, Object> replay = orderView(order);
            replay.put("idempotentReplay", true);
            replay.put("receipt", latestTransaction(orderNo));
            replay.put("entitlement", entitlement(userId, order.productId()));
            return replay;
        }
        if (!PENDING.equals(order.status())) {
            throw ApiException.conflict("订单状态为 " + order.status() + "，不能继续支付");
        }
        if (normalized.equals("fail")) {
            int changed = jdbc.update("UPDATE mock_order SET status=?, updated_at=CURRENT_TIMESTAMP WHERE order_no=? AND status=?",
                    FAILED, orderNo, PENDING);
            if (changed == 0) throw ApiException.conflict("订单状态已变化，请刷新后重试");
            String txn = "MOCK-F-" + shortId();
            jdbc.update("INSERT INTO payment_transaction (txn_no,order_no,channel,amount_cents,status,provider_ref) VALUES (?,?,?,?,?,?)",
                    txn, orderNo, CHANNEL, order.amountCents(), "FAILED", "SANDBOX_DECLINED");
            event(orderNo, PENDING, FAILED, "PAYMENT_FAILED", "模拟通道拒绝支付；未发放权益；流水=" + txn);
            Map<String, Object> out = orderView(requireOwned(userId, orderNo));
            out.put("idempotentReplay", false);
            return out;
        }
        // 先做原子状态迁移，保证同一订单只有一个支付请求能成功。
        int changed = jdbc.update("UPDATE mock_order SET status=?, paid_at=CURRENT_TIMESTAMP, updated_at=CURRENT_TIMESTAMP WHERE order_no=? AND status=?",
                PAID, orderNo, PENDING);
        if (changed == 0) throw ApiException.conflict("订单已被处理，请刷新订单状态");
        String txnNo = "MOCK-S-" + shortId();
        String providerRef = "SANDBOX-" + shortId();
        jdbc.update("INSERT INTO payment_transaction (txn_no,order_no,channel,amount_cents,status,provider_ref) VALUES (?,?,?,?,?,?)",
                txnNo, orderNo, CHANNEL, order.amountCents(), "SUCCESS", providerRef);
        event(orderNo, PENDING, PAID, "PAYMENT_SUCCEEDED", "模拟通道成功；金额(分)=" + order.amountCents() + "；流水=" + txnNo);
        jdbc.update("INSERT INTO user_entitlement (user_id,product_id,product_name,source_order_no) VALUES (?,?,?,?)",
                userId, order.productId(), order.productName(), orderNo);
        Product product = PRODUCTS.get(order.productId());
        // 同步到既有皮肤商店 user_skin：price_paid 字段语义为“消耗星星数”，模拟支付不扣成就星故记 0。
        // 用户随后可在在线皮肤商店 /api/shop 看到 owned=true 并装备该飞船。
        Integer skinRows = jdbc.queryForObject("SELECT COUNT(*) FROM user_skin WHERE user_id=? AND skin_id=?",
                Integer.class, userId, product.shipId());
        if (skinRows != null && skinRows == 0) {
            jdbc.update("INSERT INTO user_skin (user_id,skin_id,price_paid) VALUES (?,?,0)", userId, product.shipId());
        }
        jdbc.update("UPDATE mock_order SET status=?, updated_at=CURRENT_TIMESTAMP WHERE order_no=?", FULFILLED, orderNo);
        event(orderNo, PAID, FULFILLED, "ENTITLEMENT_GRANTED", "权益=" + order.productId() + "；来源订单=" + orderNo);
        Map<String, Object> out = orderView(requireOwned(userId, orderNo));
        out.put("idempotentReplay", false);
        out.put("receipt", latestTransaction(orderNo));
        out.put("entitlement", entitlement(userId, order.productId()));
        return out;
    }

    @Transactional
    public Map<String, Object> cancel(long userId, String orderNo) {
        Order order = requireOwned(userId, orderNo);
        if (CANCELLED.equals(order.status())) return orderView(order);
        if (!PENDING.equals(order.status())) throw ApiException.conflict("仅待支付订单可取消，当前状态 " + order.status());
        int changed = jdbc.update("UPDATE mock_order SET status=?, updated_at=CURRENT_TIMESTAMP WHERE order_no=? AND status=?",
                CANCELLED, orderNo, PENDING);
        if (changed == 0) throw ApiException.conflict("订单状态已变化，请刷新后重试");
        event(orderNo, PENDING, CANCELLED, "ORDER_CANCELLED", "用户取消待支付订单");
        return orderView(requireOwned(userId, orderNo));
    }

    public List<Map<String, Object>> listOrders(long userId, int limit) {
        return jdbc.query("SELECT * FROM mock_order WHERE user_id = ? ORDER BY id DESC LIMIT ?",
                (rs, i) -> orderView(mapOrder(rs)), userId, limit);
    }

    /** 运营端用：跨用户的最近模拟订单，带脱敏用户名。 */
    public List<Map<String, Object>> recentOrders(int limit) {
        return jdbc.query("SELECT o.*, u.username FROM mock_order o JOIN `user` u ON u.id=o.user_id ORDER BY o.id DESC LIMIT ?",
                (rs, i) -> {
                    Map<String, Object> m = orderView(mapOrder(rs));
                    m.put("username", rs.getString("username"));
                    return m;
                }, limit);
    }

    public List<Entitlement> entitlements(long userId) {
        return jdbc.query("SELECT * FROM user_entitlement WHERE user_id = ? ORDER BY id DESC",
                (rs, i) -> new Entitlement(rs.getLong("id"), rs.getLong("user_id"), rs.getString("product_id"),
                        rs.getString("product_name"), rs.getString("source_order_no"),
                        rs.getTimestamp("granted_at").toLocalDateTime()), userId);
    }

    public List<OrderEvent> events(long userId, String orderNo) {
        requireOwned(userId, orderNo);
        return jdbc.query("SELECT * FROM payment_event WHERE order_no = ? ORDER BY id ASC",
                (rs, i) -> new OrderEvent(rs.getLong("id"), rs.getString("order_no"), rs.getString("from_status"),
                        rs.getString("to_status"), rs.getString("event_type"), rs.getString("detail"),
                        rs.getTimestamp("created_at").toLocalDateTime()), orderNo);
    }

    public Map<String, Long> statusCounts() {
        Map<String, Long> out = new LinkedHashMap<>();
        for (String s : List.of(PENDING, PAID, FULFILLED, FAILED, CANCELLED)) out.put(s, 0L);
        jdbc.query("SELECT status, COUNT(*) n FROM mock_order GROUP BY status",
                rs -> { out.put(rs.getString("status"), rs.getLong("n")); });
        return out;
    }

    public long paidAmountCents() {
        Long sum = jdbc.queryForObject("SELECT COALESCE(SUM(amount_cents),0) FROM mock_order WHERE status IN ('PAID','FULFILLED')", Long.class);
        return sum == null ? 0 : sum;
    }

    /** 财务对账：比较本地已支付订单与模拟通道成功流水，并把结果写入对账日志。 */
    @Transactional
    public Map<String, Object> reconcile(Long adminId) {
        Long local = jdbc.queryForObject("SELECT COALESCE(SUM(amount_cents),0) FROM mock_order WHERE status IN ('PAID','FULFILLED')", Long.class);
        Long channel = jdbc.queryForObject("SELECT COALESCE(SUM(amount_cents),0) FROM payment_transaction WHERE status='SUCCESS' AND channel=?", Long.class, CHANNEL);
        long localTotal = local == null ? 0 : local;
        long channelTotal = channel == null ? 0 : channel;
        long diff = channelTotal - localTotal;
        Integer localCount = jdbc.queryForObject("SELECT COUNT(*) FROM mock_order WHERE status IN ('PAID','FULFILLED')", Integer.class);
        Integer channelCount = jdbc.queryForObject("SELECT COUNT(*) FROM payment_transaction WHERE status='SUCCESS' AND channel=?", Integer.class, CHANNEL);
        boolean matched = diff == 0 && localCount != null && channelCount != null && localCount.intValue() == channelCount.intValue();
        String detail = "localOrders=" + localCount + ", channelSuccess=" + channelCount + ", diffCents=" + diff;
        jdbc.update("INSERT INTO reconciliation_log (admin_id,channel,local_total_cents,channel_total_cents,difference_cents,matched,detail) VALUES (?,?,?,?,?,?,?)",
                adminId, CHANNEL, localTotal, channelTotal, diff, matched ? 1 : 0, detail);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("channel", CHANNEL);
        out.put("localTotalCents", localTotal);
        out.put("channelTotalCents", channelTotal);
        out.put("differenceCents", diff);
        out.put("localPaidOrders", localCount);
        out.put("channelSuccessCount", channelCount);
        out.put("matched", matched);
        out.put("detail", detail);
        return out;
    }

    private Map<String, Object> orderView(Order o) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("orderNo", o.orderNo()); m.put("userId", o.userId()); m.put("productId", o.productId());
        m.put("productName", o.productName()); m.put("amountCents", o.amountCents());
        m.put("amountYuan", String.format(Locale.ROOT, "%.2f", o.amountCents() / 100.0));
        m.put("status", o.status()); m.put("idempotencyKey", o.idempotencyKey());
        Product product = PRODUCTS.get(o.productId());
        m.put("shipId", product == null ? null : product.shipId());
        m.put("paidAt", o.paidAt()); m.put("createdAt", o.createdAt());
        m.put("simulationOnly", true); m.put("channel", CHANNEL);
        return m;
    }

    private Order findByKey(long userId, String key) {
        return jdbc.query("SELECT * FROM mock_order WHERE user_id = ? AND idempotency_key = ?",
                (rs, i) -> mapOrder(rs), userId, key).stream().findFirst().orElse(null);
    }

    private Order requireOwned(long userId, String rawOrderNo) {
        String no = rawOrderNo == null ? "" : rawOrderNo.trim();
        return jdbc.query("SELECT * FROM mock_order WHERE order_no = ? AND user_id = ?",
                (rs, i) -> mapOrder(rs), no, userId).stream().findFirst()
                .orElseThrow(() -> ApiException.notFound("订单不存在"));
    }

    private static Order mapOrder(ResultSet rs) throws SQLException {
        return new Order(rs.getString("order_no"), rs.getLong("user_id"), rs.getString("product_id"),
                rs.getString("product_name"), rs.getInt("amount_cents"), rs.getString("status"),
                rs.getString("idempotency_key"),
                rs.getTimestamp("paid_at") == null ? null : rs.getTimestamp("paid_at").toLocalDateTime(),
                rs.getTimestamp("created_at").toLocalDateTime());
    }

    private void event(String orderNo, String from, String to, String type, String detail) {
        jdbc.update("INSERT INTO payment_event (order_no,from_status,to_status,event_type,detail) VALUES (?,?,?,?,?)",
                orderNo, from, to, type, detail);
    }

    private Transaction latestTransaction(String orderNo) {
        return jdbc.query("SELECT * FROM payment_transaction WHERE order_no = ? ORDER BY id DESC LIMIT 1",
                (rs, i) -> new Transaction(rs.getString("txn_no"), rs.getString("order_no"), rs.getString("channel"),
                        rs.getInt("amount_cents"), rs.getString("status"), rs.getString("provider_ref"),
                        rs.getTimestamp("created_at").toLocalDateTime()), orderNo).stream().findFirst().orElse(null);
    }

    private Entitlement entitlement(long userId, String productId) {
        return jdbc.query("SELECT * FROM user_entitlement WHERE user_id = ? AND product_id = ?",
                (rs, i) -> new Entitlement(rs.getLong("id"), rs.getLong("user_id"), rs.getString("product_id"),
                        rs.getString("product_name"), rs.getString("source_order_no"),
                        rs.getTimestamp("granted_at").toLocalDateTime()), userId, productId).stream().findFirst().orElse(null);
    }

    private static String shortId() {
        return UUID.randomUUID().toString().replace("-", "").substring(0, 16).toUpperCase(Locale.ROOT);
    }
}
