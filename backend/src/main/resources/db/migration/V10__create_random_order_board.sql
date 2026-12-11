CREATE TABLE order_templates (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    code varchar(50) UNIQUE NOT NULL,
    title varchar(80) NOT NULL,
    description text NOT NULL,
    reward_gold integer NOT NULL CHECK (reward_gold >= 0)
);

CREATE TABLE order_template_items (
    template_id bigint NOT NULL REFERENCES order_templates (id),
    crop_type_id bigint NOT NULL REFERENCES crop_types (id),
    required_quantity integer NOT NULL CHECK (required_quantity > 0),
    min_quality smallint NOT NULL CHECK (min_quality BETWEEN 0 AND 100),
    PRIMARY KEY (template_id, crop_type_id)
);

ALTER TABLE farms
    ADD COLUMN order_board_started boolean NOT NULL DEFAULT false,
    ADD COLUMN next_order_at timestamptz;

ALTER TABLE player_orders
    ADD COLUMN template_id bigint REFERENCES order_templates (id),
    ADD COLUMN accepted_at timestamptz,
    ADD COLUMN bonus_gold bigint NOT NULL DEFAULT 0 CHECK (bonus_gold >= 0);

CREATE UNIQUE INDEX active_order_template_unique ON player_orders (farm_id, template_id)
    WHERE status = 'OPEN' AND template_id IS NOT NULL;

INSERT INTO order_templates (code, title, description, reward_gold) VALUES
    ('morning-bread', '이른 아침의 빵 반죽', '섬 빵집에서 첫 화덕을 피웠어요. 아침 식탁에 올릴 빵을 만들 밀을 보내 주세요.', 15),
    ('roasted-corn', '노을 장터의 구운 옥수수', '장터가 문을 닫기 전에 마지막 불판을 채우려 해요. 옥수수 두 통을 부탁해요.', 15),
    ('turnip-soup', '순무 수프 한 냄비', '이웃들과 따뜻한 수프를 나눠 먹으려 해요. 부엌으로 보라 순무를 보내 주세요.', 15),
    ('pumpkin-stew', '바람 부는 날의 호박 스튜', '바람이 거세서 다들 일찍 돌아온대요. 저녁 스튜에 넣을 호박이 필요해요.', 15),
    ('bakery-flour', '제분소의 첫 자루', '새 맷돌을 시험하려 해요. 낟알이 고르게 여문 밀을 세 개만 빌려 주세요.', 27),
    ('corn-feast', '광장 옥수수 잔치', '광장에 긴 식탁을 차렸어요. 단맛이 좋은 옥수수는 구워서 먼저 내놓을게요.', 24),
    ('pickled-turnip', '유리병 속 보랏빛', '이번에 담글 절임은 색이 고왔으면 해요. 품질 좋은 보라 순무를 골라 주세요.', 24),
    ('pumpkin-pie', '호박 파이 시식회', '가게에 새 오븐이 들어왔어요. 첫 파이에는 잘 여문 호박을 쓰고 싶어요.', 24),
    ('picnic', '구름 아래 소풍 도시락', '소풍에 가져갈 빵과 옥수수를 준비 중이에요. 한두 사람 몫만 채우면 출발할 수 있어요.', 23),
    ('winter-pantry', '겨울 식료품 선반', '추운 날에도 오래 두고 먹을 수 있도록, 빈 선반에 순무와 호박을 채우고 있어요.', 29),
    ('village-table', '마을 공동 식탁', '각 농장에서 한 가지씩 재료를 보내면 저녁을 같이 만들 수 있대요. 밀과 순무를 맡아 주세요.', 22),
    ('tea-shop', '찻집의 새 메뉴', '찻집에서 호박빵과 옥수수 과자를 시험하고 있어요. 시식용으로 조금씩만 부탁해요.', 23),
    ('dinner-loaf', '수프와 저녁빵', '막 구운 빵과 호박 수프를 한 접시에 내려고 해요. 밀은 잘 여문 것으로 골라 주세요.', 32),
    ('market-salad', '정오 장터의 두 가지 샐러드', '색이 고운 순무와 씹는 맛이 좋은 옥수수를 준비해 두려 해요.', 32),
    ('supply-boat', '수송선의 출발 전 부탁', '배가 떠나기 전에 저장 식량을 조금 더 넣어야 해요. 선원들이 먹을 밀과 옥수수를 보내 주세요.', 37),
    ('welcome-basket', '새 이웃의 환영 바구니', '새로 이사 온 이웃에게 농장마다 작물을 하나씩 모아 선물하고 있어요.', 24),
    ('harvest-demo', '추수제 품평회', '전시대에 올릴 옥수수, 순무, 호박을 모으고 있어요. 셋 다 잘 여문 것으로 부탁해요.', 39),
    ('community-kitchen', '공동 부엌의 점심 준비', '마을 아이들과 같이 점심을 먹기로 했어요. 채소와 곡물을 조금 넉넉히 보내 주세요.', 44),
    ('inn-kitchen', '여관 주방의 저녁 주문', '오늘따라 손님이 많네요. 잘 여문 밀과 호박이 있으면 저녁 차림을 준비할 수 있어요.', 50),
    ('supper-club', '섬 끝 식탁의 특별 만찬', '셰프가 손님들에게 이 섬의 맛을 보여 주고 싶대요. 옥수수와 순무는 특히 좋은 것으로 부탁해요.', 52);

INSERT INTO order_template_items (template_id, crop_type_id, required_quantity, min_quality)
SELECT t.id, c.id, item.quantity, item.quality
FROM (VALUES
    ('morning-bread', 'WHEAT', 2, 0),
    ('roasted-corn', 'CORN', 2, 0),
    ('turnip-soup', 'TURNIP', 2, 0),
    ('pumpkin-stew', 'PUMPKIN', 2, 0),
    ('bakery-flour', 'WHEAT', 3, 60),
    ('corn-feast', 'CORN', 2, 70),
    ('pickled-turnip', 'TURNIP', 2, 65),
    ('pumpkin-pie', 'PUMPKIN', 2, 70),
    ('picnic', 'WHEAT', 2, 0),
    ('picnic', 'CORN', 1, 0),
    ('winter-pantry', 'TURNIP', 2, 0),
    ('winter-pantry', 'PUMPKIN', 2, 0),
    ('village-table', 'WHEAT', 1, 0),
    ('village-table', 'TURNIP', 2, 0),
    ('tea-shop', 'CORN', 1, 0),
    ('tea-shop', 'PUMPKIN', 2, 0),
    ('dinner-loaf', 'WHEAT', 2, 65),
    ('dinner-loaf', 'PUMPKIN', 2, 0),
    ('market-salad', 'TURNIP', 2, 60),
    ('market-salad', 'CORN', 2, 50),
    ('supply-boat', 'WHEAT', 2, 0),
    ('supply-boat', 'CORN', 3, 75),
    ('welcome-basket', 'WHEAT', 1, 0),
    ('welcome-basket', 'TURNIP', 1, 0),
    ('welcome-basket', 'PUMPKIN', 1, 0),
    ('harvest-demo', 'CORN', 1, 75),
    ('harvest-demo', 'TURNIP', 1, 75),
    ('harvest-demo', 'PUMPKIN', 1, 75),
    ('community-kitchen', 'WHEAT', 2, 0),
    ('community-kitchen', 'CORN', 2, 0),
    ('community-kitchen', 'TURNIP', 2, 0),
    ('inn-kitchen', 'WHEAT', 2, 60),
    ('inn-kitchen', 'CORN', 2, 0),
    ('inn-kitchen', 'PUMPKIN', 2, 75),
    ('supper-club', 'CORN', 2, 85),
    ('supper-club', 'TURNIP', 2, 80),
    ('supper-club', 'PUMPKIN', 2, 0)
) AS item(template_code, crop_code, quantity, quality)
JOIN order_templates t ON t.code = item.template_code
JOIN crop_types c ON c.code = item.crop_code;
