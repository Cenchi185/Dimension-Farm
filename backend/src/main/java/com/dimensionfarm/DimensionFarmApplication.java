package com.dimensionfarm;

import java.util.Map;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@SpringBootApplication
@RestController
public class DimensionFarmApplication {
    // Spring Boot를 시작해 게임 API 요청을 받을 수 있게 한다.
    public static void main(String[] args) {
        SpringApplication.run(DimensionFarmApplication.class, args);
    }

    // 서버가 동작하는지 확인할 수 있는 상태 정보를 반환한다.
    @GetMapping("/api/health")
    public Map<String, String> health() {
        return Map.of("status", "ok");
    }
}
