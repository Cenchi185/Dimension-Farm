UPDATE crop_types SET base_growth_seconds = 10 WHERE code = 'WHEAT';

-- Keep the mature crops that were included in the original local demo.
UPDATE crop_instances ci
SET matured_at = ci.planted_at,
    final_quality = LEAST(100, ROUND(t.soil_moisture * 100 / GREATEST(1, c.moisture_min))),
    evaluated_seconds = c.base_growth_seconds,
    quality_integral = c.base_growth_seconds
        * LEAST(100, ROUND(t.soil_moisture * 100 / GREATEST(1, c.moisture_min)))
FROM farm_tiles t, crop_types c
WHERE t.id = ci.tile_id AND c.id = ci.crop_type_id AND c.code = 'WHEAT'
  AND ci.growth_progress = 100 AND ci.matured_at IS NULL;
