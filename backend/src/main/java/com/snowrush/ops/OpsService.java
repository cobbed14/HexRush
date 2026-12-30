package com.snowrush.ops;

import com.snowrush.admin.AdminService;
import com.snowrush.arena.ArenaService;
import com.snowrush.gateway.GatewayServer;
import com.snowrush.payment.MockPaymentService;
import com.snowrush.repository.UserRepository;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.lang.management.ManagementFactory;
import java.time.LocalDateTime;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** 运营端只读指标聚合：数据库、Netty、房间、订单、审计、本地日志。 */
@Service
public class OpsService {
    private final JdbcTemplate jdbc;
    private final UserRepository users;
    private final GatewayServer gateway;
    private final ArenaService arena;
    private final MockPaymentService payments;
    private final AdminService admins;
    private final RecentLogBuffer logs;

    public OpsService(JdbcTemplate jdbc, UserRepository users, GatewayServer gateway,
                      ArenaService arena, MockPaymentService payments, AdminService admins,
                      RecentLogBuffer logs) {
        this.jdbc = jdbc; this.users = users; this.gateway = gateway; this.arena = arena;
        this.payments = payments; this.admins = admins; this.logs = logs;
    }

    public Map<String, Object> dashboard() {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("generatedAt", LocalDateTime.now());
        out.put("uptimeSeconds", ManagementFactory.getRuntimeMXBean().getUptime() / 1000);
        Map<String, Object> db = new LinkedHashMap<>();
        db.put("name", "关系数据库（JDBC）");
        try {
            db.put("status", Integer.valueOf(1).equals(jdbc.queryForObject("SELECT 1", Integer.class)) ? "UP" : "DOWN");
        } catch (Exception e) {
            db.put("status", "DOWN");
            db.put("error", e.getClass().getSimpleName());
        }
        out.put("database", db);
        Map<String, Object> gw = new LinkedHashMap<>();
        gw.put("status", gateway.isRunning() ? "UP" : "DOWN");
        gw.put("port", gateway.getActualPort());
        gw.put("activeConnections", gateway.activeConnections());
        out.put("gateway", gw);
        out.put("roomCount", arena.roomCount());
        Map<String, Object> people = new LinkedHashMap<>();
        people.put("registeredUsers", users.countAll());
        people.put("activeUsers", users.countActive());
        out.put("users", people);
        Map<String, Object> orders = new LinkedHashMap<>();
        orders.put("counts", payments.statusCounts());
        orders.put("paidAmountCents", payments.paidAmountCents());
        Integer paidCount = jdbc.queryForObject(
                "SELECT COUNT(*) FROM payment_transaction WHERE status='SUCCESS'", Integer.class);
        orders.put("successfulChannelTransactions", paidCount == null ? 0 : paidCount);
        Integer entitlements = jdbc.queryForObject("SELECT COUNT(*) FROM user_entitlement", Integer.class);
        orders.put("entitlementsGranted", entitlements == null ? 0 : entitlements);
        out.put("orders", orders);
        out.put("recentOrders", payments.recentOrders(20));
        out.put("auditLogs", admins.listAuditLogs(12));
        out.put("recentLogs", logs.recent(35));
        return out;
    }

    public List<Map<String, Object>> recentReconciliation(int limit) {
        return jdbc.query(
                "SELECT * FROM reconciliation_log ORDER BY id DESC LIMIT ?",
                (rs, i) -> {
                    Map<String, Object> m = new LinkedHashMap<>();
                    m.put("id", rs.getLong("id"));
                    m.put("adminId", rs.getLong("admin_id"));
                    m.put("channel", rs.getString("channel"));
                    m.put("localTotalCents", rs.getInt("local_total_cents"));
                    m.put("channelTotalCents", rs.getInt("channel_total_cents"));
                    m.put("differenceCents", rs.getInt("difference_cents"));
                    m.put("matched", rs.getInt("matched") != 0);
                    m.put("detail", rs.getString("detail"));
                    m.put("createdAt", rs.getTimestamp("created_at").toLocalDateTime());
                    return m;
                }, limit);
    }
}
