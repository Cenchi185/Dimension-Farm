-- Time and soil/irradiance thresholds use the game's scale.
INSERT INTO crop_types (
    code, name, cultivar, base_growth_seconds, temperature_min, temperature_max,
    humidity_min, humidity_max, radiation_min, radiation_max, growth_moisture_min,
    preferred_temperature_min, preferred_temperature_max, preferred_radiation_min, moisture_min, moisture_max
)
SELECT p.code, p.name, p.cultivar, 10, p.growth_temp_min, p.growth_temp_max,
       35, 85, p.growth_light, 1000, p.growth_moisture,
       p.ideal_temp_min, p.ideal_temp_max, p.ideal_light, p.ideal_moisture_min, p.ideal_moisture_max
FROM (VALUES
    ('CARROT', '당근', 'Scarlet Nantes', 8, 30, 65, 6, 14, 22, 200, 36, 68),
    ('TOMATO', '토마토', 'Roma VF', 12, 35, 95, 8, 20, 28, 320, 41, 72),
    ('STRAWBERRY', '딸기', 'Albion', 8, 30, 75, 8, 15, 23, 245, 43, 75),
    ('EGGPLANT', '가지', 'Black Beauty', 15, 37, 115, 9, 23, 31, 350, 45, 77),
    ('ONION', '양파', 'Yellow Sweet Spanish', 7, 32, 80, 6, 14, 24, 260, 33, 62),
    ('SUNFLOWER', '해바라기', 'Mammoth Russian', 10, 36, 100, 7, 19, 29, 380, 35, 66)
) AS p(code, name, cultivar, growth_temp_min, growth_temp_max, growth_light, growth_moisture,
       ideal_temp_min, ideal_temp_max, ideal_light, ideal_moisture_min, ideal_moisture_max);

INSERT INTO inventory_items (farm_id, crop_type_id, item_kind, quantity)
SELECT f.id, c.id, 'SEED', 3
FROM farms f
JOIN users u ON u.id = f.user_id
CROSS JOIN crop_types c
WHERE u.nickname = '__local_demo_farm__' AND c.code IN ('CARROT', 'TOMATO', 'STRAWBERRY', 'EGGPLANT', 'ONION', 'SUNFLOWER')
ON CONFLICT (farm_id, crop_type_id) WHERE item_kind = 'SEED' DO NOTHING;

INSERT INTO order_templates (code, title, description, reward_gold) VALUES
    ('carrot-lunch', '당근 수프 점심', '공동 부엌에서 달콤한 당근 수프를 끓이려 해요. 주황빛 뿌리를 두 개 보내 주세요.', 16),
    ('roma-sauce', '로마 토마토 소스', '빵집에서 토마토 소스를 졸이고 있어요. 잘 익은 토마토와 빵에 쓸 밀을 부탁해요.', 29),
    ('berry-teatime', '찻집의 딸기 디저트', '저녁 차림에 붉은 딸기 디저트를 내놓을 거예요. 상자에 품질 좋은 딸기를 담아 주세요.', 26),
    ('grilled-eggplant', '노을 장터의 구운 가지', '해가 질 무렵 장터에서 구운 채소를 팔아요. 가지와 양파가 도착하면 불판을 채울 수 있어요.', 24),
    ('winter-stock', '겨울 찬장의 양파 꾸러미', '섬에 찬 바람이 들기 전에 양파와 당근을 저장하려고 해요. 재료를 한 꾸러미씩 부탁해요.', 29),
    ('sunflower-market', '광장의 해바라기 장식', '광장 무대에 노란 꽃을 걸고 잔치 음식을 준비 중이에요. 해바라기와 딸기, 토마토를 조금씩 보내 주세요.', 30);

INSERT INTO order_template_items (template_id, crop_type_id, required_quantity, min_quality)
SELECT t.id, c.id, item.quantity, item.quality
FROM (VALUES
    ('carrot-lunch', 'CARROT', 2, 0),
    ('roma-sauce', 'TOMATO', 2, 55),
    ('roma-sauce', 'WHEAT', 1, 0),
    ('berry-teatime', 'STRAWBERRY', 2, 65),
    ('grilled-eggplant', 'EGGPLANT', 2, 0),
    ('grilled-eggplant', 'ONION', 1, 0),
    ('winter-stock', 'ONION', 2, 0),
    ('winter-stock', 'CARROT', 2, 0),
    ('sunflower-market', 'SUNFLOWER', 1, 50),
    ('sunflower-market', 'STRAWBERRY', 1, 0),
    ('sunflower-market', 'TOMATO', 1, 0)
) AS item(template_code, crop_code, quantity, quality)
JOIN order_templates t ON t.code = item.template_code
JOIN crop_types c ON c.code = item.crop_code;
