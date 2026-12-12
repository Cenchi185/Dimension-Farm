package com.dimensionfarm;

import com.fasterxml.jackson.annotation.JsonProperty;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.StringJoiner;
import java.net.http.HttpClient;
import java.time.Duration;
import org.springframework.http.HttpStatus;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import org.springframework.web.server.ResponseStatusException;

@RestController
public class WeatherController {
    private static final String CURRENT_FIELDS =
            "temperature_2m,relative_humidity_2m,rain,showers,snowfall,precipitation,shortwave_radiation,is_day";

    private static final int GRID_ROWS = 5;
    private static final int GRID_COLUMNS = 8;
    private final LinkedHashMap<GridBounds, CachedGrid> gridCache = new LinkedHashMap<>(24, .75f, true);
    private final RestClient forecast;

    // 외부 기상 API를 호출할 HTTP 클라이언트를 준비한다.
    public WeatherController(RestClient.Builder builder) {
        var httpClient = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(4)).build();
        var requestFactory = new JdkClientHttpRequestFactory(httpClient);
        requestFactory.setReadTimeout(Duration.ofSeconds(8));
        forecast = builder.baseUrl("https://api.open-meteo.com")
                .requestFactory(requestFactory)
                .build();
    }

    // 지정한 위도와 경도의 기온·일사량·강수량 등 현재 날씨를 조회한다.
    @GetMapping("/api/weather")
    public Weather weather(@RequestParam double latitude, @RequestParam double longitude) {
        if (!Double.isFinite(latitude) || latitude < -90 || latitude > 90
                || !Double.isFinite(longitude) || longitude < -180 || longitude > 180) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Coordinates outside supported range");
        }

        Forecast response;
        try {
            response = forecast.get()
                    .uri(uri -> uri.path("/v1/forecast")
                            .queryParam("latitude", latitude)
                            .queryParam("longitude", longitude)
                            .queryParam("current", CURRENT_FIELDS)
                            .queryParam("timezone", "auto")
                            .build())
                    .retrieve()
                    .body(Forecast.class);
        } catch (RestClientException exception) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Weather provider unavailable", exception);
        }

        if (response == null || response.timezone() == null || response.current() == null) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Weather provider returned incomplete data");
        }
        var current = response.current();
        if (current.time() == null || current.interval() == null || current.interval() <= 0
                || current.temperature() == null || current.humidity() == null || current.rain() == null
                || current.snowfall() == null || current.precipitation() == null || current.radiation() == null || current.isDay() == null) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Weather provider returned incomplete data");
        }

        return new Weather(latitude, longitude, response.timezone(), current.time(), current.interval(),
                current.temperature(), current.humidity(), current.rain().add(current.showers() == null ? BigDecimal.ZERO : current.showers()),
                current.snowfall(), current.precipitation(),
                current.radiation(), current.isDay() == 1);
    }

    private record City(String name, double latitude, double longitude) {}
    public record Candidate(String name, double latitude, double longitude, double temperature,
                            double radiation, BigDecimal rainfallMm, String observedAt) {}
    private static final List<City> CITIES = List.of(
            new City("서울", 37.57, 126.98),
            new City("도쿄", 35.68, 139.69),
            new City("타이베이", 25.04, 121.56),
            new City("방콕", 13.76, 100.5),
            new City("하노이", 21.03, 105.85),
            new City("자카르타", -6.21, 106.85),
            new City("마닐라", 14.6, 120.98),
            new City("뉴델리", 28.61, 77.21),
            new City("벵갈루루", 12.97, 77.59),
            new City("두바이", 25.2, 55.27),
            new City("알마티", 43.24, 76.89),
            new City("베이징", 39.9, 116.4),
            new City("퍼스", -31.95, 115.86),
            new City("시드니", -33.87, 151.21),
            new City("브리즈번", -27.47, 153.03),
            new City("오클랜드", -36.85, 174.76),
            new City("수바", -18.14, 178.44),
            new City("호놀룰루", 21.31, -157.86),
            new City("밴쿠버", 49.28, -123.12),
            new City("샌프란시스코", 37.77, -122.42),
            new City("로스앤젤레스", 34.05, -118.24),
            new City("피닉스", 33.45, -112.07),
            new City("멕시코시티", 19.43, -99.13),
            new City("시카고", 41.88, -87.63),
            new City("마이애미", 25.76, -80.19),
            new City("뉴욕", 40.71, -74.01),
            new City("보고타", 4.71, -74.07),
            new City("리마", -12.05, -77.04),
            new City("산티아고", -33.45, -70.67),
            new City("부에노스아이레스", -34.6, -58.38),
            new City("상파울루", -23.55, -46.63),
            new City("마나우스", -3.12, -60.02),
            new City("리스본", 38.72, -9.14),
            new City("런던", 51.51, -0.13),
            new City("로마", 41.9, 12.5),
            new City("카이로", 30.04, 31.24),
            new City("다카르", 14.72, -17.47),
            new City("아크라", 5.6, -0.19),
            new City("나이로비", -1.29, 36.82),
            new City("케이프타운", -33.92, 18.42));
    private List<Candidate> recentCities = List.of();
    private Instant citiesExpire = Instant.EPOCH;

    // 작물 추천은 고정된 후보 도시를 비교한다. 지도 화면 범위를 나눈 격자와는 별개의 목록이다.
    @GetMapping("/api/weather/cities")
    public synchronized List<Candidate> cities() {
        if (citiesExpire.isAfter(Instant.now())) return recentCities;
        StringJoiner latitudes = new StringJoiner(",");
        StringJoiner longitudes = new StringJoiner(",");
        for (City city : CITIES) {
            latitudes.add(String.valueOf(city.latitude()));
            longitudes.add(String.valueOf(city.longitude()));
        }
        Forecast[] samples;
        try {
            samples = forecast.get().uri(uri -> uri.path("/v1/forecast")
                    .queryParam("latitude", latitudes.toString())
                    .queryParam("longitude", longitudes.toString())
                    .queryParam("current", "temperature_2m,shortwave_radiation,rain,showers")
                    .queryParam("timezone", "GMT").build()).retrieve().body(Forecast[].class);
        } catch (RestClientException exception) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "City weather unavailable", exception);
        }
        if (samples == null || samples.length != CITIES.size()) throw new ResponseStatusException(HttpStatus.BAD_GATEWAY);
        var result = new ArrayList<Candidate>();
        for (int i = 0; i < samples.length; i++) {
            City city = CITIES.get(i);
            Current c = samples[i] == null ? null : samples[i].current();
            if (c == null || c.time() == null || c.temperature() == null || c.radiation() == null || c.rain() == null) continue;
            result.add(new Candidate(city.name(), city.latitude(), city.longitude(), c.temperature(), c.radiation(),
                    c.rain().add(c.showers() == null ? BigDecimal.ZERO : c.showers()), c.time() + "Z"));
        }
        if (result.isEmpty()) throw new ResponseStatusException(HttpStatus.BAD_GATEWAY);
        recentCities = List.copyOf(result);
        citiesExpire = Instant.now().plus(Duration.ofMinutes(4));
        return recentCities;
    }

    // 같은 범위의 날씨는 4분간 재사용해 지도 레이어를 전환할 때 외부 API 호출을 줄인다.
    @GetMapping("/api/weather/grid")
    public WeatherGrid grid(@RequestParam double south, @RequestParam double west,
                            @RequestParam double north, @RequestParam double east) {
        if (!Double.isFinite(south) || !Double.isFinite(west) || !Double.isFinite(north)
                || !Double.isFinite(east) || south < -90 || north > 90 || west < -180 || east > 180
                || north - south < 0.01 || east - west < 0.01) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid map bounds");
        }
        GridBounds bounds = new GridBounds(south, west, north, east);
        synchronized (gridCache) {
            CachedGrid cached = gridCache.get(bounds);
            if (cached != null && cached.expiresAt().isAfter(Instant.now())) return cached.grid();
        }

        double cellHeight = (north - south) / GRID_ROWS;
        double cellWidth = (east - west) / GRID_COLUMNS;
        StringJoiner latitudes = new StringJoiner(",");
        StringJoiner longitudes = new StringJoiner(",");
        for (int row = 0; row < GRID_ROWS; row++) {
            for (int column = 0; column < GRID_COLUMNS; column++) {
                latitudes.add(String.valueOf(south + (row + 0.5) * cellHeight));
                longitudes.add(String.valueOf(west + (column + 0.5) * cellWidth));
            }
        }

        Forecast[] samples;
        try {
            samples = forecast.get()
                    .uri(uri -> uri.path("/v1/forecast")
                            .queryParam("latitude", latitudes.toString())
                            .queryParam("longitude", longitudes.toString())
                            .queryParam("current", "rain,showers,shortwave_radiation")
                            .queryParam("cell_selection", "nearest")
                            .queryParam("timezone", "GMT")
                            .build())
                    .retrieve()
                    .body(Forecast[].class);
        } catch (RestClientException exception) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Weather grid provider unavailable", exception);
        }
        if (samples == null || samples.length != GRID_ROWS * GRID_COLUMNS) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Weather provider returned incomplete grid");
        }

        List<WeatherCell> cells = new ArrayList<>(samples.length);
        String observedAt = null;
        for (int row = 0; row < GRID_ROWS; row++) {
            for (int column = 0; column < GRID_COLUMNS; column++) {
                Forecast sample = samples[row * GRID_COLUMNS + column];
                Current current = sample == null ? null : sample.current();
                if (current == null || current.time() == null) continue;
                if (observedAt == null || current.time().compareTo(observedAt) < 0) observedAt = current.time();

                BigDecimal rainRate = null;
                if (current.rain() != null && current.interval() != null && current.interval() > 0) {
                    BigDecimal showers = current.showers() == null ? BigDecimal.ZERO : current.showers();
                    rainRate = current.rain().add(showers).multiply(BigDecimal.valueOf(3600))
                            .divide(BigDecimal.valueOf(current.interval()), 3, RoundingMode.HALF_UP);
                }
                if (rainRate == null && current.radiation() == null) continue;
                cells.add(new WeatherCell(
                        south + row * cellHeight, west + column * cellWidth,
                        south + (row + 1) * cellHeight, west + (column + 1) * cellWidth,
                        rainRate, current.radiation()));
            }
        }
        if (cells.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Weather grid contains no measurements");
        }

        WeatherGrid grid = new WeatherGrid(observedAt + "Z", List.copyOf(cells));
        synchronized (gridCache) {
            gridCache.put(bounds, new CachedGrid(grid, Instant.now().plus(Duration.ofMinutes(4))));
            if (gridCache.size() > 24) gridCache.pollFirstEntry();
        }
        return grid;
    }

    private record GridBounds(double south, double west, double north, double east) {}
    private record CachedGrid(WeatherGrid grid, Instant expiresAt) {}
    public record WeatherCell(double south, double west, double north, double east,
                              BigDecimal rainRate, Double radiation) {}
    public record WeatherGrid(String observedAt, List<WeatherCell> cells) {}

    private record Forecast(String timezone, Current current) {}

    private record Current(
            String time,
            Integer interval,
            @JsonProperty("temperature_2m") Double temperature,
            @JsonProperty("relative_humidity_2m") Integer humidity,
            BigDecimal rain,
            BigDecimal showers,
            BigDecimal snowfall,
            BigDecimal precipitation,
            @JsonProperty("shortwave_radiation") Double radiation,
            @JsonProperty("is_day") Integer isDay
    ) {}

    public record Weather(
            double latitude, double longitude, String timezone, String localTime, int intervalSeconds,
            double temperatureC, int relativeHumidity, BigDecimal rainfallMm,
            BigDecimal snowfallCm, BigDecimal precipitationMm,
            double shortwaveRadiation, boolean daytime
    ) {}
}
