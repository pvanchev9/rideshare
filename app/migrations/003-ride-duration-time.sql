-- The ride creation form sends a duration in HH:MM:SS format (for example,
-- 01:10:00). Store it as MySQL TIME rather than an integer.
ALTER TABLE rides MODIFY COLUMN ride_duration TIME NOT NULL;
