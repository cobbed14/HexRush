package com.snowrush.ops;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import jakarta.annotation.PostConstruct;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;

/** 运营端本地日志环：挂到 Logback 根 Logger，仅保留最近若干条，不写公网。 */
@Component
public class RecentLogBuffer {
    private static final DateTimeFormatter TIME = DateTimeFormatter.ofPattern("HH:mm:ss")
            .withZone(ZoneId.systemDefault());
    private final ListAppender<ILoggingEvent> appender = new ListAppender<>();

    public record Entry(String time, String level, String logger, String message) {}

    @PostConstruct
    public void attach() {
        Logger root = (Logger) LoggerFactory.getLogger(org.slf4j.Logger.ROOT_LOGGER_NAME);
        appender.setName("hexrush-ops-ring");
        appender.setContext(root.getLoggerContext());
        appender.start();
        root.addAppender(appender);
    }

    public List<Entry> recent(int limit) {
        List<ILoggingEvent> snapshot;
        synchronized (appender.list) { snapshot = new ArrayList<>(appender.list); }
        int from = Math.max(0, snapshot.size() - Math.max(1, limit));
        List<Entry> out = new ArrayList<>();
        for (ILoggingEvent e : snapshot.subList(from, snapshot.size())) {
            String msg = e.getFormattedMessage();
            if (msg == null) msg = "";
            if (msg.length() > 320) msg = msg.substring(0, 320) + "…";
            String logger = e.getLoggerName() == null ? "" : e.getLoggerName();
            int dot = logger.lastIndexOf('.');
            if (dot >= 0) logger = logger.substring(dot + 1);
            out.add(new Entry(TIME.format(Instant.ofEpochMilli(e.getTimeStamp())),
                    e.getLevel() == null ? "INFO" : e.getLevel().toString(), logger, msg));
        }
        java.util.Collections.reverse(out);
        return out;
    }
}
