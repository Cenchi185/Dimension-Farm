ALTER TABLE crop_types
    ADD COLUMN seed_cost integer NOT NULL DEFAULT 3 CHECK (seed_cost > 0),
    ADD COLUMN unlock_from varchar REFERENCES crop_types(code),
    ADD COLUMN unlock_quality smallint CHECK (unlock_quality BETWEEN 1 AND 100);
ALTER TABLE farms ADD COLUMN evaporation_at timestamptz NOT NULL DEFAULT now();

-- Preserve growth and average quality for crops already on the field.
WITH settings(code, seconds, cost, parent, threshold) AS (VALUES
    ('WHEAT', 60, 3, NULL, NULL),
    ('TURNIP', 90, 4, NULL, NULL),
    ('CORN', 150, 6, NULL, NULL),
    ('CARROT', 180, 7, 'TURNIP', 65),
    ('ONION', 225, 8, 'WHEAT', 65),
    ('PUMPKIN', 300, 10, 'CORN', 70),
    ('TOMATO', 450, 14, 'CARROT', 75),
    ('SUNFLOWER', 450, 14, 'ONION', 75),
    ('EGGPLANT', 900, 24, 'PUMPKIN', 80),
    ('STRAWBERRY', 900, 24, 'TOMATO', 85)
), changed AS (
    UPDATE crop_types c SET base_growth_seconds = s.seconds, seed_cost = s.cost,
        unlock_from = s.parent, unlock_quality = s.threshold
    FROM settings s WHERE c.code = s.code RETURNING c.id, c.base_growth_seconds
)
UPDATE crop_instances i SET evaluated_seconds = ROUND(i.evaluated_seconds * c.base_growth_seconds / 10),
    quality_integral = COALESCE(i.quality_integral / NULLIF(i.evaluated_seconds, 0) * ROUND(i.evaluated_seconds * c.base_growth_seconds / 10), 0)
FROM changed c WHERE c.id = i.crop_type_id;

CREATE FUNCTION farm_unlocked(fid bigint, crop crop_types) RETURNS boolean
LANGUAGE sql STABLE AS $$
    SELECT crop.unlock_from IS NULL OR EXISTS (
        SELECT 1 FROM collection_entries e JOIN crop_types p ON p.id = e.crop_type_id
        WHERE e.farm_id = fid AND ((p.code = crop.unlock_from AND e.best_quality >= crop.unlock_quality)
            OR p.id = crop.id)
    )
$$;

CREATE FUNCTION market_base(crop crop_types) RETURNS integer
LANGUAGE sql IMMUTABLE AS $$
    SELECT crop.seed_cost + (crop.base_growth_seconds + 29) / 30
$$;

CREATE FUNCTION evaporation(light numeric, rain numeric) RETURNS numeric
LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE WHEN rain > 0 OR light < 80 THEN 0 WHEN light >= 500 THEN 0.03
                WHEN light >= 250 THEN 0.02 ELSE 0.01 END
$$;

-- First perfect harvest earns three seeds, including existing records once.
UPDATE inventory_items i SET quantity = quantity + 3 FROM collection_entries e
WHERE e.farm_id = i.farm_id AND e.crop_type_id = i.crop_type_id
  AND i.item_kind = 'SEED' AND e.best_quality = 100;

UPDATE order_templates t SET reward_gold = (
    SELECT SUM(i.required_quantity * (CEIL(market_base(c) * 1.25) + i.min_quality / 20))
    FROM order_template_items i JOIN crop_types c ON c.id = i.crop_type_id
    WHERE i.template_id = t.id
);
UPDATE player_orders o SET reward_gold = GREATEST(o.reward_gold, t.reward_gold)
FROM order_templates t WHERE o.status = 'OPEN' AND t.id = o.template_id;
