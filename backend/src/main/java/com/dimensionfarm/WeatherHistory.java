package com.dimensionfarm;

import com.fasterxml.jackson.annotation.JsonProperty;
import java.net.http.HttpClient;
import java.time.*;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;
import org.springframework.web.server.ResponseStatusException;

@Service
class WeatherHistory {
    static final int PERIOD = 900;
    // 시각을 해당 시각이 속한 15분 기상 구간의 시작점으로 맞춘다.
    static long floor(long second) { return Math.floorDiv(second, PERIOD) * PERIOD; }
    record Frame(long at, double temperature, double sunlight, double rain, double snow,
                 double precipitation, boolean day) {}
    private record Series(long[] time, @JsonProperty("temperature_2m") Double[] temperature,
                          @JsonProperty("shortwave_radiation") Double[] light, Double[] rain,
                          Double[] showers, Double[] snowfall, Double[] precipitation,
                          @JsonProperty("is_day") Integer[] day) {}
    private record Data(Series minutely_15, Series hourly) {}
    private final RestClient recent;
    private final RestClient archive;

    // 최근 날씨와 과거 날씨를 조회할 HTTP 클라이언트 및 API 주소를 준비한다.
    WeatherHistory(RestClient.Builder builder,
                   @Value("${farm.weather.history-url:https://api.open-meteo.com}") String url,
                   @Value("${farm.weather.archive-url:https://archive-api.open-meteo.com}") String archiveUrl) {
        var factory = new JdkClientHttpRequestFactory(HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(4)).build());
        factory.setReadTimeout(Duration.ofSeconds(12));
        recent = builder.requestFactory(factory).baseUrl(url).build();
        archive = builder.baseUrl(archiveUrl).build();
    }

    // 주어진 좌표와 기간의 기상 이력을 정산에 사용할 순서로 읽는다.
    List<Frame> read(double lat, double lon, long first, long last) {
        var frames = new ArrayList<Frame>();
        long boundary = LocalDate.now(ZoneOffset.UTC).minusDays(89).atStartOfDay().toEpochSecond(ZoneOffset.UTC);
        try {
            for (long from = first; from <= last;) {
                boolean old = from < boundary;
                long through = Math.min(last, from + 28L * 86400 - PERIOD);
                if (old) through = Math.min(through, boundary - PERIOD);
                fetch(lat, lon, from, through, old, frames);
                from = through + PERIOD;
            }
            return frames;
        } catch (RuntimeException ex) {
            // Throwing rolls back all game changes and keeps the cursor intact for a retry.
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Weather history unavailable", ex);
        }
    }

    // 기상 API에서 지정한 기간의 자료를 받아 정산용 시간 구간 목록에 추가한다.
    private void fetch(double lat, double lon, long from, long through, boolean old, List<Frame> output) {
        String fields = "temperature_2m,shortwave_radiation,rain,snowfall,precipitation,is_day" + (old ? "" : ",showers");
        var data = (old ? archive : recent).get().uri(uri -> uri.path(old ? "/v1/archive" : "/v1/forecast")
                .queryParam("latitude", lat).queryParam("longitude", lon)
                .queryParam("start_date", Instant.ofEpochSecond(from).atOffset(ZoneOffset.UTC).toLocalDate())
                .queryParam("end_date", Instant.ofEpochSecond(through).atOffset(ZoneOffset.UTC).toLocalDate())
                .queryParam(old ? "hourly" : "minutely_15", fields)
                .queryParam("timeformat", "unixtime").queryParam("timezone", "GMT").build())
                .retrieve().body(Data.class);
        Series s = old ? data.hourly : data.minutely_15;
        for (long at = from; at <= through; at += PERIOD) {
            // 과거 자료가 시간 단위이면 해당 정시의 값을 찾고, 누적 강수량은 15분 구간 네 개에 나눠 반영한다.
            int i = Arrays.binarySearch(s.time, old ? at - at % 3600 : at);
            if (i < 0) throw new IllegalStateException("Missing observation");
            int parts = old ? 4 : 1;
            // Split hourly accumulated depths, never multiply the original rain volume.
            double rain = (s.rain[i] + (old ? 0 : s.showers[i])) / parts;
            output.add(new Frame(at, s.temperature[i], Math.max(0, s.light[i]), rain,
                    s.snowfall[i] / parts, s.precipitation[i] / parts, s.day[i] == 1));
        }
    }
}
