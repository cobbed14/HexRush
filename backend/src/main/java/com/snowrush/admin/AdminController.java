package com.snowrush.admin;

import com.snowrush.common.ApiException;
import com.snowrush.domain.Announcement;
import com.snowrush.domain.User;
import com.snowrush.game.GameInfoService;
import com.snowrush.game.TrackCatalog;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpSession;
import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.web.bind.annotation.*;

/**
 * 管理端：Thymeleaf 页面 + 会话鉴权。
 * 登录后 HttpSession 保存 adminId；未登录访问管理页跳回登录页。
 */
@Controller
@RequestMapping("/admin")
public class AdminController {

    private final AdminService adminService;
    private final GameInfoService gameInfoService;

    public AdminController(AdminService adminService, GameInfoService gameInfoService) {
        this.adminService = adminService;
        this.gameInfoService = gameInfoService;
    }

    @ModelAttribute("role")
    public String role(HttpSession session) {
        return adminService.roleOf((Long) session.getAttribute("adminId"));
    }

    @GetMapping("/login")
    public String loginPage() {
        return "admin/login";
    }

    @PostMapping("/login")
    public String login(@RequestParam String username, @RequestParam String password,
                         HttpServletRequest request) {
        Long id = adminService.login(username, password).orElse(null);
        if (id != null) {
            request.changeSessionId();
            request.getSession().setAttribute("adminId", id);
        }
        return id != null && AdminService.OPS.equals(adminService.roleOf(id))
                ? "redirect:/ops" : "redirect:/admin/users";
    }

    @GetMapping("/logout")
    public String logout(HttpSession session) {
        session.invalidate();
        return "redirect:/admin/login";
    }

    @GetMapping("/users")
    public String users(@RequestParam(required = false) String q, HttpSession session, Model model) {
        Long adminId = requireAdmin(session);
        model.addAttribute("users", adminService.listUsers(q, 200));
        model.addAttribute("q", q == null ? "" : q);
        model.addAttribute("adminId", adminId);
        return "admin/users";
    }

    @GetMapping("/users/{id}")
    public String userDetail(@PathVariable Long id, HttpSession session, Model model) {
        requireAdmin(session);
        User user = adminService.getUser(id)
                .orElseThrow(() -> ApiException.notFound("用户不存在"));
        model.addAttribute("user", user);
        model.addAttribute("userRecords", adminService.listRecords(null, id, 10));
        model.addAttribute("ships", com.snowrush.auth.AuthService.PLAYABLE_SHIPS);
        return "admin/user-detail";
    }

    @PostMapping("/users/{id}/points")
    public String adjustPoints(@PathVariable Long id, @RequestParam int delta,
                               HttpSession session) {
        Long adminId = requireAdmin(session);
        adminService.adjustPoints(adminId, id, delta);
        return "redirect:/admin/users/" + id;
    }

    @PostMapping("/users/{id}/ban")
    public String toggleBan(@PathVariable Long id, HttpSession session) {
        Long adminId = requireAdmin(session);
        User user = adminService.getUser(id)
                .orElseThrow(() -> ApiException.notFound("用户不存在"));
        adminService.setBanned(adminId, id, !user.isBanned());
        return "redirect:/admin/users/" + id;
    }

    @PostMapping("/users/{id}/profile")
    public String updateProfile(@PathVariable Long id,
                                @RequestParam String nickname,
                                @RequestParam String shipId,
                                @RequestParam int soundVolume,
                                @RequestParam(defaultValue = "false") boolean motionEnabled,
                                HttpSession session) {
        Long adminId = requireAdmin(session);
        adminService.updateUserProfile(adminId, id, nickname, shipId, soundVolume, motionEnabled);
        return "redirect:/admin/users/" + id;
    }

    @GetMapping("/game-info")
    public String gameInfoPage(HttpSession session, Model model,
                               @RequestParam(defaultValue = "false") boolean saved) {
        Long adminId = requireAdmin(session);
        model.addAttribute("info", gameInfoService.publicInfo());
        model.addAttribute("tracks", TrackCatalog.TRACKS.values());
        model.addAttribute("saved", saved);
        model.addAttribute("adminId", adminId);
        return "admin/game-info";
    }

    @PostMapping("/game-info")
    public String updateGameInfo(HttpSession session,
                                 @RequestParam String gameTitle,
                                 @RequestParam String seasonLabel,
                                 @RequestParam String recommendedTrack,
                                 @RequestParam int defaultRoomSize,
                                 @RequestParam String serverNotice) {
        Long adminId = requireAdmin(session);
        gameInfoService.update(adminId, gameTitle, seasonLabel, recommendedTrack, defaultRoomSize, serverNotice);
        adminService.auditAction(adminId, "GAME_INFO_UPDATE", "game_setting:public", "title=" + gameTitle + ", track=" + recommendedTrack);
        return "redirect:/admin/game-info?saved=true";
    }

    @GetMapping("/password")
    public String passwordPage(HttpSession session) {
        requireAdmin(session);
        return "admin/password";
    }

    @PostMapping("/password")
    public String changePassword(HttpSession session,
                                 @RequestParam String currentPassword,
                                 @RequestParam String newPassword,
                                 org.springframework.ui.Model model) {
        Long adminId = requireAdmin(session);
        boolean ok = adminService.changePassword(adminId, currentPassword, newPassword);
        model.addAttribute(ok ? "changed" : "error", true);
        return "admin/password";
    }

    @GetMapping("/records")
    public String records(@RequestParam(required = false) String mode,
                          @RequestParam(required = false) Long userId,
                          HttpSession session, Model model) {
        requireAdmin(session);
        model.addAttribute("records", adminService.listRecords(mode, userId, 200));
        model.addAttribute("mode", mode == null ? "" : mode);
        model.addAttribute("userId", userId == null ? "" : userId);
        return "admin/records";
    }

    @GetMapping("/announcements")
    public String announcements(HttpSession session, Model model) {
        Long adminId = requireAdmin(session);
        model.addAttribute("announcements", adminService.listAnnouncements());
        model.addAttribute("adminId", adminId);
        return "admin/announcements";
    }

    @PostMapping("/announcements")
    public String addAnnouncement(@RequestParam String title, @RequestParam String content,
                                  HttpSession session) {
        Long adminId = requireAdmin(session);
        adminService.addAnnouncement(adminId, title, content);
        return "redirect:/admin/announcements";
    }

    @PostMapping("/announcements/{id}/delete")
    public String deleteAnnouncement(@PathVariable Long id, HttpSession session) {
        Long adminId = requireAdmin(session);
        adminService.deleteAnnouncement(adminId, id);
        return "redirect:/admin/announcements";
    }

    private Long requireAdmin(HttpSession session) {
        Long adminId = (Long) session.getAttribute("adminId");
        if (adminId == null) {
            throw ApiException.forbidden("请先登录管理端");
        }
        adminService.requireAdminRole(adminId);
        return adminId;
    }
}
