-- Local test locations (North Macedonia). Safe to run again.
INSERT INTO locations (name, parent_location_id, location_lat, location_lon) VALUES
  ('Skopje', NULL, 41.9981000, 21.4254000),
  ('Tetovo', NULL, 42.0097000, 20.9716000),
  ('Bitola', NULL, 41.0319000, 21.3347000),
  ('Ohrid', NULL, 41.1231000, 20.8016000)
ON DUPLICATE KEY UPDATE
  location_lat = VALUES(location_lat),
  location_lon = VALUES(location_lon);
