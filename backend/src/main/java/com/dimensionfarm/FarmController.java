package com.dimensionfarm;

import java.math.BigDecimal;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.DateTimeException;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.util.List;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/farm")
public class FarmController {
    private static final int LITRES_PER_WATERING = 2;
    private static final DryingSettings DRYING = new DryingSettings(10, 80);
    private static final BigDecimal RESERVOIR_EXPANSION_LITRES = BigDecimal.valueOf(150);
    private static final BigDecimal MAX_RESERVOIR_CAPACITY = BigDecimal.valueOf(900);
    private static final int MAX_FARM_WIDTH = 12;
    private final JdbcClient jdbc;
    private final OrderService orders;
    private final FarmClock clock;

    // 농장 요청을 처리할 DB 도구, 주문 서비스와 성장 정산 서비스를 받는다.
    public FarmController(JdbcClient jdbc, OrderService orders, FarmClock clock) {
        this.jdbc = jdbc;
        this.orders = orders;
        this.clock = clock;
    }

    // 농장을 열면 마지막 정산 이후의 변화를 먼저 계산하고 현재 상태를 반환한다.
    @GetMapping
    @Transactional
    public FarmState farm() {
        long farmId = lockFarm();
        FarmClock.Report report = clock.settle(farmId);
        return readFarm(farmId, report);
    }

    // 로그인한 회원의 농장을 찾아 주문서 목록을 요청한다.
    @GetMapping("/orders")
    @Transactional
    public OrderService.Board orders() {
        return orders.board(lockFarm());
    }

    // 지정한 의뢰를 수락하도록 주문 서비스에 요청하고 갱신된 목록을 반환한다.
    @PostMapping("/orders/{orderId}/accept")
    @Transactional
    public OrderService.Board acceptOrder(@PathVariable long orderId) {
        return orders.accept(lockFarm(), orderId);
    }

    // 지정한 의뢰를 포기하도록 주문 서비스에 요청하고 남은 목록을 반환한다.
    @PostMapping("/orders/{orderId}/abandon")
    @Transactional
    public OrderService.Board abandonOrder(@PathVariable long orderId) {
        return orders.abandon(lockFarm(), orderId);
    }

    // 납품할 의뢰 번호와 선택 방식을 주문 서비스로 전달한다.
    @PostMapping("/orders/{orderId}/deliver")
    @Transactional
    public OrderService.Board deliverOrder(@PathVariable long orderId,
                                          @RequestBody OrderService.DeliveryRequest request) {
        return orders.deliver(lockFarm(), orderId, request);
    }

    // 한 칸의 좌표로 받은 파종 요청을 처리한다. 여러 칸을 연속 클릭할 때는 applyPlotActions를 사용한다.
    @PostMapping("/plots/{x}/{y}/plant")
    @Transactional
    public FarmState plant(@PathVariable int x, @PathVariable int y,
                           @RequestParam(defaultValue = "WHEAT") String crop) {
        long farmId = lockFarm();
        long tileId = findTile(farmId, x, y);
        clock.settle(farmId);
        if (!plantPlot(farmId, tileId, crop)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Plot occupied or seed unavailable");
        }
        irrigate(farmId);
        return readFarm(farmId);
    }

    // 한 칸에 물을 주고 바뀐 농장 상태를 반환한다.
    @PostMapping("/plots/{x}/{y}/water")
    @Transactional
    public FarmState water(@PathVariable int x, @PathVariable int y) {
        long farmId = lockFarm();
        long tileId = findTile(farmId, x, y);
        clock.settle(farmId);
        if (!waterPlot(farmId, tileId)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Reservoir too low or plot already saturated");
        }
        return readFarm(farmId);
    }

    // 화면이 보낸 작업을 순서대로 처리한다. 파종은 plantPlot에 맡기고 최신 농장 상태와 성공·건너뛴 건수를 돌려준다.
    @PostMapping("/plots/actions")
    @Transactional
    public PlotBatchResult applyPlotActions(@RequestBody List<PlotAction> actions) {
        if (actions.isEmpty() || actions.size() > 64 || actions.stream().anyMatch(action ->
                action == null || action.kind() == null || !List.of("plant", "water", "dry", "sprinkler", "quality", "speed", "remove").contains(action.kind())
                        || ("plant".equals(action.kind()) && (action.crop() == null || action.crop().isBlank())))) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid plot actions");
        }
        long farmId = lockFarm();
        clock.settle(farmId);
        // 한 묶음은 시작할 때 한 번만 정산한다. 앞선 작업이 쓴 씨앗과 물은 다음 작업에서 바로 차감된 상태다.
        int applied = 0;
        for (PlotAction action : actions) {
            long tile = findTile(farmId, action.x(), action.y());
            boolean changed = switch (action.kind()) {
                case "plant" -> plantPlot(farmId, tile, action.crop());
                case "water" -> waterPlot(farmId, tile);
                case "dry" -> dryPlot(farmId, tile);
                case "sprinkler", "quality", "speed", "remove" -> equip(farmId, tile, action.kind());
                default -> throw new IllegalStateException("Unexpected plot action");
            };
            if (changed) applied++;
        }
        irrigate(farmId);
        // 이 반환값이 브라우저에서 await requestFarm(...)으로 받는 result다.
        return new PlotBatchResult(readFarm(farmId), applied, actions.size() - applied);
    }

    private static final java.util.Map<String, Integer> PRICES = java.util.Map.of(
            "sprinkler", 45, "quality", 2, "speed", 3);

    // 상점에서 한 묶음을 살 때 실제로 지급할 아이템 개수를 구한다.
    private static int packSize(String code) {
        return code.equals("sprinkler") ? 1 : 5;
    }

    // 구매 수량이 허용 범위를 벗어나면 거래를 중단한다.
    private void validateCount(int quantity) {
        if (quantity < 1 || quantity > 999) throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
    }

    // 골드를 차감하고 구매한 묶음 수에 맞춰 비료나 장비를 창고에 더한다.
    @PostMapping("/shop/supplies/{code}")
    @Transactional
    public FarmState buySupply(@PathVariable String code, @RequestParam(defaultValue = "1") int quantity) {
        validateCount(quantity);
        if (!PRICES.containsKey(code)) throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        long farmId = lockFarm();
        int changed = jdbc.sql("""
                WITH paid AS (
                    UPDATE farms SET gold = gold - :cost WHERE id = :farm AND gold >= :cost RETURNING id
                )
                UPDATE farm_supplies s SET quantity = quantity + :count FROM paid
                WHERE s.farm_id = paid.id AND s.code = :code
                """).param("farm", farmId).param("cost", PRICES.get(code) * quantity)
                .param("count", quantity * packSize(code)).param("code", code).update();
        if (changed != 1) throw new ResponseStatusException(HttpStatus.CONFLICT);
        clock.settle(farmId);
        return readFarm(farmId);
    }

    // 비료와 스프링클러는 같은 칸의 장비 슬롯을 사용하므로 설치와 회수 조건을 구분한다.
    private boolean equip(long farmId, long tile, String kind) {
        if (kind.equals("remove")) {
            return jdbc.sql("""
                    WITH removed AS (
                        UPDATE farm_tiles SET equipment = NULL
                        WHERE id = :tile AND farm_id = :farm AND equipment = 'sprinkler' RETURNING farm_id
                    )
                    UPDATE farm_supplies s SET quantity = quantity + 1 FROM removed
                    WHERE s.farm_id = removed.farm_id AND s.code = 'sprinkler'
                    """).param("farm", farmId).param("tile", tile).update() == 1;
        }
        return jdbc.sql("""
                WITH used AS (
                    UPDATE farm_supplies SET quantity = quantity - 1
                    WHERE farm_id = :farm AND code = :kind AND quantity > 0
                      AND EXISTS (SELECT 1 FROM farm_tiles WHERE farm_id = :farm AND id = :tile AND equipment IS NULL)
                      AND NOT EXISTS (SELECT 1 FROM crop_instances WHERE tile_id = :tile
                                      AND (:kind = 'sprinkler' OR matured_at IS NOT NULL))
                    RETURNING farm_id
                )
                UPDATE farm_tiles t SET equipment = :kind FROM used WHERE t.farm_id = used.farm_id AND t.id = :tile
                """).param("farm", farmId).param("tile", tile).param("kind", kind).update() == 1;
    }

    // Farm lock serializes water use. EXISTS avoids double watering when ranges overlap.
    // 스프링클러 범위가 겹쳐도 급수 대상은 밭 한 칸당 한 번만 센다.
    private void irrigate(long farmId) {
        jdbc.sql("""
                WITH targets AS (
                    SELECT t.id FROM farm_tiles t JOIN crop_instances i ON i.tile_id = t.id
                    JOIN crop_types c ON c.id = i.crop_type_id
                    WHERE t.farm_id = :farm AND i.matured_at IS NULL AND t.soil_moisture < c.moisture_min
                      AND EXISTS (SELECT 1 FROM farm_tiles s WHERE s.farm_id = :farm AND s.equipment = 'sprinkler'
                                  AND abs(t.x-s.x) <= 1 AND abs(t.y-s.y) <= 1)
                    ORDER BY t.soil_moisture, t.id
                    LIMIT (SELECT floor(water_amount)::int FROM farm_reservoirs WHERE farm_id = :farm)
                ), watered AS (
                    UPDATE farm_tiles SET soil_moisture = LEAST(100, soil_moisture + 20)
                    WHERE id IN (SELECT id FROM targets) RETURNING id
                )
                UPDATE farm_reservoirs SET water_amount = water_amount - (SELECT count(*) FROM watered)
                WHERE farm_id = :farm AND EXISTS (SELECT 1 FROM watered)
                """).param("farm", farmId).update();
    }

    // 농장·칸·품종을 받아 씨앗 1개를 차감하고 심은 시각을 기록한다. 실제로 심었으면 호출한 함수에 true를 돌려준다.
    private boolean plantPlot(long farmId, long tileId, String crop) {
        int planted = jdbc.sql("""
                WITH seed AS (
                    UPDATE inventory_items i
                    SET quantity = i.quantity - 1
                    FROM crop_types c
                    WHERE i.farm_id = :farm AND i.crop_type_id = c.id AND c.code = :crop
                      AND i.item_kind = 'SEED' AND i.quantity > 0 AND farm_unlocked(:farm, c)
                      AND NOT EXISTS (SELECT 1 FROM crop_instances WHERE tile_id = :tile)
                      AND NOT EXISTS (SELECT 1 FROM farm_tiles WHERE id = :tile AND equipment = 'sprinkler')
                    RETURNING i.crop_type_id
                )
                INSERT INTO crop_instances (tile_id, crop_type_id, planted_at, growth_checked_at)
                SELECT :tile, crop_type_id, statement_timestamp(), statement_timestamp() FROM seed
                """).param("farm", farmId).param("tile", tileId).param("crop", crop).update();
        // 재배 기록을 한 건 추가했으면 true다. 연속 파종에서는 이 값으로 성공한 칸을 센다.
        return planted == 1;
    }

    // 저수지에서 물을 사용해 해당 칸의 수분을 올리고 실제 급수 여부를 반환한다.
    private boolean waterPlot(long farmId, long tileId) {
        int watered = jdbc.sql("""
                WITH drawn AS (
                    UPDATE farm_reservoirs
                    SET water_amount = water_amount - :litres
                    WHERE farm_id = :farm AND water_amount >= :litres
                      AND EXISTS (SELECT 1 FROM farm_tiles WHERE id = :tile AND equipment IS DISTINCT FROM 'sprinkler' AND soil_moisture < 100)
                    RETURNING farm_id
                )
                UPDATE farm_tiles SET soil_moisture = LEAST(100, soil_moisture + 20)
                FROM drawn WHERE farm_tiles.id = :tile AND farm_tiles.farm_id = drawn.farm_id
                """).param("farm", farmId).param("tile", tileId).param("litres", LITRES_PER_WATERING).update();
        return watered == 1;
    }

    // 일사량 등 건조 조건을 확인해 해당 칸의 수분을 낮추고 변경 여부를 반환한다.
    private boolean dryPlot(long farmId, long tileId) {
        int dried = jdbc.sql("""
                UPDATE farm_tiles t
                SET soil_moisture = GREATEST(0, t.soil_moisture - :amount)
                FROM farms f
                WHERE t.id = :tile AND t.farm_id = :farm AND f.id = t.farm_id
                  AND t.equipment IS DISTINCT FROM 'sprinkler' AND t.soil_moisture > 0 AND f.growth_sunlight >= :sunlight
                """).param("farm", farmId).param("tile", tileId)
                .param("amount", DRYING.moisturePerUse()).param("sunlight", DRYING.minimumSunlight()).update();
        return dried == 1;
    }

    // 확장할 방향의 현재 칸 수로 다음 확장 비용을 구한다.
    private Integer expansionPrice(int width) {
        return width >= MAX_FARM_WIDTH ? null : 100 + 60 * Math.max(0, width - 4);
    }

    // 확장 방향에 따라 새 행 또는 열만 추가한다. 기존 칸의 좌표와 재배 기록은 그대로 유지한다.
    @PostMapping("/shop/expand")
    @Transactional
    public FarmState expandFarm(@RequestParam(defaultValue = "false") boolean vertical) {
        long farmId = lockFarm();
        clock.settle(farmId);
        int width = jdbc.sql("SELECT CASE WHEN :vertical THEN height ELSE width END FROM farms WHERE id = :farm").param("vertical", vertical)
                .param("farm", farmId).query(Integer.class).single();
        Integer price = expansionPrice(width);
        if (price == null) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Farm width limit reached");
        }
        int added = jdbc.sql("""
                WITH expanded AS (
                    UPDATE farms SET width = width + CASE WHEN :vertical THEN 0 ELSE 1 END,
                        height = height + CASE WHEN :vertical THEN 1 ELSE 0 END, gold = gold - :price
                    WHERE id = :farm AND gold >= :price
                    RETURNING id, width, height
                )
                INSERT INTO farm_tiles (farm_id, x, y, soil_moisture)
                SELECT id, CASE WHEN :vertical THEN n ELSE width - 1 END,
                       CASE WHEN :vertical THEN height - 1 ELSE n END, 15
                FROM expanded CROSS JOIN generate_series(0, (CASE WHEN :vertical THEN width ELSE height END) - 1) AS cells(n)
                """).param("farm", farmId).param("price", price).param("vertical", vertical).update();
        if (added == 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Not enough gold");
        }
        return readFarm(farmId);
    }

    // 골드를 사용해 저수지 용량을 한 단계 늘리고 농장 상태를 반환한다.
    @PostMapping("/shop/expand-reservoir")
    @Transactional
    public FarmState expandReservoir() {
        long farmId = lockFarm();
        clock.settle(farmId);
        Reservoir reservoir = readFarmDetails(farmId).reservoir();
        Integer price = reservoir.expansionPrice();
        if (price == null) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Reservoir capacity limit reached");
        }
        int expanded = jdbc.sql("""
                WITH paid AS (
                    UPDATE farms SET gold = gold - :price
                    WHERE id = :farm AND gold >= :price
                    RETURNING id
                )
                UPDATE farm_reservoirs r SET capacity = :capacity
                FROM paid WHERE r.farm_id = paid.id
                """).param("farm", farmId).param("price", price)
                .param("capacity", reservoir.nextCapacity()).update();
        if (expanded == 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Not enough gold");
        }
        return readFarm(farmId);
    }

    // 지정한 칸에 다 자란 작물이 있는지 확인해 수확한다.
    @PostMapping("/plots/{x}/{y}/harvest")
    @Transactional
    public FarmState harvest(@PathVariable int x, @PathVariable int y) {
        long farmId = lockFarm();
        long tileId = findTile(farmId, x, y);
        clock.settle(farmId);
        if (harvestMatureCrops(farmId, tileId) == 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "No mature crop on this plot");
        }
        return readFarm(farmId);
    }

    // 다 자란 작물을 한 번에 수확하고 농장 상태와 수확 개수를 반환한다.
    @PostMapping("/plots/harvest-all")
    @Transactional
    public HarvestResult harvestAll() {
        long farmId = lockFarm();
        clock.settle(farmId);
        int harvested = harvestMatureCrops(farmId, null);
        return new HarvestResult(readFarm(farmId), harvested);
    }

    // 칸 ID가 없으면 전체 수확이다. 실제로 삭제된 성숙 작물만 재고에 넣고 해당 칸의 비료를 지운다.
    private int harvestMatureCrops(long farmId, Long tileId) {
        int count = jdbc.sql("""
                WITH harvested AS (
                    DELETE FROM crop_instances c USING farm_tiles t
                    WHERE c.tile_id = t.id AND t.farm_id = :farm AND c.matured_at IS NOT NULL
                      AND (CAST(:tile AS bigint) IS NULL OR t.id = :tile)
                    RETURNING c.crop_type_id, c.final_quality, c.tile_id
                ), consumed AS (
                    UPDATE farm_tiles SET equipment = NULL WHERE id IN (SELECT tile_id FROM harvested)
                      AND equipment IN ('quality','speed')
                ), perfect AS (
                    UPDATE inventory_items i SET quantity = quantity + 3
                    WHERE i.farm_id = :farm AND i.item_kind = 'SEED'
                      AND EXISTS (SELECT 1 FROM harvested h WHERE h.crop_type_id = i.crop_type_id AND h.final_quality = 100)
                      AND NOT EXISTS (SELECT 1 FROM collection_entries e WHERE e.farm_id = :farm
                                      AND e.crop_type_id = i.crop_type_id AND e.best_quality = 100)
                ), recorded AS (
                    INSERT INTO collection_entries (farm_id, crop_type_id, best_quality)
                    SELECT :farm, crop_type_id, MAX(final_quality) FROM harvested GROUP BY crop_type_id
                    ON CONFLICT (farm_id, crop_type_id) DO UPDATE
                    SET best_quality = GREATEST(collection_entries.best_quality, EXCLUDED.best_quality)
                ), stored AS (
                    INSERT INTO inventory_items (farm_id, crop_type_id, item_kind, quality, quantity)
                    SELECT :farm, crop_type_id, 'HARVEST', final_quality, COUNT(*)::int
                    FROM harvested GROUP BY crop_type_id, final_quality
                    ON CONFLICT (farm_id, crop_type_id, quality) WHERE item_kind = 'HARVEST'
                    DO UPDATE SET quantity = inventory_items.quantity + EXCLUDED.quantity
                )
                SELECT COUNT(*) FROM harvested
                """).param("tile", tileId).param("farm", farmId).query(Integer.class).single();
        if (count > 0) {
            jdbc.sql("SELECT grant_catalog_rewards(:farm)").param("farm", farmId).query(Long.class).single();
        }
        return count;
    }

    private record SeedOffer(long id, int cost) {}
    public record SaleLine(String code, int quality, int quantity) {}
    public record SaleResult(FarmState farm, long proceeds) {}

    // 선택한 품질과 수량만큼 창고에서 빼고 판매 금액을 골드에 더한다.
    @PostMapping("/shop/sell")
    @Transactional
    public SaleResult sell(@RequestBody List<SaleLine> items) {
        if (items.isEmpty() || items.size() > 1010) throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        long farmId = lockFarm();
        long proceeds = 0;
        for (SaleLine item : items) {
            if (item == null || item.code() == null || item.quantity() <= 0 || item.quality() < 0 || item.quality() > 100)
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
            int unit = jdbc.sql("""
                    UPDATE inventory_items i SET quantity = i.quantity - :count
                    FROM crop_types c WHERE i.farm_id = :farm AND i.crop_type_id = c.id
                      AND i.item_kind = 'HARVEST' AND c.code = :code AND i.quality = :quality AND i.quantity >= :count
                    RETURNING market_base(c) + i.quality / 20
                    """).param("farm", farmId).param("code", item.code()).param("quality", item.quality())
                    .param("count", item.quantity()).query(Integer.class).optional()
                    .orElseThrow(() -> new ResponseStatusException(HttpStatus.CONFLICT, "Insufficient stock"));
            proceeds += (long) unit * item.quantity();
        }
        jdbc.sql("UPDATE farms SET gold = gold + :amount WHERE id = :farm")
                .param("amount", proceeds).param("farm", farmId).update();
        clock.settle(farmId);
        return new SaleResult(readFarm(farmId), proceeds);
    }

    // 씨앗 해금 여부와 보유 골드를 확인해 구매한 씨앗을 창고에 더한다.
    @PostMapping("/shop/seeds/{crop}")
    @Transactional
    public FarmState buySeed(@PathVariable String crop, @RequestParam(defaultValue = "1") int quantity) {
        validateCount(quantity);
        long farmId = lockFarm();
        SeedOffer offer = jdbc.sql("""
                SELECT i.id, c.seed_cost FROM inventory_items i JOIN crop_types c ON c.id = i.crop_type_id
                WHERE i.farm_id = :farm AND i.item_kind = 'SEED' AND c.code = :crop AND farm_unlocked(:farm, c)
                """).param("farm", farmId).param("crop", crop)
                .query((rs, row) -> new SeedOffer(rs.getLong(1), rs.getInt(2))).optional()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Seed not sold"));
        int paid = jdbc.sql("""
                UPDATE farms SET gold = gold - :price WHERE id = :farm AND gold >= :price
                """).param("farm", farmId).param("price", (long) offer.cost() * quantity).update();
        if (paid == 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Not enough gold");
        }
        jdbc.sql("UPDATE inventory_items SET quantity = quantity + :count WHERE id = :id").param("count", quantity)
                .param("id", offer.id()).update();
        clock.settle(farmId);
        return readFarm(farmId);
    }

    // 지역을 바꾸기 전에 기존 좌표로 경과 시간을 정산해 새 지역의 날씨가 과거에 적용되지 않게 한다.
    @PostMapping("/environment")
    @Transactional
    public FarmState updateEnvironment(@RequestBody EnvironmentUpdate update) {
        FarmLocation location = update.location();
        if (location != null && (location.latitude() == null || location.longitude() == null
                || location.latitude().abs().compareTo(BigDecimal.valueOf(90)) > 0
                || location.longitude().abs().compareTo(BigDecimal.valueOf(180)) > 0
                || location.region() == null || location.region().isBlank() || location.region().length() > 100)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid farm location");
        }
        boolean hasWeather = update.temperature() != null && update.sunlight() != null;
        if ((!hasWeather && (!update.initialize() || location == null
                || update.temperature() != null || update.sunlight() != null))
                || (hasWeather && (update.temperature().abs().compareTo(BigDecimal.valueOf(100)) > 0
                || update.sunlight().signum() < 0 || update.sunlight().compareTo(BigDecimal.valueOf(2000)) > 0))
                || ((update.initialize() || update.refresh()) && location == null)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid farm weather");
        }
        WeatherVisuals visuals = update.visuals();
        if (visuals != null) {
            validateWeatherVisuals(visuals, hasWeather);
        }
        long farmId = lockFarm();
        clock.settle(farmId);
        if (update.refresh()) return readFarm(farmId);
        jdbc.sql("""
                UPDATE farms SET growth_temperature = COALESCE(:temperature, growth_temperature),
                    growth_sunlight = COALESCE(:sunlight, growth_sunlight),
                    growth_latitude = COALESCE(:latitude, growth_latitude),
                    growth_longitude = COALESCE(:longitude, growth_longitude),
                    growth_region = COALESCE(:region, growth_region),
                    growth_weather_loaded = :weatherLoaded,
                    growth_weather_timezone = :timezone,
                    growth_weather_daytime = :daytime,
                    growth_weather_rainfall = :rainfall,
                    growth_weather_snowfall = :snowfall,
                    growth_weather_precipitation = :precipitation,
                    growth_weather_interval = :interval,
                    growth_weather_updated_at = CASE WHEN :hasVisuals THEN statement_timestamp() END,
                    evaporation_at = statement_timestamp(),
                    growth_rain_credited_mm = 0
                WHERE id = :farm AND (NOT :initialize OR growth_latitude IS NULL)
                  AND (growth_weather_updated_at IS NULL OR growth_latitude IS DISTINCT FROM :latitude
                       OR growth_longitude IS DISTINCT FROM :longitude)
                """).param("farm", farmId).param("temperature", update.temperature())
                .param("sunlight", update.sunlight()).param("latitude", location == null ? null : location.latitude())
                .param("longitude", location == null ? null : location.longitude())
                .param("region", location == null ? null : location.region()).param("initialize", update.initialize())
                .param("weatherLoaded", hasWeather)
                .param("timezone", visuals == null ? null : visuals.timezone())
                .param("daytime", visuals == null ? null : visuals.daytime())
                .param("rainfall", visuals == null ? null : visuals.rainfallMm())
                .param("snowfall", visuals == null ? null : visuals.snowfallCm())
                .param("precipitation", visuals == null ? null : visuals.precipitationMm())
                .param("interval", visuals == null ? null : visuals.intervalSeconds())
                .param("hasVisuals", visuals != null).update();
        return readFarm(farmId);
    }

    // 화면에서 보낸 날씨 값의 조합과 범위를 저장 전에 검사한다.
    private void validateWeatherVisuals(WeatherVisuals visuals, boolean hasWeather) {
        if (!hasWeather || visuals.timezone() == null || visuals.timezone().length() > 64
                || visuals.intervalSeconds() < 1 || visuals.intervalSeconds() > 86400
                || invalidPrecipitation(visuals.rainfallMm()) || invalidPrecipitation(visuals.snowfallCm())
                || invalidPrecipitation(visuals.precipitationMm())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid weather observation");
        }
        try {
            ZoneId.of(visuals.timezone());
        } catch (DateTimeException exception) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid weather time zone", exception);
        }
    }

    // 비·눈 등 강수 관련 값이 허용 범위를 벗어나는지 검사한다.
    private boolean invalidPrecipitation(BigDecimal value) {
        return value == null || value.signum() < 0 || value.compareTo(BigDecimal.valueOf(10000)) > 0;
    }

    // 인증된 회원의 농장 행을 트랜잭션 종료까지 잠가 동시 요청이 같은 골드나 재고를 이중으로 쓰지 못하게 한다.
    private long lockFarm() {
        return jdbc.sql("""
                SELECT id FROM farms WHERE user_id = :uid FOR UPDATE
                """).param("uid", Long.parseLong(org.springframework.security.core.context.SecurityContextHolder
                        .getContext().getAuthentication().getName())).query(Long.class).single();
    }

    // 화면에서 받은 가로·세로 좌표를 해당 농장의 DB 칸 ID로 바꾼다.
    private long findTile(long farmId, int x, int y) {
        return jdbc.sql("""
                SELECT id FROM farm_tiles WHERE farm_id = :farm AND x = :x AND y = :y
                """).param("farm", farmId).param("x", x).param("y", y).query(Long.class).optional()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Plot not found"));
    }

    // 밭 작업 직후에는 정산 보고서 없이 최신 농장 상태만 반환한다.
    private FarmState readFarm(long farmId) {
        return readFarm(farmId, null);
    }

    // 농장의 밭·재고·도감 등을 읽어 화면에 보낼 FarmState를 만든다.
    private FarmState readFarm(long farmId, FarmClock.Report report) {
        List<Plot> plots = jdbc.sql("""
                SELECT t.x, t.y, t.equipment, t.soil_moisture, c.code, c.name, c.moisture_min, c.moisture_max,
                       c.preferred_temperature_min, c.preferred_temperature_max, c.preferred_radiation_min,
                       c.growth_moisture_min, c.temperature_min, c.temperature_max, c.radiation_min,
                       ARRAY_REMOVE(ARRAY[
                           CASE WHEN t.soil_moisture < c.growth_moisture_min THEN 'water' END,
                           CASE WHEN f.growth_temperature < c.temperature_min THEN 'cold' END,
                           CASE WHEN f.growth_temperature > c.temperature_max THEN 'heat' END,
                           CASE WHEN f.growth_sunlight < c.radiation_min THEN 'sunlight' END
                       ], NULL) AS blockers,
                       ci.matured_at IS NOT NULL AS grown,
                       CEIL(GREATEST(0, c.base_growth_seconds - ci.evaluated_seconds)
                            / CASE WHEN t.equipment = 'speed' THEN 2 ELSE 1 END)::int AS remaining_seconds,
                       COALESCE(ci.growth_progress, 0)::int AS progress,
                       COALESCE(ci.final_quality,
                           ROUND(ci.quality_integral / NULLIF(ci.evaluated_seconds, 0)))::int AS quality,
                       farm_crop_quality(GREATEST(0, t.soil_moisture - ROUND(18.0 / c.base_growth_seconds, 4)
                           - evaporation(f.growth_sunlight, f.growth_weather_rainfall)), f.growth_temperature, f.growth_sunlight,
                           c.moisture_min, c.moisture_max, c.preferred_temperature_min,
                           c.preferred_temperature_max, c.preferred_radiation_min)::int AS next_quality_score
                FROM farm_tiles t JOIN farms f ON f.id = t.farm_id
                LEFT JOIN crop_instances ci ON ci.tile_id = t.id
                LEFT JOIN crop_types c ON c.id = ci.crop_type_id
                WHERE t.farm_id = :farm
                ORDER BY t.y, t.x
                """).param("farm", farmId)
                .query((rs, row) -> new Plot(rs.getInt("x"), rs.getInt("y"),
                        rs.getString("code"), rs.getString("name"), rs.getBoolean("grown"),
                        rs.getBigDecimal("soil_moisture"), rs.getInt("remaining_seconds"),
                        rs.getInt("progress"), rs.getObject("quality", Integer.class),
                        rs.getObject("next_quality_score", Integer.class),
                        rs.getString("code") == null ? null : readPreference(rs),
                        rs.getBigDecimal("growth_moisture_min"), rs.getBigDecimal("temperature_min"),
                        rs.getBigDecimal("temperature_max"), rs.getBigDecimal("radiation_min"),
                        List.of((String[]) rs.getArray("blockers").getArray()), rs.getString("equipment")))
                .list();
        List<SeedItem> seeds = jdbc.sql("""
                SELECT c.code, c.name, i.quantity, c.seed_cost, market_base(c) AS base_price,
                       farm_unlocked(:farm, c) AS unlocked, p.name AS prerequisite, c.unlock_quality
                FROM inventory_items i JOIN crop_types c ON c.id = i.crop_type_id
                LEFT JOIN crop_types p ON p.code = c.unlock_from
                WHERE i.farm_id = :farm AND i.item_kind = 'SEED'
                ORDER BY c.id
                """).param("farm", farmId)
                .query((rs, row) -> new SeedItem(rs.getString("code"), rs.getString("name"),
                        rs.getInt("quantity"), rs.getInt("seed_cost"), rs.getInt("base_price"),
                        rs.getBoolean("unlocked"), rs.getString("prerequisite"), rs.getInt("unlock_quality"))).list();
        List<HarvestItem> harvests = jdbc.sql("""
                SELECT c.code, c.name, i.quality, i.quantity, market_base(c) + i.quality / 20 AS unit_price
                FROM inventory_items i JOIN crop_types c ON c.id = i.crop_type_id
                WHERE i.farm_id = :farm AND i.item_kind = 'HARVEST' AND i.quantity > 0
                ORDER BY c.id, i.quality DESC
                """).param("farm", farmId)
                .query((rs, row) -> new HarvestItem(rs.getString("code"), rs.getString("name"),
                        rs.getInt("quality"), rs.getInt("quantity"), rs.getInt("unit_price"))).list();
        Environment environment = jdbc.sql("""
                SELECT growth_temperature, growth_sunlight, growth_latitude, growth_longitude,
                       growth_region, growth_weather_loaded, growth_weather_timezone, growth_weather_daytime,
                       growth_weather_rainfall, growth_weather_snowfall, growth_weather_precipitation,
                       growth_weather_interval, growth_weather_updated_at,
                       growth_rain_credited_mm < growth_weather_rainfall AS collecting_rain
                FROM farms WHERE id = :farm
                """).param("farm", farmId)
                .query((rs, row) -> {
                    BigDecimal latitude = rs.getBigDecimal("growth_latitude");
                    FarmLocation location = latitude == null ? null : new FarmLocation(latitude,
                            rs.getBigDecimal("growth_longitude"), rs.getString("growth_region"));
                    String timezone = rs.getString("growth_weather_timezone");
                    WeatherVisuals visuals = timezone == null ? null : new WeatherVisuals(timezone,
                            rs.getBoolean("growth_weather_daytime"), rs.getBigDecimal("growth_weather_rainfall"),
                            rs.getBigDecimal("growth_weather_snowfall"), rs.getBigDecimal("growth_weather_precipitation"),
                            rs.getInt("growth_weather_interval"));
                    return new Environment(rs.getBigDecimal("growth_temperature"), rs.getBigDecimal("growth_sunlight"),
                            location, rs.getBoolean("growth_weather_loaded"), visuals,
                            rs.getObject("growth_weather_updated_at", OffsetDateTime.class),
                            rs.getBoolean("collecting_rain"));
                }).single();
        FarmDetails details = readFarmDetails(farmId);
        List<CatalogCrop> catalog = jdbc.sql("""
                SELECT c.code, c.name, c.cultivar, c.base_growth_seconds, c.growth_moisture_min,
                       c.moisture_min, c.moisture_max, c.preferred_temperature_min, c.preferred_temperature_max,
                       c.preferred_radiation_min, c.temperature_min, c.temperature_max, c.radiation_min, e.best_quality
                FROM crop_types c
                LEFT JOIN collection_entries e ON e.crop_type_id = c.id AND e.farm_id = :farm
                ORDER BY c.id
                """).param("farm", farmId)
                .query((rs, row) -> new CatalogCrop(rs.getString("code"), rs.getString("name"), rs.getString("cultivar"),
                        rs.getInt("base_growth_seconds"), rs.getBigDecimal("growth_moisture_min"),
                        readPreference(rs), rs.getBigDecimal("temperature_min"),
                        rs.getBigDecimal("temperature_max"), rs.getBigDecimal("radiation_min"),
                        rs.getObject("best_quality", Integer.class))).list();
        List<Supply> supplies = jdbc.sql("SELECT code, quantity FROM farm_supplies WHERE farm_id = :farm ORDER BY code")
                .param("farm", farmId).query((rs, row) -> new Supply(rs.getString(1), rs.getInt(2),
                        PRICES.get(rs.getString(1)), packSize(rs.getString(1)))).list();
        List<Milestone> milestones = jdbc.sql("""
                SELECT r.*, c.farm_id IS NOT NULL AS earned FROM catalog_rewards r
                LEFT JOIN catalog_claims c ON c.required_count = r.required_count AND c.farm_id = :farm
                ORDER BY r.required_count
                """).param("farm", farmId).query((rs, row) -> new Milestone(rs.getInt("required_count"),
                    rs.getInt("golden"), rs.getInt("speed"), rs.getInt("sprinklers"),
                    rs.getInt("extra_slots"), rs.getBoolean("earned"))).list();
        return new FarmState(plots, seeds, harvests, environment, details.gold(), catalog,
                details.width(), details.height(), expansionPrice(details.width()), details.reservoir(), DRYING, supplies, expansionPrice(details.height()), milestones, report);
    }

    // 조회 결과에서 품질 계산에 쓰는 작물의 선호 환경 값을 꺼낸다.
    private static QualityPreference readPreference(ResultSet rs) throws SQLException {
        return new QualityPreference(rs.getBigDecimal("moisture_min"), rs.getBigDecimal("moisture_max"),
                rs.getBigDecimal("preferred_temperature_min"), rs.getBigDecimal("preferred_temperature_max"),
                rs.getBigDecimal("preferred_radiation_min"));
    }

    // 농장 크기와 골드 등 농장 단위 정보를 읽는다.
    private FarmDetails readFarmDetails(long farmId) {
        return jdbc.sql("""
                SELECT f.gold, f.width, f.height, r.water_amount, r.capacity
                FROM farms f JOIN farm_reservoirs r ON r.farm_id = f.id WHERE f.id = :farm
                """).param("farm", farmId).query((rs, row) -> new FarmDetails(rs.getLong("gold"),
                        rs.getInt("width"), rs.getInt("height"),
                        reservoir(rs.getBigDecimal("water_amount"), rs.getBigDecimal("capacity")))).single();
    }

    // 현재 물의 양과 용량을 화면에 보낼 저수지 정보로 만든다.
    private Reservoir reservoir(BigDecimal waterAmount, BigDecimal capacity) {
        if (capacity.compareTo(MAX_RESERVOIR_CAPACITY) >= 0) {
            return new Reservoir(waterAmount, capacity, LITRES_PER_WATERING, null, null);
        }
        int upgrades = capacity.subtract(BigDecimal.valueOf(300)).max(BigDecimal.ZERO)
                .divideToIntegralValue(RESERVOIR_EXPANSION_LITRES).intValueExact();
        BigDecimal nextCapacity = capacity.add(RESERVOIR_EXPANSION_LITRES).min(MAX_RESERVOIR_CAPACITY);
        return new Reservoir(waterAmount, capacity, LITRES_PER_WATERING, nextCapacity, 70 + 50 * upgrades);
    }

    public record Plot(int x, int y, String cropCode, String cropName, boolean grown, BigDecimal moisture,
                       int remainingSeconds, int progress, Integer quality, Integer nextQualityScore,
                       QualityPreference preference, BigDecimal minimumMoisture, BigDecimal minimumTemperature,
                       BigDecimal maximumTemperature, BigDecimal minimumSunlight, List<String> blockers, String equipment) {}
    public record SeedItem(String code, String name, int quantity, int cost, int basePrice,
                           boolean unlocked, String prerequisite, int unlockQuality) {}
    public record HarvestItem(String code, String name, int quality, int quantity, int unitPrice) {}
    public record FarmLocation(BigDecimal latitude, BigDecimal longitude, String region) {}
    public record WeatherVisuals(String timezone, boolean daytime, BigDecimal rainfallMm, BigDecimal snowfallCm,
                                 BigDecimal precipitationMm, int intervalSeconds) {}
    public record EnvironmentUpdate(BigDecimal temperature, BigDecimal sunlight, FarmLocation location,
                                    boolean initialize, boolean refresh, WeatherVisuals visuals) {}
    public record Environment(BigDecimal temperature, BigDecimal sunlight, FarmLocation location, boolean weatherLoaded,
                              WeatherVisuals visuals, OffsetDateTime weatherUpdatedAt, boolean collectingRain) {}
    public record QualityPreference(BigDecimal moistureMin, BigDecimal moistureMax, BigDecimal temperatureMin,
                                    BigDecimal temperatureMax, BigDecimal minimumSunlight) {}
    public record CatalogCrop(String code, String name, String cultivar, int growthSeconds, BigDecimal minimumMoisture,
                              QualityPreference preference, BigDecimal minimumTemperature,
                              BigDecimal maximumTemperature, BigDecimal minimumSunlight, Integer bestQuality) {}
    private record FarmDetails(long gold, int width, int height, Reservoir reservoir) {}
    public record Reservoir(BigDecimal waterAmount, BigDecimal capacity, int litresPerWatering,
                            BigDecimal nextCapacity, Integer expansionPrice) {}
    public record PlotAction(String kind, int x, int y, String crop) {}
    public record HarvestResult(FarmState farm, int harvested) {}
    public record PlotBatchResult(FarmState farm, int applied, int skipped) {}
    public record DryingSettings(int moisturePerUse, int minimumSunlight) {}
    public record Supply(String code, int quantity, int cost, int packSize) {}
    public record Milestone(int required, int golden, int speed, int sprinklers, int slots, boolean earned) {}
    public record FarmState(List<Plot> plots, List<SeedItem> seeds, List<HarvestItem> harvests,
                            Environment environment, long gold, List<CatalogCrop> catalog,
                            int width, int height, Integer expansionPrice, Reservoir reservoir, DryingSettings drying,
                            List<Supply> supplies, Integer verticalPrice, List<Milestone> milestones, FarmClock.Report report) {}
}
