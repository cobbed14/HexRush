package com.snowrush.ops;

import com.snowrush.admin.AdminService;
import com.snowrush.common.ApiException;
import com.snowrush.payment.MockPaymentService;
import jakarta.servlet.http.HttpSession;
import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

/** J2EE/Spring Boot 运营端：需 SUPER_ADMIN 或 OPS 角色，不暴露给玩家。 */
@Controller
@RequestMapping("/ops")
public class OpsController {
    private final OpsService ops;
    private final AdminService admins;
    private final MockPaymentService payments;

    public OpsController(OpsService ops, AdminService admins, MockPaymentService payments) {
        this.ops = ops; this.admins = admins; this.payments = payments;
    }

    @GetMapping({"", "/"})
    public String dashboard(HttpSession session, Model model) {
        Long adminId;
        try {
            adminId = requireOps(session);
        } catch (ApiException e) {
            return "redirect:/admin/login";
        }
        Map<String, Object> m = ops.dashboard();
        model.addAttribute("m", m);
        model.addAttribute("adminId", adminId);
        model.addAttribute("role", admins.roleOf(adminId));
        model.addAttribute("reconciliations", ops.recentReconciliation(8));
        return "ops/dashboard";
    }

    @GetMapping("/metrics")
    @ResponseBody
    public Map<String, Object> metrics(HttpSession session) {
        requireOps(session);
        return ops.dashboard();
    }

    @PostMapping("/reconcile")
    public String reconcile(HttpSession session) {
        Long adminId = requireOps(session);
        payments.reconcile(adminId);
        return "redirect:/ops#orders";
    }

    private Long requireOps(HttpSession session) {
        Long id = (Long) session.getAttribute("adminId");
        if (id == null) throw ApiException.forbidden("请先登录运营端");
        admins.requireOpsRole(id);
        return id;
    }
}
