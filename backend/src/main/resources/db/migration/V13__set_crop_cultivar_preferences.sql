ALTER TABLE crop_types
    ADD COLUMN cultivar varchar(80),
    ADD COLUMN preferred_temperature_min numeric(6,2) NOT NULL DEFAULT 15,
    ADD COLUMN preferred_temperature_max numeric(6,2) NOT NULL DEFAULT 25,
    ADD COLUMN preferred_radiation_min numeric(8,2) NOT NULL DEFAULT 200,
    ADD CONSTRAINT crop_preferred_temperature_range CHECK (preferred_temperature_min <= preferred_temperature_max),
    ADD CONSTRAINT crop_preferred_radiation_positive CHECK (preferred_radiation_min > 0);

-- Agronomic traits inform the relative preferences. Values use the game's growth scale.
UPDATE crop_types c SET
    cultivar = p.cultivar,
    temperature_min = p.growth_temp_min, temperature_max = p.growth_temp_max,
    radiation_min = p.growth_light, growth_moisture_min = p.growth_moisture,
    preferred_temperature_min = p.ideal_temp_min, preferred_temperature_max = p.ideal_temp_max,
    preferred_radiation_min = p.ideal_light, moisture_min = p.ideal_moisture_min,
    moisture_max = p.ideal_moisture_max
FROM (VALUES
    ('WHEAT',   'Turkey Red',             5, 30,  70, 5, 15, 23, 240, 30, 65),
    ('CORN',    'Golden Bantam',         12, 35, 110, 8, 22, 30, 350, 45, 75),
    ('TURNIP',  'Purple Top White Globe', 5, 28,  60, 6, 12, 20, 180, 40, 70),
    ('PUMPKIN', 'Connecticut Field',     12, 35, 100, 8, 21, 29, 320, 40, 75)
) AS p(code, cultivar, growth_temp_min, growth_temp_max, growth_light, growth_moisture,
       ideal_temp_min, ideal_temp_max, ideal_light, ideal_moisture_min, ideal_moisture_max)
WHERE c.code = p.code;

CREATE FUNCTION farm_crop_quality(
    soil numeric, air_temperature numeric, sunlight numeric,
    soil_min numeric, soil_max numeric, temp_min numeric, temp_max numeric, ideal_light numeric
) RETURNS numeric
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
AS $$
    SELECT
        0.50 * GREATEST(0, 100 - 3 * GREATEST(0, soil_min - soil, soil - soil_max))
      + 0.25 * GREATEST(0, 100 - 7 * GREATEST(0, temp_min - air_temperature, air_temperature - temp_max))
      + 0.25 * LEAST(100, GREATEST(0, sunlight * 100 / ideal_light));
$$;
