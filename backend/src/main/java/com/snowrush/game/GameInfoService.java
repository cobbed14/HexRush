package com.snowrush.game;

import com.snowrush.common.ApiException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.LinkedHashMap;
import java.util.Map;

/** 可运营修改的非敏感游戏信息（与单次成绩、用户私有资料分离）。 */
@Service
public class GameInfoService {
    private final JdbcTemplate jdbc;

    public GameInfoService(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public Map<String, Object> publicInfo() {
        Map<String, String> s = values();
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("gameTitle", s.get("game_title"));
        out.put("seasonLabel", s.get("season_label"));
        out.put("recommendedTrack", s.get("recommended_track"));
        out.put("recommendedTrackName", TrackCatalog.def(s.get("recommended_track")).nameZh());
        out.put("defaultRoomSize", Integer.parseInt(s.get("default_room_size")));
        out.put("serverNotice", s.get("server_notice"));
        out.put("tracks", TrackCatalog.TRACKS.values());
        return out;
    }

    public Map<String, String> values() {
        Map<String, String> out = defaults();
        jdbc.query("SELECT setting_key, setting_value FROM game_setting",
                rs -> { out.put(rs.getString("setting_key"), rs.getString("setting_value")); });
        return out;
    }

    @Transactional
    public Map<String, Object> update(long adminId, String gameTitle, String seasonLabel,
                                      String recommendedTrack, int defaultRoomSize, String serverNotice) {
        String title = clean(gameTitle, 48, "游戏名称");
        String season = clean(seasonLabel, 64, "赛季说明");
        String track = TrackCatalog.require(recommendedTrack);
        String notice = clean(serverNotice, 200, "全服公告提示");
        if (defaultRoomSize < 2 || defaultRoomSize > 8) {
            throw ApiException.badRequest("默认房间人数须在 2-8 之间");
        }
        upsert("game_title", title, adminId);
        upsert("season_label", season, adminId);
        upsert("recommended_track", track, adminId);
        upsert("default_room_size", String.valueOf(defaultRoomSize), adminId);
        upsert("server_notice", notice, adminId);
        return publicInfo();
    }

    private void upsert(String key, String value, long adminId) {
        Integer count = jdbc.queryForObject("SELECT COUNT(*) FROM game_setting WHERE setting_key=?", Integer.class, key);
        if (count != null && count > 0) {
            jdbc.update("UPDATE game_setting SET setting_value=?, updated_by=?, updated_at=CURRENT_TIMESTAMP WHERE setting_key=?",
                    value, adminId, key);
        } else {
            jdbc.update("INSERT INTO game_setting (setting_key,setting_value,updated_by) VALUES (?,?,?)", key, value, adminId);
        }
    }

    private static String clean(String raw, int max, String label) {
        String s = raw == null ? "" : raw.trim();
        if (s.isEmpty() || s.length() > max) throw ApiException.badRequest(label + "长度须为 1-" + max);
        return s;
    }

    private static Map<String, String> defaults() {
        Map<String, String> m = new LinkedHashMap<>();
        m.put("game_title", "HexRush 极速光轨");
        m.put("season_label", "v11.1 六赛道 · 桌面版 0.6.0");
        m.put("recommended_track", "aurora");
        m.put("default_room_size", "4");
        m.put("server_notice", "课程演示环境：单机离线可玩，局域网联机由房主内嵌服务提供。");
        return m;
    }
}
