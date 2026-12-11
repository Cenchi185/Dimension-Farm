ALTER TABLE farms RENAME COLUMN growth_rain_credited TO growth_rain_credited_mm;

-- Previous credits stored moisture percentage points at five points per millimetre.
ALTER TABLE farms ALTER COLUMN growth_rain_credited_mm TYPE numeric(11,5)
    USING growth_rain_credited_mm / 5;
