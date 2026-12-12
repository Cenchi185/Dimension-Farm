package com.dimensionfarm;

import java.sql.*;
import java.time.*;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import static com.dimensionfarm.WeatherHistory.*;

// Called inside the farm transaction after locking its owner row.
@Service
class FarmClock {
    private final JdbcClient jdbc;
    private final JdbcTemplate batch;
    private final WeatherHistory history;
    // 성장 정산에 사용할 DB 조회·일괄 저장 도구와 기상 이력 서비스를 받는다.
    FarmClock(JdbcClient jdbc, JdbcTemplate batch, WeatherHistory history) {
        this.jdbc = jdbc;
        this.batch = batch;
        this.history = history;
    }
    record Report(long seconds, int intervals, int matured, double rainMm, double waterChange, int irrigations) {}
    // 초 단위 시각을 DB에서 사용할 UTC 날짜·시간으로 변환한다.
    private static OffsetDateTime utc(long time) { return Instant.ofEpochSecond(time).atOffset(ZoneOffset.UTC); }
    // 지정한 배율의 단위로 값을 반올림한다.
    private static double round(double value, int scale) { return Math.round(value * scale) / (double) scale; }
    // 값이 허용 범위를 벗어난 거리만 반환한다. 범위 안에 있으면 0이다.
    private static double outside(double n, double low, double high) { return Math.max(0, Math.max(low-n,n-high)); }

    private static class Soil {
        long id, crop, checked, mature;
        double moisture, original, integral, uptake, minWater, minTemp, maxTemp, light;
        double idealLow, idealHigh, cool, warm, bright;
        int grown, duration, pace, bonus, quality;
        boolean covered;

        // DB 조회 결과의 밭 수분과 재배 중인 작물 정보를 정산용 상태로 담는다.
        Soil(ResultSet r) throws SQLException {
            id = r.getLong("tile");
            original = moisture = r.getDouble("soil_moisture");
            crop = r.getLong("crop");
            if (crop == 0) return;
            checked = r.getObject("growth_checked_at",OffsetDateTime.class).toEpochSecond();
            integral = r.getDouble("quality_integral");
            grown = r.getInt("evaluated_seconds");
            duration = r.getInt("base_growth_seconds");
            uptake = round(18.0 / duration, 10000);
            minWater = r.getDouble("growth_moisture_min");
            minTemp = r.getDouble("temperature_min");
            maxTemp = r.getDouble("temperature_max");
            light = r.getDouble("radiation_min");
            idealLow = r.getDouble("moisture_min");
            idealHigh = r.getDouble("moisture_max");
            cool = r.getDouble("preferred_temperature_min");
            warm = r.getDouble("preferred_temperature_max");
            bright = r.getDouble("preferred_radiation_min");
            covered = r.getBoolean("covered");
            pace = "speed".equals(r.getString("equipment")) ? 2 : 1;
            bonus = "quality".equals(r.getString("equipment")) ? 10 : 0;
        }

        // 재배 중인 작물이 현재 기온과 일사량에서 성장할 수 있는지 검사한다. 수분은 별도로 확인한다.
        boolean eligible(Frame f) {
            return crop != 0 && mature == 0 && f.temperature() >= minTemp && f.temperature() <= maxTemp && f.sunlight() >= light;
        }
        // 성장 조건을 만족한 시간만 누적하고, 다 자라면 품질을 확정한다.
        void grow(Frame f, long second, double dry) {
            if (second <= checked || !eligible(f) || moisture < minWater) return;
            // 새싹 비료는 실제 1초에 성장 2초를 진행한다. 마지막에는 남은 성장 시간만큼만 계산한다.
            int steps = Math.min(duration-grown,pace);
            for (int i=1; i<=steps; i++) {
                double soil = Math.max(0,moisture - i*(uptake + dry/pace));
                // 성장한 시간만 품질 평균에 포함한다. 수분 50%, 기온 25%, 일사량 25%를 반영한다.
                integral += .5 * Math.max(0,100-3*outside(soil,idealLow,idealHigh))
                          + .25 * Math.max(0,100-7*outside(f.temperature(),cool,warm))
                          + .25 * Math.min(100,f.sunlight()*100/bright);
            }
            integral = round(integral,1000000);
            moisture = Math.max(0, moisture-uptake*steps);
            grown += steps;
            if (grown == duration) {
                mature = second;
                // 황금 비료는 평균을 반올림한 뒤 한 번만 더한다. 수확 전까지 이 품질을 유지한다.
                quality = Math.min(100, (int)Math.round(integral/duration)+bonus);
            }
        }
    }

    private static class Run {
        long cursor, end;
        java.math.BigDecimal latitude, longitude;
        boolean observed;
        double water, initial, capacity, credited, rain;
        int irrigations;
        Frame weather;
        List<Soil> tiles;
        final List<Soil> thirsty = new ArrayList<>();
        // 농장 조회 결과에서 지난 정산 시각과 환경 상태를 읽어 이번 정산의 시작 상태를 만든다.
        Run(ResultSet r) throws SQLException {
            cursor = r.getObject("evaporation_at",OffsetDateTime.class).toEpochSecond();
            end = r.getObject("until_at",OffsetDateTime.class).toEpochSecond();
            initial = water = r.getDouble("water_amount");
            capacity = r.getDouble("capacity");
            credited = r.getDouble("growth_rain_credited_mm");
            OffsetDateTime at = r.getObject("growth_weather_updated_at",OffsetDateTime.class);
            latitude = r.getBigDecimal("growth_latitude");
            longitude = r.getBigDecimal("growth_longitude");
            observed = at != null;
            weather = new Frame(at == null ? cursor : at.toEpochSecond(), r.getDouble("growth_temperature"),
                    r.getDouble("growth_sunlight"),r.getDouble("growth_weather_rainfall"),
                    r.getDouble("growth_weather_snowfall"),r.getDouble("growth_weather_precipitation"),
                    r.getBoolean("growth_weather_daytime"));
        }

        // 주어진 시각까지 현재 날씨를 적용해 밭의 수분, 저수지, 작물 상태를 함께 갱신한다.
        void advance(long until) {
            Frame f = weather;
            double dry = f.rain() > 0 || f.sunlight() < 80 ? 0 : f.sunlight() >= 500 ? .03 : f.sunlight() >= 250 ? .02 : .01;
            while (cursor < until) {
                // Jump over periods without growth, rainfall-driven resumption or sprinkler demand.
                long step = until - cursor;
                for (Soil t : tiles) {
                    if (t.crop == 0 || t.mature != 0) continue;
                    if (t.eligible(f) && (t.moisture >= t.minWater || f.rain() > credited)) { step=1; break; }
                    if (t.covered && (water >= 1 || f.rain() > credited)) {
                        if (t.moisture < t.idealLow) { step=1; break; }
                        if (dry > 0) step=Math.min(step,1+(long)Math.floor((t.moisture-t.idealLow)/dry));
                    }
                }
                cursor += step;
                // Preserve the existing game rate: each 15-minute rain amount arrives over one minute.
                double total = round(f.rain()*Math.clamp((cursor-f.at())/60.0,0,1),100000);
                // 같은 관측 구간을 여러 번 조회해도 이미 반영한 빗물은 토양과 저수지에 다시 더하지 않는다.
                double mm = Math.max(0,total-credited);
                credited = Math.max(credited,total);
                rain += mm;
                water = Math.min(capacity,round(water+mm*100,10000));
                thirsty.clear();
                for (Soil t : tiles) {
                    if (step==1) t.grow(f,cursor,dry);
                    t.moisture = round(Math.clamp(t.moisture - dry*step + mm*25,0,100),10000);
                    if (t.covered && t.mature==0 && t.moisture<t.idealLow && water>=1) thirsty.add(t);
                }
                if (!thirsty.isEmpty()) {
                    // 물이 모자라면 가장 마른 칸부터 급수하고, 수분이 같으면 칸 ID로 순서를 고정한다.
                    thirsty.sort(Comparator.comparingDouble((Soil t)->t.moisture).thenComparingLong(t->t.id));
                    for (Soil t : thirsty) {
                        if (water<1) break;
                        water=round(water-1,10000);
                        t.moisture=Math.min(100,t.moisture+20);
                        irrigations++;
                    }
                }
            }
        }
    }

    // 지난 정산 시각부터 지금까지 날씨를 순서대로 적용하고 변화량을 보고서로 반환한다.
    Report settle(long farm) {
        Run r = jdbc.sql("""
                SELECT f.*,r.capacity,r.water_amount,statement_timestamp() AS until_at
                FROM farms f JOIN farm_reservoirs r ON r.farm_id=f.id WHERE f.id=:farm
                """).param("farm",farm).query((rs,n)->new Run(rs)).single();
        long elapsed = r.end - r.cursor;
        if (elapsed<=0) return null;
        if (r.latitude == null || r.longitude == null) {
            jdbc.sql("UPDATE farms SET evaporation_at=:at WHERE id=:farm").param("at",utc(r.end)).param("farm",farm).update();
            return null;
        }
        long first = Math.max(floor(r.cursor),floor(r.weather.at())+(r.observed ? PERIOD : 0));
        List<Frame> frames = history.read(r.latitude.doubleValue(),r.longitude.doubleValue(),first,floor(r.end));
        r.tiles = jdbc.sql("""
                SELECT t.id AS tile,t.soil_moisture,t.equipment,ci.id AS crop,ci.growth_checked_at,
                       ci.evaluated_seconds,ci.quality_integral,c.*,
                       EXISTS(SELECT 1 FROM farm_tiles s WHERE s.farm_id=t.farm_id AND s.equipment='sprinkler'
                              AND abs(s.x-t.x)<=1 AND abs(s.y-t.y)<=1) AS covered
                FROM farm_tiles t LEFT JOIN crop_instances ci ON ci.tile_id=t.id AND ci.matured_at IS NULL
                LEFT JOIN crop_types c ON c.id=ci.crop_type_id WHERE t.farm_id=:farm
                """).param("farm",farm).query((rs,n)->new Soil(rs)).list();
        for (Frame next : frames) {
            // 새 날씨를 덮어쓰기 전에 이전 날씨로 경계 시각까지 정산한다. 미접속 중에도 이 순서를 지킨다.
            r.advance(next.at());
            r.weather=next;
            r.credited=0;
        }
        // 마지막 관측 시각부터 현재까지 남은 구간도 처리한 뒤 한 번에 저장한다.
        r.advance(r.end);
        persist(farm,r,!frames.isEmpty());
        return elapsed<60 ? null : new Report(elapsed,frames.size(),(int)r.tiles.stream().filter(t->t.mature!=0).count(),
                round(r.rain,1000),round(r.water-r.initial,10),r.irrigations);
    }

    // 메모리에서 계산한 농장 상태와 정산 시각을 DB에 함께 기록한다.
    private void persist(long farm,Run r,boolean changed) {
        var wet = r.tiles.stream().filter(t->t.moisture!=t.original).toList();
        if (!wet.isEmpty()) batch.batchUpdate("UPDATE farm_tiles SET soil_moisture=? WHERE id=?",wet,144,
                (ps,t)->{ ps.setDouble(1,t.moisture); ps.setLong(2,t.id); });
        var crops = r.tiles.stream().filter(t->t.crop!=0).toList();
        if (!crops.isEmpty()) batch.batchUpdate("""
                UPDATE crop_instances SET growth_checked_at=?,evaluated_seconds=?,growth_progress=?,
                quality_integral=?,matured_at=?,final_quality=? WHERE id=?
                """,crops,144,(ps,t)->{
                    ps.setObject(1,utc(t.mature==0?r.end:t.mature));
                    ps.setInt(2,t.grown);
                    ps.setDouble(3,100.0*t.grown/t.duration);
                    ps.setDouble(4,t.integral);
                    ps.setObject(5,t.mature==0?null:utc(t.mature));
                    ps.setObject(6,t.mature==0?null:t.quality);
                    ps.setLong(7,t.crop);
                });
        if (r.water!=r.initial) batch.update("UPDATE farm_reservoirs SET water_amount=? WHERE farm_id=?",r.water,farm);
        batch.update("UPDATE farms SET evaporation_at=?, last_settled_at=?,growth_rain_credited_mm=? WHERE id=?",
                utc(r.end),utc(r.end),r.credited,farm);
        Frame f=r.weather;
        if (changed) batch.update("""
                UPDATE farms SET growth_temperature=?,growth_sunlight=?,growth_weather_rainfall=?,
                growth_weather_snowfall=?,growth_weather_precipitation=?,growth_weather_daytime=?,
                growth_weather_interval=900,growth_weather_loaded=true,growth_weather_updated_at=?,
                growth_weather_timezone=COALESCE(growth_weather_timezone,'UTC') WHERE id=?
                """,f.temperature(),f.sunlight(),f.rain(),f.snow(),f.precipitation(),f.day(),utc(f.at()),farm);
    }
}
