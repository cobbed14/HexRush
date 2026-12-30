package com.snowrush.config;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.Ordered;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.net.URI;

/** 管理/运营会话页基础安全头与跨站请求来源防护（API 使用 Bearer Token，不走 Cookie）。 */
@Configuration
public class AdminWebSecurityConfig {
    @Bean
    public FilterRegistrationBean<OncePerRequestFilter> adminWebSecurityFilter() {
        FilterRegistrationBean<OncePerRequestFilter> bean = new FilterRegistrationBean<>();
        bean.setOrder(Ordered.HIGHEST_PRECEDENCE + 20);
        bean.addUrlPatterns("/admin/*", "/ops/*");
        bean.setFilter(new OncePerRequestFilter() {
            @Override
            protected void doFilterInternal(HttpServletRequest req, HttpServletResponse res, FilterChain chain)
                    throws IOException, ServletException {
                res.setHeader("X-Content-Type-Options", "nosniff");
                res.setHeader("X-Frame-Options", "DENY");
                res.setHeader("Referrer-Policy", "no-referrer");
                res.setHeader("Cache-Control", "no-store");
                if ("POST".equalsIgnoreCase(req.getMethod()) && isCrossSite(req)) {
                    res.sendError(HttpServletResponse.SC_FORBIDDEN, "Cross-site admin POST rejected");
                    return;
                }
                chain.doFilter(req, res);
            }
        });
        return bean;
    }

    private static boolean isCrossSite(HttpServletRequest req) {
        String fetchSite = req.getHeader("Sec-Fetch-Site");
        if ("cross-site".equalsIgnoreCase(fetchSite)) return true;
        String origin = req.getHeader("Origin");
        if (origin == null || origin.isBlank() || "null".equalsIgnoreCase(origin)) return false;
        try {
            URI u = URI.create(origin);
            String host = u.getHost();
            int port = u.getPort() >= 0 ? u.getPort() : ("https".equalsIgnoreCase(u.getScheme()) ? 443 : 80);
            int reqPort = req.getServerPort();
            return host == null || !host.equalsIgnoreCase(req.getServerName()) || port != reqPort;
        } catch (Exception e) {
            return true;
        }
    }
}
