ALTER TABLE farms
    ADD COLUMN growth_latitude numeric(7,5) CHECK (growth_latitude BETWEEN -90 AND 90),
    ADD COLUMN growth_longitude numeric(8,5) CHECK (growth_longitude BETWEEN -180 AND 180),
    ADD COLUMN growth_region varchar(100),
    ADD COLUMN growth_weather_loaded boolean NOT NULL DEFAULT false,
    ADD CONSTRAINT farms_growth_location_complete CHECK (
        (growth_latitude IS NULL AND growth_longitude IS NULL AND growth_region IS NULL)
        OR (growth_latitude IS NOT NULL AND growth_longitude IS NOT NULL AND growth_region IS NOT NULL)
    );
