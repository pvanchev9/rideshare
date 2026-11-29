-- Run once, after 003. Online payments and the wallet.
-- Existing rides and reservations keep 0, so nothing that was never charged can
-- be refunded or paid out.

-- rides.price is the total per seat shown to passengers, including this fee.
ALTER TABLE rides ADD COLUMN service_fee DECIMAL(12, 2) NOT NULL DEFAULT 0.00;

-- What was taken from the passenger's wallet for this reservation.
ALTER TABLE reservations ADD COLUMN charged_amount DECIMAL(12, 2) NOT NULL DEFAULT 0.00;

-- One payout per reservation.
ALTER TABLE transactions ADD COLUMN reservation_id INT NULL,
  ADD UNIQUE KEY transactions_reservation_unique (reservation_id);

-- P = waiting for the bank, C = credited. Existing deposits are credited.
ALTER TABLE deposits ADD COLUMN order_id VARCHAR(64) NULL,
  ADD COLUMN status CHAR(1) NOT NULL DEFAULT 'C',
  ADD UNIQUE KEY deposits_order_unique (order_id);
