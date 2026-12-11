INSERT INTO crop_types (
    code, name, base_growth_seconds, temperature_min, temperature_max,
    humidity_min, humidity_max, radiation_min, radiation_max, moisture_min, moisture_max
)
VALUES ('CORN', '옥수수', 10, 10, 30, 35, 80, 0, 1000, 30, 80),
       ('TURNIP', '보라 순무', 10, 10, 30, 35, 80, 0, 1000, 30, 80),
       ('PUMPKIN', '호박', 10, 10, 30, 35, 80, 0, 1000, 30, 80)
ON CONFLICT (code) DO NOTHING;

INSERT INTO inventory_items (farm_id, crop_type_id, item_kind, quantity)
SELECT f.id, c.id, 'SEED', 3
FROM farms f
JOIN users u ON u.id = f.user_id
CROSS JOIN crop_types c
WHERE u.nickname = '__local_demo_farm__' AND c.code IN ('CORN', 'TURNIP', 'PUMPKIN')
ON CONFLICT (farm_id, crop_type_id) WHERE item_kind = 'SEED' DO NOTHING;
