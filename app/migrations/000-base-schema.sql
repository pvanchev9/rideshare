-- Fresh local-development schema. The following migrations preserve the
-- project's production upgrade path: 001 adds shared login identities and 002
-- adds ride chat. This file deliberately starts with the original profile
-- credentials expected by 001.

CREATE TABLE IF NOT EXISTS passenger_accounts (
  id INT NOT NULL AUTO_INCREMENT,
  phone_num VARCHAR(255) NOT NULL,
  email VARCHAR(255) NOT NULL,
  name VARCHAR(255) NOT NULL,
  surname VARCHAR(255) NULL,
  password VARCHAR(255) NOT NULL,
  balance DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
  PRIMARY KEY (id),
  UNIQUE KEY passenger_accounts_email_unique (email)
) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS driver_accounts (
  id INT NOT NULL AUTO_INCREMENT,
  phone_num VARCHAR(255) NOT NULL,
  email VARCHAR(255) NOT NULL,
  name VARCHAR(255) NOT NULL,
  surname VARCHAR(255) NULL,
  password VARCHAR(255) NOT NULL,
  balance DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
  bank_acc_num VARCHAR(255) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY driver_accounts_email_unique (email)
) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS locations (
  id INT NOT NULL AUTO_INCREMENT,
  name VARCHAR(255) NOT NULL,
  parent_location_id INT NULL,
  location_lat DECIMAL(10, 7) NOT NULL,
  location_lon DECIMAL(10, 7) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY locations_name_unique (name),
  KEY locations_parent_location_index (parent_location_id)
) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS rides (
  id INT NOT NULL AUTO_INCREMENT,
  driver_id INT NOT NULL,
  from_loc_id INT NOT NULL,
  to_loc_id INT NOT NULL,
  date_time DATETIME NOT NULL,
  ride_duration TIME NOT NULL,
  type CHAR(1) NOT NULL,
  flexible_departure TINYINT(1) NOT NULL DEFAULT 0,
  flexible_arrival TINYINT(1) NOT NULL DEFAULT 0,
  total_seats INT NOT NULL,
  free_seats INT NOT NULL,
  price DECIMAL(12, 2) NOT NULL,
  additional_info TEXT NULL,
  car_model VARCHAR(255) NULL,
  car_color VARCHAR(100) NULL,
  cash_payment TINYINT(1) NOT NULL DEFAULT 0,
  driver_lat DECIMAL(10, 7) NULL,
  driver_lon DECIMAL(10, 7) NULL,
  driver_arrived TINYINT(1) NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  KEY rides_driver_index (driver_id),
  KEY rides_route_date_index (from_loc_id, to_loc_id, date_time)
) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS reservations (
  id INT NOT NULL AUTO_INCREMENT,
  ride_id INT NOT NULL,
  passenger_id INT NOT NULL,
  num_seats INT NOT NULL,
  status CHAR(1) NOT NULL DEFAULT 'P',
  pick_up_lat DECIMAL(10, 7) NULL,
  pick_up_lon DECIMAL(10, 7) NULL,
  drop_off_lat DECIMAL(10, 7) NULL,
  drop_off_lon DECIMAL(10, 7) NULL,
  custom_pick_up VARCHAR(500) NULL,
  custom_drop_off VARCHAR(500) NULL,
  driver_lat DECIMAL(10, 7) NULL,
  driver_lon DECIMAL(10, 7) NULL,
  driver_arrived TINYINT(1) NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  KEY reservations_ride_index (ride_id),
  KEY reservations_passenger_index (passenger_id)
) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS ride_reviews (
  id INT NOT NULL AUTO_INCREMENT,
  driver_id INT NOT NULL,
  passenger_id INT NOT NULL,
  ride_id INT NOT NULL,
  date_time DATETIME NOT NULL,
  time_correctness_score INT NOT NULL,
  safety_score INT NOT NULL,
  comfort_score INT NOT NULL,
  text TEXT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY ride_reviews_passenger_ride_unique (passenger_id, ride_id),
  KEY ride_reviews_driver_index (driver_id)
) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS complaints (
  id INT NOT NULL AUTO_INCREMENT,
  passenger_id INT NOT NULL,
  ride_id INT NOT NULL,
  text TEXT NOT NULL,
  PRIMARY KEY (id),
  KEY complaints_ride_passenger_index (ride_id, passenger_id)
) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS deposits (
  id INT NOT NULL AUTO_INCREMENT,
  passenger_id INT NOT NULL,
  amount DECIMAL(12, 2) NOT NULL,
  date_time DATETIME NOT NULL,
  PRIMARY KEY (id),
  KEY deposits_passenger_index (passenger_id)
) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS withdrawals (
  id INT NOT NULL AUTO_INCREMENT,
  driver_id INT NOT NULL,
  amount DECIMAL(12, 2) NOT NULL,
  date_time DATETIME NOT NULL,
  status CHAR(1) NOT NULL DEFAULT 'P',
  PRIMARY KEY (id),
  KEY withdrawals_driver_index (driver_id)
) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS transactions (
  id INT NOT NULL AUTO_INCREMENT,
  from_passenger_id INT NOT NULL,
  to_driver_id INT NOT NULL,
  ride_id INT NOT NULL,
  amount DECIMAL(12, 2) NOT NULL,
  date_time DATETIME NOT NULL,
  cash_payment TINYINT(1) NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  KEY transactions_passenger_index (from_passenger_id),
  KEY transactions_driver_index (to_driver_id),
  KEY transactions_ride_index (ride_id)
) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id INT NOT NULL AUTO_INCREMENT,
  passenger_id INT NULL,
  driver_id INT NULL,
  token VARCHAR(255) NOT NULL,
  expires_at DATETIME NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY password_reset_tokens_token_unique (token),
  KEY password_reset_tokens_expiry_index (expires_at)
) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
