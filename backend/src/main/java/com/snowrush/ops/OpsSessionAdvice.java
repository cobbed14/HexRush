package com.snowrush.ops;

import com.snowrush.common.ApiException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

@RestControllerAdvice(assignableTypes = OpsController.class)
public class OpsSessionAdvice {
    @ExceptionHandler(ApiException.class)
    public void handle(HttpServletRequest req, HttpServletResponse resp, ApiException ex) throws Exception {
        boolean page = "GET".equalsIgnoreCase(req.getMethod())
                && (req.getHeader("Accept") == null || req.getHeader("Accept").contains(MediaType.TEXT_HTML_VALUE));
        if (ex.getStatus() == 403 && page) {
            resp.sendRedirect("/admin/login");
            return;
        }
        resp.setStatus(ex.getStatus());
        resp.setContentType(MediaType.APPLICATION_JSON_VALUE);
        resp.setCharacterEncoding("UTF-8");
        resp.getWriter().write("{\"type\":\"error\",\"message\":\"" + ex.getMessage() + "\"}");
    }
}
