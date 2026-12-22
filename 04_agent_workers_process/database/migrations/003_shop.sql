CREATE SCHEMA IF NOT EXISTS shop;

CREATE TABLE IF NOT EXISTS shop.products (
    id integer PRIMARY KEY CHECK (id > 0),
    name text NOT NULL
);

CREATE TABLE IF NOT EXISTS shop.orders (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    product_id integer NOT NULL REFERENCES shop.products (id),
    created_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO shop.products (id, name)
VALUES (1, 'Notebook'), (2, 'Wireless mouse'), (3, 'USB-C cable')
ON CONFLICT (id) DO NOTHING;
