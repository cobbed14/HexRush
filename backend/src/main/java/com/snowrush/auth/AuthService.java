package com.snowrush.auth;

import com.snowrush.common.ApiException;
import com.snowrush.domain.User;
import com.snowrush.repository.UserRepository;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.Optional;
import java.util.Set;

@Service
public class AuthService {

    public static final Set<String> PLAYABLE_SHIPS = Set.of("feisar", "overtone", "xstarfighter", "fighter", "ship03");

    private final UserRepository users;
    private final BCryptPasswordEncoder passwordEncoder;
    private final JwtService jwtService;

    public AuthService(UserRepository users, JwtService jwtService) {
        this.users = users;
        this.passwordEncoder = new BCryptPasswordEncoder(10);
        this.jwtService = jwtService;
    }

    @Transactional
    public User register(String username, String password, String nickname) {
        if (username == null || !username.matches("[A-Za-z0-9_]{3,32}")) {
            throw ApiException.badRequest("用户名须为 3-32 位字母数字下划线");
        }
        if (password == null || password.length() < 6 || password.length() > 64) {
            throw ApiException.badRequest("密码长度须为 6-64 位");
        }
        String nick = (nickname == null || nickname.isBlank())
                ? username : nickname.trim().substring(0, Math.min(32, nickname.trim().length()));
        Optional<User> existing = users.findByUsername(username);
        if (existing.isPresent()) {
            throw ApiException.conflict("用户名已存在");
        }
        User user = new User();
        user.setUsername(username);
        user.setPasswordHash(passwordEncoder.encode(password));
        user.setNickname(nick);
        users.insert(user);
        return users.findById(user.getId()).orElse(user);
    }

    @Transactional(readOnly = true)
    public User login(String username, String password) {
        User user = users.findByUsername(username)
                .orElseThrow(() -> ApiException.unauthorized("用户名或密码错误"));
        // 旧版离线档案导入的用户在首次用原密码登录前是占位哈希（非 BCrypt），直接按密码错误处理。
        String hash = user.getPasswordHash();
        boolean bcrypt = hash != null && hash.startsWith("$2");
        if (!bcrypt || !passwordEncoder.matches(password, hash)) {
            throw ApiException.unauthorized("用户名或密码错误");
        }
        if (user.isBanned()) {
            throw ApiException.forbidden("账号已被封禁");
        }
        return user;
    }

    /**
     * 从请求头解析当前用户；未认证抛 401。
     */
    public User requireUser(HttpServletRequest request) {
        String header = request.getHeader("Authorization");
        if (header == null || !header.startsWith("Bearer ")) {
            throw ApiException.unauthorized("缺少 Bearer token");
        }
        return requireUser(header.substring(7));
    }

    public User requireUser(String token) {
        try {
            var claims = jwtService.parse(token);
            long userId = Long.parseLong(claims.getSubject());
            return requireUserById(userId);
        } catch (ApiException e) {
            // 封禁（403）/用户不存在（401）原样透出
            throw e;
        } catch (RuntimeException e) {
            // 签名错误、过期、格式非法：统一按未认证处理，避免落到 500
            throw ApiException.unauthorized("登录已失效，请重新登录");
        }
    }

    /**
     * WebSocket 网关用：按 userId 取用户。
     * 封禁用户在登录时被拒，但其已签发的 token 在有效期内仍可用——
     * 这里同步拦截，保证封禁立即生效（包括 WS 分数提交）。
     */
    public User requireUserById(long userId) {
        User user = users.findById(userId)
                .orElseThrow(() -> ApiException.unauthorized("用户不存在或 token 已失效"));
        if (user.isBanned()) {
            throw ApiException.forbidden("账号已被封禁");
        }
        return user;
    }

    /** 用户自助修改个人信息与游戏偏好。 */
    @Transactional
    public User updateProfile(long userId, String nickname, String shipId, int soundVolume, boolean motionEnabled) {
        User current = users.findById(userId).orElseThrow(() -> ApiException.notFound("用户不存在"));
        String nick = nickname == null ? "" : nickname.trim();
        if (nick.isEmpty() || nick.length() > 32) {
            throw ApiException.badRequest("昵称长度须为 1-32 个字符");
        }
        String ship = shipId == null ? "" : shipId.trim().toLowerCase(java.util.Locale.ROOT);
        if (!PLAYABLE_SHIPS.contains(ship)) {
            throw ApiException.badRequest("未知飞船: " + shipId);
        }
        if (soundVolume < 0 || soundVolume > 100) {
            throw ApiException.badRequest("音量须在 0-100 之间");
        }
        users.updateProfile(current.getId(), nick, ship, soundVolume, motionEnabled);
        return users.findById(current.getId()).orElseThrow();
    }

    /** 用户校验当前密码后自助改密。 */
    @Transactional
    public void changePassword(long userId, String currentPassword, String newPassword) {
        User current = users.findById(userId).orElseThrow(() -> ApiException.notFound("用户不存在"));
        if (currentPassword == null || !passwordEncoder.matches(currentPassword, current.getPasswordHash())) {
            throw ApiException.badRequest("当前密码不正确");
        }
        if (newPassword == null || newPassword.length() < 6 || newPassword.length() > 64) {
            throw ApiException.badRequest("新密码长度须为 6-64 位");
        }
        if (passwordEncoder.matches(newPassword, current.getPasswordHash())) {
            throw ApiException.badRequest("新密码不能与当前密码相同");
        }
        users.updatePassword(userId, passwordEncoder.encode(newPassword));
    }
}
