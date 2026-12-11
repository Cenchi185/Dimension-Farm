INSERT INTO farm_reservoirs (farm_id, capacity, water_amount)
SELECT id, 100, 30 FROM farms
ON CONFLICT (farm_id) DO NOTHING;
