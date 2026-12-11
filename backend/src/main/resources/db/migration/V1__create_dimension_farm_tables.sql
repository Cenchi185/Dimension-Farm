CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE users (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    nickname varchar(30) NOT NULL UNIQUE,
    password_hash varchar(255) NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE farms (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id bigint NOT NULL UNIQUE REFERENCES users (id),
    width smallint NOT NULL DEFAULT 4 CHECK (width > 0),
    height smallint NOT NULL DEFAULT 4 CHECK (height > 0),
    gold bigint NOT NULL DEFAULT 0 CHECK (gold >= 0),
    last_settled_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE farm_tiles (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    farm_id bigint NOT NULL REFERENCES farms (id),
    x smallint NOT NULL CHECK (x >= 0),
    y smallint NOT NULL CHECK (y >= 0),
    soil_moisture numeric(7,4) NOT NULL DEFAULT 0 CHECK (soil_moisture BETWEEN 0 AND 100),
    UNIQUE (farm_id, x, y)
);

CREATE TABLE farm_reservoirs (
    farm_id bigint PRIMARY KEY REFERENCES farms (id),
    capacity numeric(12,4) NOT NULL CHECK (capacity >= 0),
    water_amount numeric(12,4) NOT NULL CHECK (water_amount BETWEEN 0 AND capacity)
);

CREATE TABLE crop_types (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    code varchar(40) NOT NULL UNIQUE,
    name varchar(60) NOT NULL,
    base_growth_seconds integer NOT NULL CHECK (base_growth_seconds > 0),
    temperature_min numeric(6,2) NOT NULL,
    temperature_max numeric(6,2) NOT NULL,
    humidity_min numeric(5,2) NOT NULL,
    humidity_max numeric(5,2) NOT NULL,
    radiation_min numeric(8,2) NOT NULL,
    radiation_max numeric(8,2) NOT NULL,
    moisture_min numeric(5,2) NOT NULL,
    moisture_max numeric(5,2) NOT NULL,
    CHECK (temperature_min <= temperature_max),
    CHECK (humidity_min >= 0 AND humidity_min <= humidity_max AND humidity_max <= 100),
    CHECK (radiation_min >= 0 AND radiation_min <= radiation_max),
    CHECK (moisture_min >= 0 AND moisture_min <= moisture_max AND moisture_max <= 100)
);

CREATE TABLE crop_instances (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    tile_id bigint NOT NULL UNIQUE REFERENCES farm_tiles (id),
    crop_type_id bigint NOT NULL REFERENCES crop_types (id),
    planted_at timestamptz NOT NULL DEFAULT now(),
    growth_progress numeric(7,4) NOT NULL DEFAULT 0 CHECK (growth_progress BETWEEN 0 AND 100),
    quality_integral numeric(18,6) NOT NULL DEFAULT 0 CHECK (quality_integral >= 0),
    evaluated_seconds numeric(14,3) NOT NULL DEFAULT 0 CHECK (evaluated_seconds >= 0),
    matured_at timestamptz CHECK (matured_at >= planted_at),
    final_quality smallint CHECK (final_quality BETWEEN 0 AND 100),
    CHECK ((matured_at IS NULL) = (final_quality IS NULL))
);

CREATE TABLE inventory_items (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    farm_id bigint NOT NULL REFERENCES farms (id),
    crop_type_id bigint NOT NULL REFERENCES crop_types (id),
    item_kind varchar(10) NOT NULL,
    quality smallint,
    quantity integer NOT NULL CHECK (quantity >= 0),
    CHECK (
        (item_kind = 'SEED' AND quality IS NULL)
        OR (item_kind = 'HARVEST' AND quality IS NOT NULL AND quality BETWEEN 0 AND 100)
    )
);

CREATE UNIQUE INDEX inventory_seed_unique
    ON inventory_items (farm_id, crop_type_id) WHERE item_kind = 'SEED';
CREATE UNIQUE INDEX inventory_harvest_unique
    ON inventory_items (farm_id, crop_type_id, quality) WHERE item_kind = 'HARVEST';

CREATE TABLE weather_locations (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    latitude numeric(8,5) NOT NULL CHECK (latitude BETWEEN -90 AND 90),
    longitude numeric(8,5) NOT NULL CHECK (longitude BETWEEN -180 AND 180),
    timezone varchar(64) NOT NULL,
    UNIQUE (latitude, longitude)
);

CREATE TABLE weather_snapshots (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    location_id bigint NOT NULL REFERENCES weather_locations (id),
    observed_at timestamptz NOT NULL,
    fetched_at timestamptz NOT NULL DEFAULT now(),
    interval_seconds integer NOT NULL CHECK (interval_seconds > 0),
    temperature numeric(6,2) NOT NULL,
    relative_humidity numeric(5,2) NOT NULL CHECK (relative_humidity BETWEEN 0 AND 100),
    rainfall_mm numeric(9,3) NOT NULL CHECK (rainfall_mm >= 0),
    shortwave_radiation numeric(8,2) NOT NULL CHECK (shortwave_radiation >= 0),
    cloud_cover numeric(5,2) NOT NULL CHECK (cloud_cover BETWEEN 0 AND 100),
    weather_code smallint NOT NULL,
    is_day boolean NOT NULL
);

CREATE INDEX weather_snapshots_location_observed_idx
    ON weather_snapshots (location_id, observed_at DESC);

CREATE TABLE farm_environment_history (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    farm_id bigint NOT NULL REFERENCES farms (id),
    weather_snapshot_id bigint NOT NULL REFERENCES weather_snapshots (id),
    effective_from timestamptz NOT NULL,
    effective_to timestamptz,
    CHECK (effective_to > effective_from),
    EXCLUDE USING gist (farm_id WITH =, tstzrange(effective_from, effective_to, '[)') WITH &&)
);

CREATE INDEX farm_environment_history_farm_start_idx
    ON farm_environment_history (farm_id, effective_from);

CREATE TABLE player_orders (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    farm_id bigint NOT NULL REFERENCES farms (id),
    status varchar(16) NOT NULL DEFAULT 'OPEN',
    reward_gold bigint NOT NULL CHECK (reward_gold >= 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    completed_at timestamptz CHECK (completed_at >= created_at),
    CHECK (
        (status = 'OPEN' AND completed_at IS NULL)
        OR (status = 'COMPLETED' AND completed_at IS NOT NULL)
    )
);

CREATE INDEX player_orders_farm_status_idx ON player_orders (farm_id, status);

CREATE TABLE player_order_items (
    order_id bigint NOT NULL REFERENCES player_orders (id),
    crop_type_id bigint NOT NULL REFERENCES crop_types (id),
    required_quantity integer NOT NULL CHECK (required_quantity > 0),
    min_quality smallint NOT NULL DEFAULT 0 CHECK (min_quality BETWEEN 0 AND 100),
    PRIMARY KEY (order_id, crop_type_id)
);

CREATE TABLE collection_entries (
    farm_id bigint NOT NULL REFERENCES farms (id),
    crop_type_id bigint NOT NULL REFERENCES crop_types (id),
    best_quality smallint NOT NULL CHECK (best_quality BETWEEN 0 AND 100),
    first_harvested_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (farm_id, crop_type_id)
);
