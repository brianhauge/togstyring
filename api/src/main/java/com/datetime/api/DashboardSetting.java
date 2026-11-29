package com.datetime.api;

import jakarta.persistence.*;

// Key/value store for dashboard settings (e.g. the train's round-trip time),
// so a change made on one device applies to everyone viewing the dashboard.
@Entity
@Table(name = "dashboard_settings")
public class DashboardSetting {

    @Id
    @Column(name = "setting_key", length = 64)
    private String key;

    @Column(name = "setting_value", nullable = false)
    private String value;

    public DashboardSetting() {
    }

    public DashboardSetting(String key, String value) {
        this.key = key;
        this.value = value;
    }

    public String getKey() {
        return key;
    }

    public String getValue() {
        return value;
    }

    public void setValue(String value) {
        this.value = value;
    }
}
