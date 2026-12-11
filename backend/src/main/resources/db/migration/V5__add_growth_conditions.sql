ALTER TABLE farms
    ADD COLUMN growth_temperature numeric(5,2) NOT NULL DEFAULT 20,
    ADD COLUMN growth_sunlight numeric(7,2) NOT NULL DEFAULT 200;

ALTER TABLE crop_types
    ADD COLUMN growth_moisture_min numeric(5,2) NOT NULL DEFAULT 5
    CHECK (growth_moisture_min BETWEEN 0 AND 100);

UPDATE crop_types SET radiation_min = 80
WHERE code IN ('WHEAT', 'CORN', 'TURNIP', 'PUMPKIN') AND radiation_max >= 80;

ALTER TABLE crop_instances
    ADD COLUMN growth_checked_at timestamptz NOT NULL DEFAULT statement_timestamp();
