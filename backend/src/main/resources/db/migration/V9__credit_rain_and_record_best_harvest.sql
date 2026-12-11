ALTER TABLE farms ADD COLUMN growth_rain_credited numeric(10,4) NOT NULL DEFAULT 0;

INSERT INTO collection_entries (farm_id, crop_type_id, best_quality)
SELECT farm_id, crop_type_id, MAX(quality)
FROM inventory_items
WHERE item_kind = 'HARVEST' AND quantity > 0
GROUP BY farm_id, crop_type_id
ON CONFLICT (farm_id, crop_type_id) DO UPDATE
SET best_quality = GREATEST(collection_entries.best_quality, EXCLUDED.best_quality);
