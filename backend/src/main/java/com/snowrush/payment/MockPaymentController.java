package com.snowrush.payment;

import com.snowrush.auth.AuthService;
import com.snowrush.domain.User;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.web.bind.annotation.*;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** 课程模拟支付沙箱 API；不接入真实支付，不产生真实扣款。 */
@RestController
@RequestMapping("/api/pay")
public class MockPaymentController {
    private final MockPaymentService payments;
    private final AuthService auth;

    public MockPaymentController(MockPaymentService payments, AuthService auth) {
        this.payments = payments;
        this.auth = auth;
    }

    public record CreateOrder(String productId, String idempotencyKey) {}
    public record PayOrder(String result) {}

    @GetMapping("/products")
    public Map<String, Object> products() {
        return Map.of("simulationOnly", true, "channel", MockPaymentService.CHANNEL,
                "notice", "课程模拟支付，仅用于演示订单、幂等、权益与对账，不产生真实扣款",
                "products", payments.products());
    }

    @PostMapping("/orders")
    public Map<String, Object> create(HttpServletRequest request, @RequestBody CreateOrder req,
                                      @RequestHeader(value = "Idempotency-Key", required = false) String headerKey) {
        User user = auth.requireUser(request);
        String key = headerKey == null || headerKey.isBlank() ? req.idempotencyKey() : headerKey;
        return payments.createOrder(user.getId(), req.productId(), key);
    }

    @GetMapping("/orders")
    public List<Map<String, Object>> orders(HttpServletRequest request) {
        return payments.listOrders(auth.requireUser(request).getId(), 100);
    }

    @PostMapping("/orders/{orderNo}/pay")
    public Map<String, Object> pay(HttpServletRequest request, @PathVariable String orderNo,
                                   @RequestBody(required = false) PayOrder req) {
        return payments.pay(auth.requireUser(request).getId(), orderNo, req == null ? "success" : req.result());
    }

    @PostMapping("/orders/{orderNo}/cancel")
    public Map<String, Object> cancel(HttpServletRequest request, @PathVariable String orderNo) {
        return payments.cancel(auth.requireUser(request).getId(), orderNo);
    }

    @GetMapping("/orders/{orderNo}/events")
    public Map<String, Object> events(HttpServletRequest request, @PathVariable String orderNo) {
        User user = auth.requireUser(request);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("orderNo", orderNo);
        out.put("events", payments.events(user.getId(), orderNo));
        return out;
    }

    @GetMapping("/entitlements")
    public List<MockPaymentService.Entitlement> entitlements(HttpServletRequest request) {
        return payments.entitlements(auth.requireUser(request).getId());
    }
}
