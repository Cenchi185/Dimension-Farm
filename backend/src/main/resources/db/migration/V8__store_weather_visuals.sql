ALTER TABLE farms
    ADD COLUMN growth_weather_timezone varchar(64),
    ADD COLUMN growth_weather_daytime boolean,
    ADD COLUMN growth_weather_rainfall numeric(9,3),
    ADD COLUMN growth_weather_snowfall numeric(9,3),
    ADD COLUMN growth_weather_precipitation numeric(9,3),
    ADD COLUMN growth_weather_interval int,
    ADD COLUMN growth_weather_updated_at timestamptz;
