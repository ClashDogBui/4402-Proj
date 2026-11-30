--Query 1
-- Question being asked: "What equipment does each John Deere dealership have, 
--how much does it cost, and what are its specifications?"
SELECT
    i.id AS inventory_id,
    p.category,
    p.sub_category,
    pf.feature,
    pf."feature-value",
    i.serial,
    i.condition,
    i.hours,
    p.price,
    d.name AS dealership_name
FROM inventory AS i
JOIN product AS p
    ON i.product_id = p.product_id
LEFT JOIN "product-features" AS pf
    ON p.product_id = pf.id
JOIN Dealership AS d
    ON i.dealership_id = d.dealership_id
ORDER BY d.name, p.category, p.price DESC;


-- Query 2
-- Which replacement parts are compatible with multiple products,
-- and how much stock is available?

SELECT
    pt."part id",
    pt.name,
    pt.stock,
    pt.price,
    COUNT(DISTINCT p.product_id) AS compatible_products
FROM Parts AS pt
JOIN "Part relation" AS pr
    ON pt."part id" = pr."part id"
JOIN product AS p
    ON pr."product id" = p.product_id
GROUP BY pt."part id", pt.name, pt.stock, pt.price
HAVING COUNT(DISTINCT p.product_id) >= 2
ORDER BY compatible_products DESC;


-- Query 3
-- Which equipment sales were higher than the average sale
-- amount at their dealership, and who purchased them?

SELECT
    s."sale id",
    c.name AS customer_name,
    p.category,
    p.sub_category,
    i.serial,
    s."sale amount",
    s.date,
    d.name AS dealership_name
FROM Sale AS s
LEFT JOIN customer AS c
    ON s."account id" = c."account id"
JOIN inventory AS i
    ON s."inventory id" = i.id
JOIN product AS p
    ON i.product_id = p.product_id
JOIN Dealership AS d
    ON s.dealership = d.dealership_id
WHERE s."sale amount" > (
    SELECT AVG(s2."sale amount")
    FROM Sale AS s2
    WHERE s2.dealership = s.dealership
)
ORDER BY s."sale amount" DESC;


-- Query 4
-- Which customers are leasing equipment,
-- and what are their lease amounts and terms?

SELECT
    l."lease id",
    c.name AS customer_name,
    i.serial,
    p.category,
    p.sub_category,
    l.period AS lease_period,
    l.amount AS lease_amount,
    CASE
        WHEN l.period >= 36 THEN 'Long-Term'
        ELSE 'Short-Term'
    END AS lease_type
FROM Lease AS l
JOIN customer AS c
    ON l."account id" = c."account id"
JOIN inventory AS i
    ON l."inventory id" = i.id
JOIN product AS p
    ON i.product_id = p.product_id
ORDER BY l.period DESC, l.amount DESC;


-- Query 5
-- Which customers have loans but no recorded equipment sales?

SELECT
    c."account id",
    c.name AS customer_name,
    l."loan number",
    l.amount AS loan_amount,
    l.interest,
    l."term period"
FROM Loans AS l
JOIN customer AS c
    ON l."account id" = c."account id"
WHERE NOT EXISTS (
    SELECT *
    FROM Sale AS s
    WHERE s."account id" = c."account id"
)
ORDER BY l.amount DESC;
