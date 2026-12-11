ALTER TABLE farm_tiles ADD COLUMN equipment text
    CHECK (equipment IN ('sprinkler','quality','speed'));

CREATE TABLE farm_supplies (
    farm_id bigint NOT NULL REFERENCES farms(id),
    code text NOT NULL CHECK (code IN ('sprinkler','quality','speed')),
    quantity integer NOT NULL DEFAULT 0 CHECK (quantity >= 0),
    PRIMARY KEY (farm_id,code)
);
INSERT INTO farm_supplies(farm_id,code)
SELECT id, code FROM farms CROSS JOIN (VALUES ('sprinkler'),('quality'),('speed')) AS items(code);

UPDATE farm_reservoirs SET capacity = capacity * 3, water_amount = water_amount * 3;
