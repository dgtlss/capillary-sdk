-- Synthetic shop data. This script only runs against a new private temporary file.
PRAGMA journal_mode = OFF;
PRAGMA synchronous = OFF;
BEGIN;
CREATE TABLE cities (city TEXT PRIMARY KEY, country TEXT, region TEXT);
INSERT INTO cities VALUES
 ('Portland','US','Americas'),('Stockholm','SE','Europe'),('London','GB','Europe'),
 ('Seoul','KR','Asia Pacific'),('Montréal','CA','Americas'),('Milan','IT','Europe'),
 ('Berlin','DE','Europe'),('Melbourne','AU','Asia Pacific'),('Lisbon','PT','Europe'),
 ('Tokyo','JP','Asia Pacific'),('New York','US','Americas'),('Paris','FR','Europe'),
 ('Copenhagen','DK','Europe'),('Vancouver','CA','Americas'),('Barcelona','ES','Europe'),
 ('Osaka','JP','Asia Pacific'),('Austin','US','Americas'),('Dublin','IE','Europe'),
 ('Amsterdam','NL','Europe'),('Chicago','US','Americas');
CREATE TABLE channels (channel TEXT PRIMARY KEY, fee_pct REAL);
INSERT INTO channels VALUES ('Online', 2.9), ('Retail', 1.5), ('Mobile', 2.4), ('Wholesale', 0.5);
CREATE TABLE customers (customer_id INTEGER PRIMARY KEY, customer TEXT, city TEXT REFERENCES cities);
WITH RECURSIVE numbers(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM numbers WHERE n<10000)
INSERT INTO customers
SELECT n,
 json_extract('["Maya","Felix","Aria","James","Sofia","Theo","Hana","Oliver","Nina","Oscar","Yuki","Amara","Elliot","Ida","Noah","Julia","Kai","Grace","Alex","Leila","Luca","Milo","Freya"]', '$['||(n*7%23)||']')
 ||' '||
 json_extract('["Chen","Park","Miller","Laurent","Bennett","Wright","Kato","Okafor","Torres","Kim","Ellis","Morgan","Ito","Costa","Andersen","Reed","Singh","Walsh","Rivera","Martin","Brooks","Cruz","Nakamura","Patel","Walker","Lin","Taylor","Fischer","Ford"]', '$['||(n*3%29)||']'),
 (SELECT city FROM cities WHERE rowid = (n*3%20)+1) FROM numbers;
CREATE TABLE orders (
 order_id INTEGER PRIMARY KEY, customer TEXT, city TEXT REFERENCES cities, status TEXT,
 channel TEXT REFERENCES channels, total_usd REAL, placed_at DATETIME, customer_id INTEGER REFERENCES customers
);
WITH RECURSIVE batches(n) AS (VALUES(0) UNION ALL SELECT n+1 FROM batches WHERE n<99),
 seq(id) AS (SELECT n*10000+customer_id FROM batches CROSS JOIN customers)
INSERT INTO orders
SELECT id, c.customer, c.city,
 CASE (id*7+id/9)%13 WHEN 0 THEN 'Refunded' WHEN 2 THEN 'Pending' WHEN 5 THEN 'Pending'
 WHEN 3 THEN 'Shipped' WHEN 6 THEN 'Shipped' WHEN 9 THEN 'Shipped' WHEN 11 THEN 'Shipped' ELSE 'Delivered' END,
 CASE (id*5+id/7)%9 WHEN 0 THEN 'Retail' WHEN 1 THEN 'Retail' WHEN 3 THEN 'Mobile'
 WHEN 4 THEN 'Mobile' WHEN 7 THEN 'Wholesale' ELSE 'Online' END,
 (1250 + (id*7919 + id%13*id%7*543)%38900)/100.0,
 datetime('2026-12-18 16:42:00', '-'||((1000000-id)*53)||' seconds'), c.customer_id
FROM seq CROSS JOIN customers c WHERE c.customer_id = (id*613+id/21)%10000+1;
CREATE INDEX orders_status ON orders(status);
CREATE INDEX orders_customer ON orders(customer_id);
CREATE VIEW revenue_by_city AS
 SELECT city, count(*) AS orders, round(sum(total_usd),2) AS revenue_usd
 FROM orders WHERE status <> 'Refunded' GROUP BY city;
CREATE VIEW pending_orders AS SELECT * FROM orders WHERE status='Pending';
COMMIT;
