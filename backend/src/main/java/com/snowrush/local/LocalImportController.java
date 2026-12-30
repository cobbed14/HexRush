package com.snowrush.local;

import com.snowrush.common.ApiException;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Map;

/**
 * 桌面主进程（Node）专用的本机内部接口：导入旧版离线档案、认领旧密码。
 * 双重限制：调用方必须是回环地址，且请求头 X-Legacy-Token 与本次启动注入的随机令牌一致。
 * 令牌未配置（生产 MySQL 部署默认空）时整个接口直接拒绝。
 */
@RestController
@RequestMapping("/api/internal/legacy")
public class LocalImportController {

    private final LocalImportService service;
    private final String token;

    public LocalImportController(LocalImportService service,
                                 @Value("${snowrush.local-import.token:}") String token) {
        this.service = service;
        this.token = token == null ? "" : token.trim();
    }

    @PostMapping("/import")
    public Map<String, Object> importLegacy(@RequestBody(required = false) Map<String, Object> body,
                                             HttpServletRequest request) {
        requireTrusted(request);
        return service.importLegacy(body);
    }

    @PostMapping("/claim")
    public Map<String, Object> claim(@RequestBody(required = false) Map<String, Object> body,
                                     HttpServletRequest request) {
        requireTrusted(request);
        Object rawUser = body == null ? null : body.get("username");
        Object rawPass = body == null ? null : body.get("password");
        return service.claim(rawUser == null ? null : String.valueOf(rawUser),
                rawPass == null ? null : String.valueOf(rawPass));
    }

    private void requireTrusted(HttpServletRequest request) {
        if (!isLoopback(request.getRemoteAddr())) {
            throw ApiException.forbidden("仅允许本机调用档案迁移接口");
        }
        String supplied = request.getHeader("X-Legacy-Token");
        if (token.isEmpty() || supplied == null || !MessageDigest.isEqual(
                token.getBytes(StandardCharsets.UTF_8), supplied.getBytes(StandardCharsets.UTF_8))) {
            throw ApiException.forbidden("档案迁移令牌无效");
        }
    }

    private static boolean isLoopback(String addr) {
        return "127.0.0.1".equals(addr) || "::1".equals(addr) || "0:0:0:0:0:0:0:1".equals(addr);
    }
}
