package com.snowrush.game;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

@RestController
@RequestMapping("/api/game")
public class GameInfoController {
    private final GameInfoService gameInfo;

    public GameInfoController(GameInfoService gameInfo) {
        this.gameInfo = gameInfo;
    }

    @GetMapping("/info")
    public Map<String, Object> info() {
        return gameInfo.publicInfo();
    }
}
