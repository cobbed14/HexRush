package com.snowrush.local;

import com.snowrush.common.ApiException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.jdbc.support.KeyHolder;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.sql.PreparedStatement;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * 桌面单机旧版档案（offline-profile.json）一次性导入 + 首次登录认领密码。
 *
 * 背景：v0.6.0 起桌面单人模式的账号/成绩统一存进内嵌 Java 后端（H2），与管理员控制台同一个库。
 * 旧版离线档案的密码是 scrypt(salt, password)，Java 侧不实现 scrypt：
 *  - import 先把用户按用户名幂等写入 `user` 表，password_hash 用不可登录的占位符；
 *  - 旧密码由桌面主进程（Node crypto.scryptSync）校验通过后，调用 claim 接口把该账号改成 BCrypt 哈希。
 * 两个接口都只允许本机回环地址 + 每次启动随机的 X-Legacy-Token 调用。
 */
@Service
public class LocalImportService {

    /** 占位哈希：不是合法 BCrypt，AuthService 会直接判定密码不匹配，直到 claim 改成 BCrypt。 */
    public static final String PENDING_PASSWORD_HASH = "!legacy-pending";

    private static final Set<String> MODES = Set.of("sprint", "circuit", "grandprix");
    private static final Set<String> TRACKS = Set.of("aurora", "magma", "neon", "cryo", "solar", "endless");

    private final JdbcTemplate jdbc;
    private final BCryptPasswordEncoder passwordEncoder = new BCryptPasswordEncoder(10);

    public LocalImportService(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @Transactional
    public Map<String, Object> importLegacy(Map<String, Object> body) {
        List<Map<String, Object>> users = listOf(body == null ? null : body.get("users"));
        List<Map<String, Object>> records = listOf(body == null ? null : body.get("records"));
        List<Map<String, Object>> purchases = listOf(body == null ? null : body.get("purchases"));

        int usersAdded = 0;
        int recordsAdded = 0;
        int skinsAdded = 0;
        Map<String, Long> idByName = new HashMap<>();
        Set<String> created = new HashSet<>();

        for (Map<String, Object> u : users) {
            String username = str(u.get("username"));
            if (username == null || !username.matches("[A-Za-z0-9_]{3,32}")) continue;
            Long existing = findUserId(username);
            if (existing != null) {
                idByName.put(username, existing);
                continue;
            }
            String rawNick = str(u.get("nickname"));
            String nickname = rawNick == null || rawNick.isBlank() ? username : rawNick.trim();
            if (nickname.length() > 32) nickname = nickname.substring(0, 32);
            int points = Math.max(0, intOf(u.get("points"), 0));
            Timestamp createdAt = timestampOf(u.get("createdAt"));
            final String nick = nickname;
            final int pts = points;
            KeyHolder keys = new GeneratedKeyHolder();
            jdbc.update(con -> {
                PreparedStatement ps = con.prepareStatement(
                        "INSERT INTO `user` (username, password_hash, nickname, points, banned, created_at) VALUES (?,?,?,?,0,?)",
                        new String[]{"id"});
                ps.setString(1, username);
                ps.setString(2, PENDING_PASSWORD_HASH);
                ps.setString(3, nick);
                ps.setInt(4, pts);
                ps.setTimestamp(5, createdAt);
                return ps;
            }, keys);
            long id = keys.getKey().longValue();
            idByName.put(username, id);
            created.add(username);
            usersAdded++;
        }

        // 成绩与皮肤只跟随“本次新建的用户”写入，重复调用 import 不会产生重复记录。
        for (Map<String, Object> r : records) {
            String username = str(r.get("username"));
            Long userId = username == null ? null : idByName.get(username);
            if (userId == null || !created.contains(username)) continue;
            String mode = lower(r.get("mode"));
            if (mode == null || !MODES.contains(mode)) continue;
            String track = lower(r.get("track"));
            if (track == null || !TRACKS.contains(track)) track = "aurora";
            long totalMs = longOf(r.get("totalMs"), -1);
            long bestLapMs = longOf(r.get("bestLapMs"), -1);
            if (totalMs <= 0 || bestLapMs <= 0) continue;
            int laps = Math.max(1, intOf(r.get("laps"), 1));
            int topSpeed = Math.max(0, intOf(r.get("topSpeedKph"), 0));
            int boosts = Math.max(0, intOf(r.get("boostCount"), 0));
            int collisions = Math.max(0, intOf(r.get("collisions"), 0));
            Timestamp createdAt = timestampOf(r.get("createdAt"));
            jdbc.update("INSERT INTO race_record (user_id, track, mode, total_ms, best_lap_ms, laps, top_speed_kph, boost_count, collisions, created_at) "
                            + "VALUES (?,?,?,?,?,?,?,?,?,?)",
                    userId, track, mode, totalMs, bestLapMs, laps, topSpeed, boosts, collisions, createdAt);
            recordsAdded++;
        }
        for (Map<String, Object> p : purchases) {
            String username = str(p.get("username"));
            Long userId = username == null ? null : idByName.get(username);
            if (userId == null || !created.contains(username)) continue;
            String skinId = lower(p.get("skinId"));
            if (skinId == null || !skinId.matches("[a-z0-9_]{1,32}")) continue;
            Integer exists = jdbc.queryForObject(
                    "SELECT COUNT(*) FROM user_skin WHERE user_id = ? AND skin_id = ?", Integer.class, userId, skinId);
            if (exists != null && exists > 0) continue;
            int pricePaid = Math.max(0, intOf(p.get("pricePaid"), 0));
            Timestamp createdAt = timestampOf(p.get("createdAt"));
            jdbc.update("INSERT INTO user_skin (user_id, skin_id, price_paid, created_at, updated_at) VALUES (?,?,?,?,?)",
                    userId, skinId, pricePaid, createdAt, createdAt);
            skinsAdded++;
        }

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("ok", true);
        out.put("usersAdded", usersAdded);
        out.put("recordsAdded", recordsAdded);
        out.put("skinsAdded", skinsAdded);
        return out;
    }

    /** 旧档案密码经桌面主进程校验后，把占位哈希升级为 BCrypt；已认领的账号返回 409。 */
    @Transactional
    public Map<String, Object> claim(String rawUsername, String password) {
        String username = rawUsername == null ? "" : rawUsername.trim();
        // 旧版离线档案可能允许更短的密码（历史版本未限制 6 位），这里只要求非空且不超过 64 位；
        // 密码正确性已由桌面主进程用旧档案 scrypt 哈希校验通过。
        if (password == null || password.isEmpty() || password.length() > 64) {
            throw ApiException.badRequest("密码长度须为 1-64 位");
        }
        List<Object[]> rows = jdbc.query(
                "SELECT id, password_hash FROM `user` WHERE username = ?",
                (rs, i) -> new Object[]{rs.getLong(1), rs.getString(2)}, username);
        if (rows.isEmpty()) {
            throw ApiException.notFound("用户不存在");
        }
        long id = (Long) rows.get(0)[0];
        String hash = (String) rows.get(0)[1];
        if (!PENDING_PASSWORD_HASH.equals(hash)) {
            throw ApiException.conflict("该账号已可直接登录，无需迁移");
        }
        jdbc.update("UPDATE `user` SET password_hash = ? WHERE id = ?", passwordEncoder.encode(password), id);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("ok", true);
        out.put("id", id);
        out.put("username", username);
        return out;
    }

    private Long findUserId(String username) {
        List<Long> ids = jdbc.query("SELECT id FROM `user` WHERE username = ?",
                (rs, i) -> rs.getLong(1), username);
        return ids.isEmpty() ? null : ids.get(0);
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> listOf(Object raw) {
        List<Map<String, Object>> out = new ArrayList<>();
        if (!(raw instanceof List<?> list)) return out;
        for (Object item : list) {
            if (item instanceof Map<?, ?> map) out.add((Map<String, Object>) map);
        }
        return out;
    }

    private static String str(Object raw) {
        if (raw == null) return null;
        String s = String.valueOf(raw).trim();
        return s.isEmpty() ? null : s;
    }

    private static String lower(Object raw) {
        String s = str(raw);
        return s == null ? null : s.toLowerCase(Locale.ROOT);
    }

    private static int intOf(Object raw, int fallback) {
        if (raw instanceof Number n) return n.intValue();
        try {
            return raw == null ? fallback : Integer.parseInt(String.valueOf(raw).trim());
        } catch (NumberFormatException e) {
            return fallback;
        }
    }

    private static long longOf(Object raw, long fallback) {
        if (raw instanceof Number n) return n.longValue();
        try {
            return raw == null ? fallback : Long.parseLong(String.valueOf(raw).trim());
        } catch (NumberFormatException e) {
            return fallback;
        }
    }

    private static Timestamp timestampOf(Object raw) {
        if (raw instanceof Number n) return new Timestamp(n.longValue());
        try {
            String s = str(raw);
            if (s != null) return Timestamp.from(Instant.parse(s));
        } catch (Exception e) { /* 非法时间回退当前时间，不阻塞迁移 */ }
        return new Timestamp(System.currentTimeMillis());
    }
}
