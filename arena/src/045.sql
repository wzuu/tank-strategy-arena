-- Product definitions stay in the application. Only their sale terms are editable.
CREATE TABLE shop_products (
  id text PRIMARY KEY,
  price integer NOT NULL CHECK (price BETWEEN 1 AND 1000000000),
  listed boolean NOT NULL DEFAULT true
);
INSERT INTO shop_products(id,price) VALUES
  ('white-patrol',6300),('aurora',6300),('icebreaker',6300),('driller',6300),('prism',6300),
  ('rescue',6300),('buoy',6300),('falcon',6300),('hammer',6300),('observatory',6300),
  ('page',8888),('rename-card',2888),('download-credit',648);

-- Existing receipts predate variable prices and remain valid on retries.
ALTER TABLE polar_purchases ADD COLUMN paid_price integer CHECK (paid_price >= 0);
