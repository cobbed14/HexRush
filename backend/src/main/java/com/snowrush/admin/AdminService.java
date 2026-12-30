package com.snowrush.admin;

import com.snowrush.common.ApiException;
import com.snowrush.auth.AuthService;
import com.snowrush.domain.Announcement;
import com.snowrush.domain.User;
import com.snowrush.repository.AnnouncementRepository;
import com.snowrush.repository.RaceRecordRepository;
import com.snowrush.repository.UserRepository;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;

/**
 * 管理端业务：管理员登录、用户管理、对局查询、公告。
 */
@Service
public class AdminService {

    public static final String SUPER_ADMIN = "SUPER_ADMIN";
    public static final String OPS = "OPS";
    public static final String USER_ADMIN = "USER_ADMIN";
    private static final Set<String> ADMIN_ROLES = Set.of(SUPER_ADMIN, USER_ADMIN);
    private static final Set<String> OPS_ROLES = Set.of(SUPER_ADMIN, OPS);

    private final JdbcTemplate jdbc;
    private final UserRepository users;
    private final RaceRecordRepository records;
    private final AnnouncementRepository announcements;
    private final BCryptPasswordEncoder passwordEncoder;

    public AdminService(JdbcTemplate jdbc, UserRepository users,
                       RaceRecordRepository records, AnnouncementRepository announcements) {
        this.jdbc = jdbc;
        this.users = users;
        this.records = records;
        this.announcements = announcements;
        this.passwordEncoder = new BCryptPasswordEncoder(10);
    }

    @Transactional(readOnly = true)
    public Optional<Long> login(String username, String password) {
        Long id = jdbc.query(
                "SELECT id FROM admin_user WHERE username = ?",
                (rs, i) -> rs.getLong("id"), username)
                .stream().findFirst().orElse(null);
        if (id == null) {
            throw ApiException.unauthorized("管理员账号或密码错误");
        }
        String hash = jdbc.query(
                "SELECT password_hash FROM admin_user WHERE id = ?",
                (rs, i) -> rs.getString(1), id)
                .stream().findFirst().orElse(null);
        if (hash == null || !passwordEncoder.matches(password, hash)) {
            throw ApiException.unauthorized("管理员账号或密码错误");
        }
        return Optional.of(id);
    }

    public List<User> listUsers(String keyword, int limit) {
        if (keyword == null || keyword.isBlank()) {
            return users.listAll(limit);
        }
        return users.search(keyword, limit);
    }

    public Optional<User> getUser(Long id) {
        return users.findById(id);
    }

    /** 会话鉴权后按数据库中的最新角色判断权限，不把角色缓存在会话里。 */
    public String roleOf(Long adminId) {
        if (adminId == null) return null;
        return jdbc.query("SELECT role FROM admin_user WHERE id = ?",
                (rs, i) -> rs.getString(1), adminId).stream().findFirst().orElse(null);
    }

    public void requireAdminRole(Long adminId) {
        if (!ADMIN_ROLES.contains(roleOf(adminId))) {
            throw ApiException.forbidden("当前账号没有用户管理权限");
        }
    }

    public void requireOpsRole(Long adminId) {
        if (!OPS_ROLES.contains(roleOf(adminId))) {
            throw ApiException.forbidden("当前账号没有运营端权限");
        }
    }

    public List<AuditLog> listAuditLogs(int limit) {
        return jdbc.query(
                "SELECT id, admin_id, action, target, detail, created_at FROM admin_audit_log ORDER BY id DESC LIMIT ?",
                (rs, i) -> new AuditLog(rs.getLong("id"), rs.getLong("admin_id"), rs.getString("action"),
                        rs.getString("target"), rs.getString("detail"),
                        rs.getTimestamp("created_at").toLocalDateTime()), limit);
    }

    private void audit(Long adminId, String action, String target, String detail) {
        jdbc.update("INSERT INTO admin_audit_log (admin_id, action, target, detail) VALUES (?,?,?,?)",
                adminId, action, target, detail == null ? "" : detail.substring(0, Math.min(500, detail.length())));
    }

    @Transactional
    public void auditAction(Long adminId, String action, String target, String detail) {
        audit(adminId, action, target, detail);
    }

    @Transactional
    public boolean changePassword(Long adminId, String currentPassword, String newPassword) {
        if (adminId == null || newPassword == null || newPassword.length() < 8 || newPassword.length() > 64) return false;
        String hash = jdbc.query("SELECT password_hash FROM admin_user WHERE id=?",
                (rs, i) -> rs.getString(1), adminId).stream().findFirst().orElse(null);
        if (hash == null || !passwordEncoder.matches(currentPassword == null ? "" : currentPassword, hash)) return false;
        jdbc.update("UPDATE admin_user SET password_hash=? WHERE id=?", passwordEncoder.encode(newPassword), adminId);
        audit(adminId, "ADMIN_PASSWORD_CHANGE", "admin:" + adminId, "password updated");
        return true;
    }

    @Transactional
    public int adjustPoints(Long userId, int delta) {
        return adjustPoints(null, userId, delta);
    }

    @Transactional
    public int adjustPoints(Long adminId, Long userId, int delta) {
        if (delta < -1_000_000 || delta > 1_000_000) {
            throw ApiException.badRequest("单次积分调整幅度须在 ±1000000 内");
        }
        User before = users.findById(userId).orElseThrow(() -> ApiException.notFound("用户不存在"));
        int updated = users.addPoints(userId, delta);
        if (adminId != null) {
            audit(adminId, "USER_POINTS_ADJUST", "user:" + userId,
                    "points " + before.getPoints() + " -> " + (before.getPoints() + delta) + " (delta " + delta + ")");
        }
        return updated;
    }

    @Transactional
    public int setBanned(Long userId, boolean banned) {
        return users.updateBanned(userId, banned);
    }

    @Transactional
    public int setBanned(Long adminId, Long userId, boolean banned) {
        User before = users.findById(userId).orElseThrow(() -> ApiException.notFound("用户不存在"));
        int updated = users.updateBanned(userId, banned);
        audit(adminId, banned ? "USER_BANNED" : "USER_UNBANNED", "user:" + userId,
                before.getUsername() + ": banned=" + banned);
        return updated;
    }

    /** 管理员修改个人信息与游戏属性/游戏信息，保留操作审计。 */
    @Transactional
    public User updateUserProfile(Long adminId, Long userId, String nickname, String shipId,
                                  int soundVolume, boolean motionEnabled) {
        User before = users.findById(userId).orElseThrow(() -> ApiException.notFound("用户不存在"));
        String nick = nickname == null ? "" : nickname.trim();
        if (nick.isEmpty() || nick.length() > 32) {
            throw ApiException.badRequest("昵称长度须为 1-32 个字符");
        }
        String ship = shipId == null ? "" : shipId.trim().toLowerCase(Locale.ROOT);
        if (!AuthService.PLAYABLE_SHIPS.contains(ship)) {
            throw ApiException.badRequest("未知飞船: " + shipId);
        }
        if (soundVolume < 0 || soundVolume > 100) {
            throw ApiException.badRequest("音量须在 0-100 之间");
        }
        users.updateProfile(userId, nick, ship, soundVolume, motionEnabled);
        audit(adminId, "USER_PROFILE_UPDATE", "user:" + userId,
                "nickname=" + nick + ", shipId=" + ship + ", soundVolume=" + soundVolume
                        + ", motionEnabled=" + motionEnabled + "; before nickname=" + before.getNickname()
                        + ", shipId=" + before.getShipId());
        return users.findById(userId).orElseThrow();
    }

    public List<com.snowrush.domain.RaceRecord> listRecords(String mode, Long userId, int limit) {
        if (userId != null) {
            return records.findByUser(userId, mode, limit);
        }
        return records.findAll(mode, limit);
    }

    public List<Announcement> listAnnouncements() {
        return announcements.listAll();
    }

    @Transactional
    public int addAnnouncement(Long adminId, String title, String content) {
        if (title == null || title.isBlank() || content == null || content.isBlank()) {
            throw ApiException.badRequest("标题和内容不能为空");
        }
        Announcement a = new Announcement();
        a.setTitle(title.trim());
        a.setContent(content.trim());
        a.setAdminId(adminId);
        int inserted = announcements.insert(a);
        audit(adminId, "ANNOUNCEMENT_CREATE", "announcement:" + a.getTitle(), "发布公告");
        return inserted;
    }

    @Transactional
    public int deleteAnnouncement(Long id) {
        return announcements.deleteById(id);
    }

    public int deleteAnnouncement(Long adminId, Long id) {
        int deleted = announcements.deleteById(id);
        audit(adminId, "ANNOUNCEMENT_DELETE", "announcement:" + id, "删除公告");
        return deleted;
    }

    public record AuditLog(long id, long adminId, String action, String target, String detail,
                           java.time.LocalDateTime createdAt) {}
}
