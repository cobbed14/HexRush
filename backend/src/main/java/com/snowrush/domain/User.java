package com.snowrush.domain;

import java.time.LocalDateTime;

public class User {
    private Long id;
    private String username;
    private String passwordHash;
    private String nickname;
    private int points;
    private boolean banned;
    private String shipId;
    private int soundVolume;
    private boolean motionEnabled;
    private LocalDateTime createdAt;

    public Long getId() { return id; }
    public void setId(Long id) { this.id = id; }
    public String getUsername() { return username; }
    public void setUsername(String username) { this.username = username; }
    public String getPasswordHash() { return passwordHash; }
    public void setPasswordHash(String passwordHash) { this.passwordHash = passwordHash; }
    public String getNickname() { return nickname; }
    public void setNickname(String nickname) { this.nickname = nickname; }
    public int getPoints() { return points; }
    public void setPoints(int points) { this.points = points; }
    public boolean isBanned() { return banned; }
    public void setBanned(boolean banned) { this.banned = banned; }
    public String getShipId() { return shipId; }
    public void setShipId(String shipId) { this.shipId = shipId; }
    public int getSoundVolume() { return soundVolume; }
    public void setSoundVolume(int soundVolume) { this.soundVolume = soundVolume; }
    public boolean isMotionEnabled() { return motionEnabled; }
    public void setMotionEnabled(boolean motionEnabled) { this.motionEnabled = motionEnabled; }
    public LocalDateTime getCreatedAt() { return createdAt; }
    public void setCreatedAt(LocalDateTime createdAt) { this.createdAt = createdAt; }
}
