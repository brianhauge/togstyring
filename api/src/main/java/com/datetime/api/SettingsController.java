package com.datetime.api;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

// Dashboard settings shared by every viewer.
//   GET /api/settings            -> {"roundTripSeconds": 44}
//   PUT /api/settings {"roundTripSeconds": 50}
@RestController
@RequestMapping("/api/settings")
public class SettingsController {

    static final String ROUND_TRIP_KEY = "roundTripSeconds";
    static final int DEFAULT_ROUND_TRIP_SECONDS = 44;   // measured 29 Nov 2026
    static final int MIN_ROUND_TRIP_SECONDS = 5;
    static final int MAX_ROUND_TRIP_SECONDS = 3600;

    @Autowired
    private DashboardSettingRepository repository;

    @GetMapping
    public Map<String, Object> getSettings() {
        return Map.of(ROUND_TRIP_KEY, roundTripSeconds());
    }

    @PutMapping
    public ResponseEntity<?> updateSettings(@RequestBody Map<String, Object> body) {
        Object raw = body.get(ROUND_TRIP_KEY);
        if (!(raw instanceof Number n) || n.doubleValue() != Math.rint(n.doubleValue())
                || n.intValue() < MIN_ROUND_TRIP_SECONDS || n.intValue() > MAX_ROUND_TRIP_SECONDS) {
            return ResponseEntity.badRequest().body(Map.of("error",
                ROUND_TRIP_KEY + " must be a whole number of seconds between "
                    + MIN_ROUND_TRIP_SECONDS + " and " + MAX_ROUND_TRIP_SECONDS));
        }
        repository.save(new DashboardSetting(ROUND_TRIP_KEY, String.valueOf(n.intValue())));
        return ResponseEntity.ok(getSettings());
    }

    private int roundTripSeconds() {
        return repository.findById(ROUND_TRIP_KEY)
            .map(s -> {
                try {
                    return Integer.parseInt(s.getValue());
                } catch (NumberFormatException e) {
                    return DEFAULT_ROUND_TRIP_SECONDS;
                }
            })
            .orElse(DEFAULT_ROUND_TRIP_SECONDS);
    }
}
