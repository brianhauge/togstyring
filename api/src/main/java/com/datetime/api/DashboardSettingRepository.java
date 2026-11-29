package com.datetime.api;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

@Repository
public interface DashboardSettingRepository extends JpaRepository<DashboardSetting, String> {
}
