INSERT INTO crop_types (
    code, name, base_growth_seconds, temperature_min, temperature_max,
    humidity_min, humidity_max, radiation_min, radiation_max, moisture_min, moisture_max
) VALUES ('WHEAT', '밀', 600, 10, 30, 35, 80, 0, 1000, 30, 80)
ON CONFLICT (code) DO NOTHING;

WITH demo_user AS (
    INSERT INTO users (nickname, password_hash)
    VALUES ('__local_demo_farm__', '!')
    RETURNING id
)
INSERT INTO farms (user_id)
SELECT id FROM demo_user;

INSERT INTO farm_tiles (farm_id, x, y, soil_moisture)
SELECT f.id, x, y, CASE WHEN y * 4 + x IN (1, 2, 5, 8, 13) THEN 45 ELSE 15 END
FROM farms f
JOIN users u ON u.id = f.user_id
CROSS JOIN generate_series(0, 3) AS columns(x)
CROSS JOIN generate_series(0, 3) AS rows(y)
WHERE u.nickname = '__local_demo_farm__';

INSERT INTO crop_instances (tile_id, crop_type_id, growth_progress)
SELECT t.id, c.id, CASE WHEN (t.y * 4 + t.x) % 2 = 1 THEN 100 ELSE 0 END
FROM farm_tiles t
JOIN farms f ON f.id = t.farm_id
JOIN users u ON u.id = f.user_id
CROSS JOIN crop_types c
WHERE u.nickname = '__local_demo_farm__' AND c.code = 'WHEAT'
  AND t.y * 4 + t.x IN (1, 2, 5, 8, 13);

INSERT INTO inventory_items (farm_id, crop_type_id, item_kind, quantity)
SELECT f.id, c.id, 'SEED', 8
FROM farms f
JOIN users u ON u.id = f.user_id
CROSS JOIN crop_types c
WHERE u.nickname = '__local_demo_farm__' AND c.code = 'WHEAT';
