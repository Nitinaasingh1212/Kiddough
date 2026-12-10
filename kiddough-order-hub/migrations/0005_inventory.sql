-- Inventory (SPEC Phase 5, first part): what each order holds in the stock ledger.
-- One row per order × master SKU (kits expanded to components) × location.
--   hold = 'reserved' : open order, counted in stock_levels.reserved
--   hold = 'consumed' : shipped, already taken off stock_levels.on_hand (stock_movements reason 'sale')
-- Rows disappear when a reservation is released (order cancelled before it shipped).

CREATE TABLE order_stock (
  order_id INTEGER NOT NULL REFERENCES orders(id),
  master_sku TEXT NOT NULL,
  location_id INTEGER NOT NULL REFERENCES locations(id),
  qty INTEGER NOT NULL CHECK (qty > 0),
  hold TEXT NOT NULL CHECK (hold IN ('reserved','consumed')),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (order_id, master_sku, location_id)
);
CREATE INDEX idx_order_stock_sku ON order_stock(master_sku);
