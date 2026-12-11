CREATE TABLE catalog_rewards (
    required_count integer PRIMARY KEY CHECK (required_count > 0),
    golden integer NOT NULL,
    speed integer NOT NULL,
    sprinklers integer NOT NULL,
    extra_slots integer NOT NULL
);
INSERT INTO catalog_rewards VALUES
    (1, 2, 2, 0, 0),
    (3, 0, 0, 1, 1),
    (5, 5, 5, 0, 1),
    (7, 0, 0, 2, 1),
    (10, 10, 10, 3, 1);

CREATE TABLE catalog_claims (
    farm_id bigint REFERENCES farms(id),
    required_count integer REFERENCES catalog_rewards(required_count),
    PRIMARY KEY (farm_id, required_count)
);

-- Only newly earned milestones pay out, even on a multi-crop harvest.
CREATE FUNCTION grant_catalog_rewards(fid bigint) RETURNS bigint LANGUAGE sql AS $$
    WITH earned AS (
        INSERT INTO catalog_claims (farm_id, required_count)
        SELECT fid, required_count FROM catalog_rewards
        WHERE required_count <= (SELECT count(*) FROM collection_entries WHERE farm_id = fid AND best_quality = 100)
        ON CONFLICT DO NOTHING RETURNING required_count
    ), totals AS (
        SELECT sum(golden) AS golden, sum(speed) AS speed, sum(sprinklers) AS sprinklers
        FROM earned JOIN catalog_rewards USING (required_count)
    ), credited AS (
        UPDATE farm_supplies s SET quantity = s.quantity + CASE s.code
            WHEN 'quality' THEN totals.golden WHEN 'speed' THEN totals.speed
            WHEN 'sprinkler' THEN totals.sprinklers END
        FROM totals WHERE s.farm_id = fid AND totals.golden IS NOT NULL
    )
    SELECT count(*) FROM earned
$$;
SELECT grant_catalog_rewards(id) FROM farms;
