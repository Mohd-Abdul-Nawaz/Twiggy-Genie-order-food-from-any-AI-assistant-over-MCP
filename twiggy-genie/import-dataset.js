
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');
const dotenv = require('dotenv');

// Load API database configuration
dotenv.config({
  path: path.join(__dirname, 'api', '.env')
});

const DATA_DIR = process.env.DATASET_DIR ||
  path.join(__dirname, 'dataset');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL
});

// CSV parser supporting quoted fields and escaped quotes
function parseCSV(content) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;

  for (let i = 0; i < content.length; i++) {
    const char = content[i];

    if (quoted) {
      if (char === '"' && content[i + 1] === '"') {
        field += '"';
        i++;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (char !== '\r') {
      field += char;
    }
  }

  if (field.length || row.length) {
    row.push(field);
    rows.push(row);
  }

  const headers = rows.shift().map(h => h.trim());

  return rows
    .filter(r => r.some(v => v.trim() !== ''))
    .map(r => Object.fromEntries(
      headers.map((h, i) => [h, (r[i] || '').trim()])
    ));
}

function parseBoolean(value) {
  return value.toLowerCase() === 'true';
}

function parseAllergens(value) {
  return value
    ? value.split(';').map(a => a.trim()).filter(Boolean)
    : [];
}

async function main() {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const counts = await client.query(`
      SELECT
        (SELECT COUNT(*) FROM restaurants) AS restaurants,
        (SELECT COUNT(*) FROM dishes) AS dishes
    `);

    if (
      Number(counts.rows[0].restaurants) > 0 ||
      Number(counts.rows[0].dishes) > 0
    ) {
      throw new Error('Database is not empty. Import cancelled.');
    }

    const restaurants = parseCSV(
      fs.readFileSync(path.join(DATA_DIR, 'restaurants.csv'), 'utf8')
    );

    const dishes = parseCSV(
      fs.readFileSync(path.join(DATA_DIR, 'dishes.csv'), 'utf8')
    );

    const restaurantMap = new Map();

    console.log(`Importing ${restaurants.length} restaurants...`);

    for (const r of restaurants) {
      const result = await client.query(`
        INSERT INTO restaurants
          (name, description, cuisine, location, is_open,
           rating, price_range, prep_time, city)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
        RETURNING restaurant_id
      `, [
        r.name,
        r.description,
        r.cuisine,
        `${r.lat}, ${r.lng}`,
        parseBoolean(r.is_open),
        Number(r.rating),
        r.price_band,
        20,
        r.city.toLowerCase()
      ]);

      restaurantMap.set(r.id, result.rows[0].restaurant_id);
    }

    console.log('Restaurants imported successfully.');
    console.log(`Importing ${dishes.length} dishes...`);

    for (const d of dishes) {
      const restaurantId = restaurantMap.get(d.restaurant_id);

      if (!restaurantId) {
        throw new Error(
          `Restaurant mapping missing for ${d.restaurant_id}`
        );
      }

      const veg = d.veg_type === 'veg';
      const jain = parseBoolean(d.jain_friendly);

      await client.query(`
        INSERT INTO dishes
          (restaurant_id, name, description, price, veg, jain,
           spice_level, allergens, rating, prep_time)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10)
      `, [
        restaurantId,
        d.name,
        d.name,
        Number(d.price),
        veg,
        jain,
        Number(d.spice_level),
        JSON.stringify(parseAllergens(d.allergens)),
        Number(d.rating),
        Number(d.prep_minutes)
      ]);
    }

    await client.query('COMMIT');

    console.log('\nDataset imported successfully!');
    console.log(`Restaurants: ${restaurants.length}`);
    console.log(`Dishes: ${dishes.length}`);

  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Import failed:', error.message);
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
