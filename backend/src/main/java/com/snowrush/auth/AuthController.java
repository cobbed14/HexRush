package com.snowrush.auth;

import com.snowrush.common.ApiException;
import com.snowrush.domain.User;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

@RestController
@RequestMapping("/api/auth")
public class AuthController {

    private final AuthService authService;
    private final JwtService jwtService;

    public AuthController(AuthService authService, JwtService jwtService) {
        this.authService = authService;
        this.jwtService = jwtService;
    }

    public record RegisterRequest(@NotBlank @Size(min = 3, max = 32) String username,
                                  @NotBlank @Size(min = 6, max = 64) String password,
                                  String nickname) {}

    public record LoginRequest(@NotBlank String username, @NotBlank String password) {}

    public record ProfileRequest(String nickname, String shipId, Integer soundVolume, Boolean motionEnabled) {}

    public record PasswordRequest(@NotBlank String currentPassword, @NotBlank String newPassword) {}

    @PostMapping("/register")
    public ResponseEntity<Map<String, Object>> register(@Valid @RequestBody RegisterRequest req) {
        User user = authService.register(req.username(), req.password(), req.nickname());
        String token = jwtService.issue(user.getId(), user.getUsername());
        return ResponseEntity.ok(Map.of("token", token, "user", userView(user)));
    }

    @PostMapping("/login")
    public ResponseEntity<Map<String, Object>> login(@Valid @RequestBody LoginRequest req) {
        User user = authService.login(req.username(), req.password());
        String token = jwtService.issue(user.getId(), user.getUsername());
        return ResponseEntity.ok(Map.of("token", token, "user", userView(user)));
    }

    @GetMapping("/me")
    public Map<String, Object> me(jakarta.servlet.http.HttpServletRequest request) {
        User user = authService.requireUser(request);
        return userView(user);
    }

    @PutMapping("/profile")
    public Map<String, Object> updateProfile(jakarta.servlet.http.HttpServletRequest request,
                                              @RequestBody ProfileRequest req) {
        User current = authService.requireUser(request);
        String nick = req.nickname() == null ? current.getNickname() : req.nickname();
        String ship = req.shipId() == null ? current.getShipId() : req.shipId();
        int volume = req.soundVolume() == null ? current.getSoundVolume() : req.soundVolume();
        boolean motion = req.motionEnabled() == null ? current.isMotionEnabled() : req.motionEnabled();
        return userView(authService.updateProfile(current.getId(), nick, ship, volume, motion));
    }

    @PostMapping("/password")
    public Map<String, Object> changePassword(jakarta.servlet.http.HttpServletRequest request,
                                               @Valid @RequestBody PasswordRequest req) {
        User current = authService.requireUser(request);
        authService.changePassword(current.getId(), req.currentPassword(), req.newPassword());
        return Map.of("ok", true, "message", "密码已更新");
    }

    private static Map<String, Object> userView(User user) {
        return Map.of("id", user.getId(), "username", user.getUsername(),
                "nickname", user.getNickname(), "points", user.getPoints(),
                "shipId", user.getShipId(), "soundVolume", user.getSoundVolume(),
                "motionEnabled", user.isMotionEnabled());
    }
}
