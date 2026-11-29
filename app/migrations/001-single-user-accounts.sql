-- Run this once against a backup of the production database.
-- Existing ride, reservation, wallet, and review foreign keys remain pointed at
-- passenger_accounts and driver_accounts; those tables become role profiles.

START TRANSACTION;

CREATE TABLE IF NOT EXISTS user_accounts (
  id INT NOT NULL AUTO_INCREMENT,
  phone_num VARCHAR(255) NOT NULL,
  email VARCHAR(255) NOT NULL,
  name VARCHAR(255) NOT NULL,
  surname VARCHAR(255) NULL,
  password VARCHAR(255) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY user_accounts_email_unique (email),
  KEY user_accounts_phone_index (phone_num)
) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Passenger credentials are preferred when old role records have the same email.
-- A user with distinct legacy driver and passenger passwords will use the passenger
-- password after migration and can reset the single shared password if needed.
INSERT INTO user_accounts (phone_num, email, name, surname, password)
SELECT phone_num, email, name, surname, password FROM passenger_accounts
ON DUPLICATE KEY UPDATE id = user_accounts.id;

INSERT INTO user_accounts (phone_num, email, name, surname, password)
SELECT phone_num, email, name, surname, password FROM driver_accounts
ON DUPLICATE KEY UPDATE id = user_accounts.id;

ALTER TABLE passenger_accounts ADD COLUMN user_id INT NULL;
ALTER TABLE driver_accounts ADD COLUMN user_id INT NULL;

UPDATE passenger_accounts p
INNER JOIN user_accounts u ON CONVERT(u.email USING utf8mb4) COLLATE utf8mb4_unicode_ci = CONVERT(p.email USING utf8mb4) COLLATE utf8mb4_unicode_ci
SET p.user_id = u.id;

UPDATE driver_accounts d
INNER JOIN user_accounts u ON CONVERT(u.email USING utf8mb4) COLLATE utf8mb4_unicode_ci = CONVERT(d.email USING utf8mb4) COLLATE utf8mb4_unicode_ci
SET d.user_id = u.id;

ALTER TABLE passenger_accounts MODIFY password VARCHAR(255) NULL;
ALTER TABLE driver_accounts MODIFY password VARCHAR(255) NULL;
UPDATE passenger_accounts SET password = NULL;
UPDATE driver_accounts SET password = NULL;
ALTER TABLE passenger_accounts ADD UNIQUE KEY passenger_accounts_user_id_unique (user_id);
ALTER TABLE driver_accounts ADD UNIQUE KEY driver_accounts_user_id_unique (user_id);
ALTER TABLE passenger_accounts ADD CONSTRAINT passenger_accounts_user_id_fk FOREIGN KEY (user_id) REFERENCES user_accounts(id);
ALTER TABLE driver_accounts ADD CONSTRAINT driver_accounts_user_id_fk FOREIGN KEY (user_id) REFERENCES user_accounts(id);

ALTER TABLE password_reset_tokens ADD COLUMN user_id INT NULL;
UPDATE password_reset_tokens t
LEFT JOIN passenger_accounts p ON p.id = t.passenger_id
LEFT JOIN driver_accounts d ON d.id = t.driver_id
LEFT JOIN user_accounts u ON u.id = COALESCE(p.user_id, d.user_id)
SET t.user_id = u.id;
ALTER TABLE password_reset_tokens ADD CONSTRAINT password_reset_tokens_user_id_fk FOREIGN KEY (user_id) REFERENCES user_accounts(id);

COMMIT;
