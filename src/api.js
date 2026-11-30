const express = require('express');
const db = require('./db');
const router = express.Router();

router.get('/hello', (_req, res) => {
  res.json({ message: 'Hello from api.js' });
});

// Joins an inventory unit with its product and dealership, using the API's field names
const SELECT_EQUIPMENT = `
  SELECT
    i.id,
    i.product_id      AS productId,
    p.category,
    p.sub_category    AS subCategory,
    p.price,
    i.serial          AS serialNumber,
    i.condition,
    i.hours           AS engineHours,
    i.dealership_id   AS dealershipId,
    d.name            AS dealershipName,
    CASE
      WHEN EXISTS (SELECT 1 FROM Sale s WHERE s."inventory id" = i.id) THEN 'sold'
      WHEN EXISTS (SELECT 1 FROM Lease l WHERE l."inventory id" = i.id) THEN 'leased'
      ELSE 'available'
    END               AS status
  FROM inventory i
  JOIN product p ON p.product_id = i.product_id
  LEFT JOIN Dealership d ON d.dealership_id = i.dealership_id
`;

const getEquipment = db.prepare(`${SELECT_EQUIPMENT} WHERE i.id = ?`);
const getFeatures = db.prepare(`
  SELECT feature, "feature-value" AS value, unit
  FROM "product-features"
  WHERE id = ?
  ORDER BY feature
`);

const withFeatures = (row) => ({ ...row, features: getFeatures.all(row.productId) });

router.get('/equipments', (_req, res) => {
  const rows = db.prepare(`${SELECT_EQUIPMENT} ORDER BY i.id`).all();
  res.status(200).json(rows.map(withFeatures));
});

router.get('/equipments/:id', (req, res) => {
  const row = getEquipment.get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Equipment not found' });
  res.status(200).json(withFeatures(row));
});

// Body: either productId (existing product) or category + price (creates a new product),
// plus serialNumber, condition, engineHours, dealershipId
router.post('/equipments', (req, res) => {
  const {
    productId, category, subCategory, price,
    serialNumber, condition, engineHours, dealershipId,
  } = req.body ?? {};

  if (!serialNumber || (productId == null && (!category || price == null))) {
    return res.status(400).json({
      error: 'serialNumber is required, plus either productId or category and price',
    });
  }

  if (condition != null && !['new', 'used'].includes(condition)) {
    return res.status(400).json({ error: "condition must be 'new' or 'used'" });
  }
  if (engineHours != null && !(Number.isInteger(Number(engineHours)) && Number(engineHours) >= 0)) {
    return res.status(400).json({ error: 'engineHours must be a whole number of 0 or more' });
  }
  if (productId == null && !(Number(price) > 0)) {
    return res.status(400).json({ error: 'price must be a number greater than 0' });
  }

  // serial has no UNIQUE constraint in the schema, so enforce it here
  if (db.prepare('SELECT 1 FROM inventory WHERE serial = ?').get(serialNumber)) {
    return res.status(409).json({ error: 'serialNumber already exists' });
  }

  try {
    db.exec('BEGIN');

    let pid = productId;
    if (pid == null) {
      const result = db.prepare(`
        INSERT INTO product (price, category, sub_category)
        VALUES (?, ?, ?)
      `).run(price, category, subCategory ?? null);
      pid = result.lastInsertRowid;
    }

    const { lastInsertRowid } = db.prepare(`
      INSERT INTO inventory (product_id, serial, condition, hours, dealership_id)
      VALUES (?, ?, ?, ?, ?)
    `).run(pid, serialNumber, condition ?? null, engineHours ?? null, dealershipId ?? null);

    db.exec('COMMIT');
    res.status(201).json(withFeatures(getEquipment.get(lastInsertRowid)));
  } catch (err) {
    db.exec('ROLLBACK');
    if (err.message.includes('FOREIGN KEY')) {
      return res.status(400).json({ error: 'productId or dealershipId does not exist' });
    }
    throw err;
  }
});

router.delete('/equipments/:id', (req, res) => {
  try {
    const result = db.prepare('DELETE FROM inventory WHERE id = ?').run(req.params.id);
    if (result.changes === 0) return res.status(404).json({ error: 'Equipment not found' });
    res.status(204).end();
  } catch (err) {
    // Sale and Lease rows reference inventory
    if (err.message.includes('FOREIGN KEY')) {
      return res.status(409).json({ error: 'Equipment has sales or leases and cannot be deleted' });
    }
    throw err;
  }
});

// Products that equipment can be added under, with their features
router.get('/products', (_req, res) => {
  const rows = db.prepare(`
    SELECT product_id AS id, category, sub_category AS subCategory, price
    FROM product
    ORDER BY category, sub_category, price
  `).all();
  res.status(200).json(rows.map((p) => ({ ...p, features: getFeatures.all(p.id) })));
});

// Dealership locations, with how many units each has available
router.get('/dealerships', (_req, res) => {
  const rows = db.prepare(`
    SELECT
      d.dealership_id AS id,
      d.name,
      d.address,
      d.latitude,
      d.longitude,
      d.phone,
      COUNT(i.id)     AS availableUnits
    FROM Dealership d
    LEFT JOIN inventory i
      ON i.dealership_id = d.dealership_id
      AND NOT EXISTS (SELECT 1 FROM Sale s WHERE s."inventory id" = i.id)
      AND NOT EXISTS (SELECT 1 FROM Lease l WHERE l."inventory id" = i.id)
    GROUP BY d.dealership_id
    ORDER BY d.name
  `).all();
  res.status(200).json(rows);
});

// Reports: queries 2-5 from test_queries.sql, using the API's field names.
// Query 1 is covered by GET /equipments.
const REPORTS = {
  // Query 2: parts that fit two or more products
  'shared-parts': `
    SELECT
      pt."part id"                  AS partId,
      pt."part number"              AS partNumber,
      pt.name,
      pt.stock,
      pt.price,
      COUNT(DISTINCT p.product_id)  AS compatibleProducts
    FROM Parts pt
    JOIN "Part relation" pr ON pt."part id" = pr."part id"
    JOIN product p ON pr."product id" = p.product_id
    GROUP BY pt."part id", pt."part number", pt.name, pt.stock, pt.price
    HAVING COUNT(DISTINCT p.product_id) >= 2
    ORDER BY compatibleProducts DESC
  `,
  // Query 3: sales above the average at their dealership
  'above-average-sales': `
    SELECT
      s."sale id"      AS saleId,
      c.name           AS customerName,
      p.category,
      p.sub_category   AS subCategory,
      i.serial         AS serialNumber,
      s."sale amount"  AS saleAmount,
      s.date,
      d.name           AS dealershipName
    FROM Sale s
    LEFT JOIN customer c ON s."account id" = c."account id"
    JOIN inventory i ON s."inventory id" = i.id
    JOIN product p ON i.product_id = p.product_id
    JOIN Dealership d ON s.dealership = d.dealership_id
    WHERE s."sale amount" > (
      SELECT AVG(s2."sale amount")
      FROM Sale s2
      WHERE s2.dealership = s.dealership
    )
    ORDER BY s."sale amount" DESC
  `,
  // Query 4: customers leasing equipment
  leases: `
    SELECT
      l."lease id"    AS leaseId,
      c.name          AS customerName,
      i.serial        AS serialNumber,
      p.category,
      p.sub_category  AS subCategory,
      l.period,
      l.amount,
      CASE
        WHEN l.period >= 36 THEN 'Long-Term'
        ELSE 'Short-Term'
      END             AS leaseType
    FROM Lease l
    JOIN customer c ON l."account id" = c."account id"
    JOIN inventory i ON l."inventory id" = i.id
    JOIN product p ON i.product_id = p.product_id
    ORDER BY l.period DESC, l.amount DESC
  `,
  // Query 5: customers with a loan but no recorded sale
  'loans-without-sales': `
    SELECT
      c."account id"   AS accountId,
      c.name           AS customerName,
      l."loan number"  AS loanNumber,
      l.amount,
      l.interest,
      l."term period"  AS termPeriod
    FROM Loans l
    JOIN customer c ON l."account id" = c."account id"
    WHERE NOT EXISTS (
      SELECT 1 FROM Sale s WHERE s."account id" = c."account id"
    )
    ORDER BY l.amount DESC
  `,
};

for (const [name, sql] of Object.entries(REPORTS)) {
  router.get(`/reports/${name}`, (_req, res) => {
    res.status(200).json(db.prepare(sql).all());
  });
}

module.exports = router;
