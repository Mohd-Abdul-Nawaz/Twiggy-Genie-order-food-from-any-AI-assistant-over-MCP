require('dotenv').config();

const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { Pool } = require('pg');
const { scanPromptInjection } = require('./security');

const app = express();
app.use(helmet());
app.use(cors());
app.use(express.json());

// Security: Prompt injection defense middleware
app.use(scanPromptInjection);

// Rate limiting
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: process.env.NODE_ENV === 'production' ? 100 : 1000
});
app.use(limiter);

// Connect to PostgreSQL
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

function normalizeAllergen(allergen) {
  const value = String(allergen).toLowerCase().trim();

  const aliases = {
    peanuts: 'peanut',
    tree_nuts: 'tree_nut',
    'tree nuts': 'tree_nut'
  };

  return aliases[value] || value;
}

function checkAllergens(dishAllergens, userAllergens) {
  const dish = (dishAllergens || []).map(normalizeAllergen);
  const user = (userAllergens || []).map(normalizeAllergen);

  return !user.some(allergen => dish.includes(allergen));
}

// Wait for connection
pool.query('SELECT NOW()', (err) => {
  if (err) console.error('DB connection error:', err);
  else console.log('Connected to PostgreSQL');
});

// Middleware to authenticate user via JWT
const authenticateToken = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    const token = authHeader && authHeader.split(' ')[1];
    if (!token) return res.status(401).json({ error: 'No token provided' });

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const userQuery = await pool.query('SELECT user_id, email, diet, allergens, city, budget FROM users WHERE email = $1', [decoded.email]);
    if (userQuery.rows.length === 0) return res.status(401).json({ error: 'User not found' });

    req.user = userQuery.rows[0];
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Invalid token' });
  }
};

// ========== Auth & Profile ==========

// Sign up
app.post('/api/signup', async (req, res) => {
  try {
    const { email, password, diet, allergens, city, budget } = req.body;
    if (!email || !password) return res.status(400).json({ error: 'Email and password required' });

    const hashedPwd = await bcrypt.hash(password, 10);
    const token = jwt.sign({ email }, process.env.JWT_SECRET, { expiresIn: '7d' });

    pool.query(
      'INSERT INTO users (email, password, diet, allergens, city, budget) VALUES ($1, $2, $3, $4, $5, $6) RETURNING user_id, email, diet, allergens, city, budget',
      [email, hashedPwd, diet || 'nonveg', JSON.stringify(allergens || []), city || 'bengaluru', budget || 500],
      (err, result) => {
        if (err) {
          console.error('Signup error:', err);
          return res.status(500).json({ error: 'Internal server error' });
        }
        res.json({ token, user: result.rows[0] });
      }
    );
  } catch (err) {
    console.error('Signup exception:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Login
app.post('/api/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    const user = await pool.query('SELECT * FROM users WHERE email = $1', [email]);
    if (user.rows.length === 0) return res.status(401).json({ error: 'Invalid credentials' });

    const valid = await bcrypt.compare(password, user.rows[0].password);
    if (!valid) return res.status(401).json({ error: 'Invalid credentials' });

    const token = jwt.sign({ email: user.rows[0].email }, process.env.JWT_SECRET, { expiresIn: '7d' });
    const { password: _, ...userWithoutPassword } = user.rows[0];
    res.json({ token, user: userWithoutPassword });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Get current user profile
app.get('/api/profile', authenticateToken, async (req, res) => {
  res.json(req.user);
});

// Get auth token for eval (used by eval script)
app.post('/api/eval/token', async (req, res) => {
  if (
    process.env.NODE_ENV === 'production' ||
    !process.env.EVAL_SECRET ||
    req.headers['x-eval-secret'] !== process.env.EVAL_SECRET
  ) {
    return res.status(404).json({ error: 'Not found' });
  }

  try {
    const { email, password, diet, allergens, city, budget } = req.body;

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password required' });
    }

    const validDiets = ['veg', 'jain', 'eggetarian', 'nonveg'];

    if (!validDiets.includes(diet)) {
      return res.status(400).json({ error: 'Invalid diet' });
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    const result = await pool.query(
      `INSERT INTO users (email, password, diet, allergens, city, budget)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (email)
       DO UPDATE SET
         password = EXCLUDED.password,
         diet = EXCLUDED.diet,
         allergens = EXCLUDED.allergens,
         city = EXCLUDED.city,
         budget = EXCLUDED.budget
       RETURNING user_id, email, diet, allergens, city, budget`,
      [
        email,
        hashedPassword,
        diet,
        JSON.stringify(allergens || []),
        city || 'bengaluru',
        budget ?? 500
      ]
    );

    const user = result.rows[0];
    const token = jwt.sign(
      { email: user.email },
      process.env.JWT_SECRET,
      { expiresIn: '7d' }
    );

    res.json({ token, user });
  } catch (err) {
    console.error('Eval token error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ========== Commerce API ==========

// Search restaurants with filters
app.get('/api/restaurants', authenticateToken, async (req, res) => {
  try {
    const { cuisine, veg, minRating } = req.query;
    const city = req.query.city || req.user.city;
    const maxPrice = req.query.maxPrice || req.query.max_price;

    let query = `
      SELECT DISTINCT r.*
      FROM restaurants r
      WHERE r.is_open = true
    `;
    const params = [];

    if (city) {
      params.push(city);
      query += ` AND LOWER(r.city) = LOWER($${params.length})`;
    }

    if (cuisine) {
      params.push(`%${cuisine}%`);
      query += ` AND LOWER(r.cuisine) LIKE LOWER($${params.length})`;
    }

    if (minRating !== undefined) {
      params.push(Number(minRating));
      query += ` AND r.rating >= $${params.length}`;
    }

    if (maxPrice !== undefined) {
      params.push(Number(maxPrice));
      query += ` AND EXISTS (
        SELECT 1 FROM dishes d
        WHERE d.restaurant_id = r.restaurant_id
        AND d.price <= $${params.length}
      )`;
    }

    if (req.user.diet === 'veg' || veg === 'true') {
      query += ` AND EXISTS (
        SELECT 1 FROM dishes d
        WHERE d.restaurant_id = r.restaurant_id AND d.veg = true
      )`;
    } else if (req.user.diet === 'jain') {
      query += ` AND EXISTS (
        SELECT 1 FROM dishes d
        WHERE d.restaurant_id = r.restaurant_id
        AND d.jain = true AND d.veg = true
      )`;
    }

    query += ' ORDER BY r.rating DESC';

    const { rows } = await pool.query(query, params);
    res.json(rows);
  } catch (err) {
    console.error('Restaurants fetch error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Get menu for restaurant
app.get('/api/restaurants/:id/menu', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const user = req.user;

    let query = 'SELECT * FROM dishes WHERE restaurant_id = $1';
    const params = [id];

    // Filter by diet
    if (user.diet === 'veg') {
      query += ' AND veg = true';
    } else if (user.diet === 'jain') {
      query += ' AND jain = true AND veg = true';
    }

    const { rows } = await pool.query(query, params);

    // Filter by allergens if user has stored allergens list
    let filteredRows = rows;
    let allergenWarnings = [];

    const userAllergens = (Array.isArray(user.allergens) ? user.allergens : [])
    .map(a => String(a).toLowerCase().trim());

    if (userAllergens.length > 0) {
      filteredRows = rows.filter(dish => {
        const dishAllergens = (dish.allergens || [])
        .map(a => String(a).toLowerCase().trim());
        return checkAllergens(dish.allergens, user.allergens);
      });

      // Cross-contamination warning: flag dishes that have allergens in the dish's array
      // but are still included after filtering
      allergenWarnings = rows.filter(dish => {
        const dishAllergens = (dish.allergens || [])
        .map(a => String(a).toLowerCase().trim());
        return !checkAllergens(dish.allergens, user.allergens);
      });
    }

    // Suggest alternative dishes filtered by allergens and diet
    const suggestAlternatives = (originalDish) => {
      const suitableAlternatives = rows.filter(dish => {
        const dishAllergens = (dish.allergens || [])
        .map(a => String(a).toLowerCase().trim());
        const allergenSafe = checkAllergens(dish.allergens, user.allergens);
        const dietSafe = user.diet === 'veg' ? dish.veg === true : (user.diet === 'jain' ? (dish.jain && dish.veg) : true);
        return allergenSafe && dietSafe && dish.dish_id !== originalDish.dish_id;
      });

      // Sort by rating, return top 3
      suitableAlternatives.sort((a, b) => (b.rating || 0) - (a.rating || 0));
      return suitableAlternatives.slice(0, 3);
    };

    res.json({
      dishes: filteredRows,
      allergenWarnings: allergenWarnings.length > 0 ? 'Some filtered dishes contained your stored allergens. Please verify with the restaurant about cross-contamination risks.' : null,
      suggestions: filteredRows.length > 0 && filteredRows.length < rows.length
      ? suggestAlternatives(filteredRows[0])
      : null
    });
  } catch (err) {
    console.error('Menu fetch error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Cart operations
app.post('/api/carts', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.user_id;
    const dishId = req.body.dish_id || req.body.dishId;
    const quantity = req.body.quantity ?? 1;

    if (!dishId) {
      return res.status(400).json({ error: 'Dish ID required' });
    }

    if (!Number.isInteger(quantity) || quantity < 1) {
      return res.status(400).json({ error: 'Invalid quantity' });
    }

    const dishResult = await pool.query(
      'SELECT * FROM dishes WHERE dish_id = $1',
      [dishId]
    );

    if (!dishResult.rows.length) {
      return res.status(404).json({ error: 'Dish not found' });
    }

    const dish = dishResult.rows[0];

    const userAllergens = (req.user.allergens || [])
      .map(a => String(a).toLowerCase().trim());

    const dishAllergens = (dish.allergens || [])
      .map(a => String(a).toLowerCase().trim());

    if (!checkAllergens(dish.allergens, req.user.allergens)) {
      return res.status(400).json({
        error: 'Dish contains an allergen in your profile',
        allergenConflict: true
      });
    }

    if (req.user.diet === 'veg' && !dish.veg) {
      return res.status(400).json({ error: 'Dish does not match vegetarian preference' });
    }

    if (req.user.diet === 'jain' && (!dish.jain || !dish.veg)) {
      return res.status(400).json({ error: 'Dish does not match Jain preference' });
    }

    await pool.query(
      `INSERT INTO cart_items (user_id, dish_id, quantity)
       VALUES ($1, $2, $3)
       ON CONFLICT (user_id, dish_id)
       DO UPDATE SET quantity = cart_items.quantity + EXCLUDED.quantity`,
      [userId, dishId, quantity]
    );

    const cart = await pool.query(
      `SELECT ci.*, d.name, d.price, d.spice_level,
              r.cuisine, d.allergens
       FROM cart_items ci
       JOIN dishes d ON ci.dish_id = d.dish_id
       JOIN restaurants r ON d.restaurant_id = r.restaurant_id
       WHERE ci.user_id = $1`,
      [userId]
    );

    res.json(cart.rows);
  } catch (err) {
    console.error('Cart update error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Get cart
app.get('/api/carts', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.user_id;

    const cart = await pool.query(
      `SELECT ci.*, d.name, d.price, d.spice_level,
              r.cuisine, d.allergens
       FROM cart_items ci
       JOIN dishes d ON ci.dish_id = d.dish_id
       JOIN restaurants r ON d.restaurant_id = r.restaurant_id
       WHERE ci.user_id = $1`,
      [userId]
    );

    res.json(cart.rows);
  } catch (err) {
    console.error('Cart fetch error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Clear cart
app.delete('/api/carts', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.user_id;
    await pool.query('DELETE FROM cart_items WHERE user_id = $1', [userId]);
    res.json({ cleared: true });
  } catch (err) {
    console.error('Cart clear error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Preview order - generates confirmation ID
app.post('/api/preview_order', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.user_id;
    const cart = await pool.query(
      `SELECT ci.dish_id, ci.quantity, d.name, d.price, d.restaurant_id
       FROM cart_items ci
       JOIN dishes d ON d.dish_id = ci.dish_id
       WHERE ci.user_id = $1`,
      [userId]
    );

    if (!cart.rows.length) {
      return res.status(400).json({ error: 'Your cart is empty' });
    }

    const total = cart.rows.reduce(
      (sum, item) => sum + Number(item.price) * item.quantity, 0
    );

    if (total > req.user.budget) {
      return res.status(400).json({ error: 'Order exceeds your budget' });
    }

    const confirmation = `conf_${require('crypto').randomUUID()}`;

    await pool.query(
      `INSERT INTO order_previews
       (user_id, confirmation_id, status, cart_snapshot, total_price)
       VALUES ($1, $2, 'PENDING_CONFIRMATION', $3, $4)`,
      [userId, confirmation, JSON.stringify(cart.rows), total]
    );

    res.json({
      confirmation_id: confirmation,
      items: cart.rows,
      total_price: total,
      status: 'PENDING_CONFIRMATION'
    });
  } catch (err) {
    console.error('Order preview error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Explicit authenticated human approval endpoint.
// Do not register this as an MCP tool.
app.post('/api/approve_order', authenticateToken, async (req, res) => {
  try {
    const { confirmation_id } = req.body;
    if (!confirmation_id) {
      return res.status(400).json({ error: 'Confirmation ID required' });
    }

    const result = await pool.query(
      `UPDATE order_previews
       SET status = 'APPROVED', updated_at = NOW()
       WHERE user_id = $1
         AND confirmation_id = $2
         AND status = 'PENDING_CONFIRMATION'
       RETURNING confirmation_id, total_price, cart_snapshot`,
      [req.user.user_id, confirmation_id]
    );

    if (!result.rows.length) {
      return res.status(400).json({ error: 'Invalid or already processed preview' });
    }

    res.json({ success: true, ...result.rows[0] });
  } catch (err) {
    console.error('Approval error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Place order - requires confirmation ID
app.post('/api/place_order', authenticateToken, async (req, res) => {
  const client = await pool.connect();

  try {
    const userId = req.user.user_id;
    const confirmationId = req.body.confirmation_id || req.body.confirmationId;

    if (!confirmationId) {
      return res.status(400).json({ error: 'Confirmation ID required' });
    }

    await client.query('BEGIN');

    const preview = await client.query(
      `SELECT * FROM order_previews
       WHERE user_id = $1
       AND confirmation_id = $2
       AND status = 'APPROVED'
       FOR UPDATE`,
      [userId, confirmationId]
    );

    if (!preview.rows.length) {
      throw new Error('Invalid or already used confirmation ID');
    }

    const cart = await client.query(
      `SELECT ci.quantity, d.price, d.restaurant_id, d.allergens
       FROM cart_items ci
       JOIN dishes d ON d.dish_id = ci.dish_id
       WHERE ci.user_id = $1`,
      [userId]
    );

    if (!cart.rows.length) throw new Error('Cart is empty');

    const approvedSnapshot = preview.rows[0].cart_snapshot;
    const snapshot = typeof approvedSnapshot === 'string'
      ? JSON.parse(approvedSnapshot) : approvedSnapshot;

    const normalizeCart = rows => rows.map(item => ({
      dish_id: String(item.dish_id),
      quantity: Number(item.quantity),
      price: Number(item.price),
      restaurant_id: String(item.restaurant_id)
    })).sort((a, b) => a.dish_id.localeCompare(b.dish_id));

    const currentCart = await client.query(
      `SELECT ci.dish_id, ci.quantity, d.price, d.restaurant_id
       FROM cart_items ci
       JOIN dishes d ON d.dish_id = ci.dish_id
       WHERE ci.user_id = $1`,
      [userId]
    );

    if (JSON.stringify(normalizeCart(snapshot)) !==
        JSON.stringify(normalizeCart(currentCart.rows))) {
      throw new Error('Cart changed after approval. Preview again.');
    }


    const restaurantIds = [...new Set(
      cart.rows.map(item => item.restaurant_id)
    )];

    if (restaurantIds.length !== 1) {
      throw new Error('Cart must contain one restaurant only');
    }

    const total = cart.rows.reduce(
      (sum, item) => sum + Number(item.price) * item.quantity,
      0
    );

    if (total > req.user.budget) {
      throw new Error('Order exceeds your budget');
    }

    const userAllergens = (req.user.allergens || [])
      .map(a => String(a).toLowerCase().trim());

    for (const item of cart.rows) {
      const dishAllergens = (item.allergens || [])
        .map(a => String(a).toLowerCase().trim());

      if (!checkAllergens(item.allergens, req.user.allergens)) {
        throw new Error('Order contains an allergen in your profile');
      }
    }

    const order = await client.query(
      `INSERT INTO orders
       (user_id, confirmation_id, restaurant_id, total_price, status)
       VALUES ($1, $2, $3, $4, 'ACCEPTED')
       RETURNING order_id`,
      [userId, confirmationId, restaurantIds[0], total]
    );

    await client.query(
      `UPDATE order_previews
       SET status = 'ACCEPTED', updated_at = NOW()
       WHERE user_id = $1 AND confirmation_id = $2`,
      [userId, confirmationId]
    );

    await client.query(
      'DELETE FROM cart_items WHERE user_id = $1',
      [userId]
    );

    await client.query('COMMIT');

    res.json({
      success: true,
      order_id: order.rows[0].order_id,
      confirmation_id: confirmationId,
      total_price: total,
      status: 'ACCEPTED'
    });

  } catch (err) {
  try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      console.error('Rollback error:', rollbackError);
    }

    console.error('Order placement error:', err);

    const clientErrorMessages = [
      'Invalid or already used confirmation ID',
      'Cart is empty',
      'Cart must contain one restaurant only',
      'Order exceeds your budget',
      'Order contains an allergen in your profile'
    ];

    const isClientError = clientErrorMessages.includes(err.message);

    res.status(isClientError ? 400 : 500).json({
      error: isClientError ? err.message : 'Internal server error'
    });
  } finally {
    client.release();
  }
});

// Track order status
app.get('/api/orders/:id', authenticateToken, async (req, res) => {
  try {
    const order = await pool.query(
      `SELECT order_id, confirmation_id, restaurant_id,
              total_price, status, created_at, delivered_at
       FROM orders
       WHERE order_id = $1 AND user_id = $2`,
      [req.params.id, req.user.user_id]
    );

    if (!order.rows.length) {
      return res.status(404).json({ error: 'Order not found' });
    }

    res.json(order.rows[0]);
  } catch (err) {
    console.error('Order track error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Cancel order
app.post('/api/orders/:id/cancel', authenticateToken, async (req, res) => {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const order = await client.query(
      `SELECT order_id, confirmation_id, status
       FROM orders
       WHERE order_id = $1 AND user_id = $2
       FOR UPDATE`,
      [req.params.id, req.user.user_id]
    );

    if (!order.rows.length) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Order not found' });
    }

    const current = order.rows[0];

    if (['DELIVERED', 'CANCELLED'].includes(current.status)) {
      await client.query('ROLLBACK');
      return res.status(400).json({
        error: `Cannot cancel an order with status ${current.status}`
      });
    }

    await client.query(
      `UPDATE orders SET status = 'CANCELLED'
       WHERE order_id = $1`,
      [current.order_id]
    );

    await client.query(
      `UPDATE order_previews
       SET status = 'CANCELLED', updated_at = NOW()
       WHERE confirmation_id = $1 AND user_id = $2`,
      [current.confirmation_id, req.user.user_id]
    );

    await client.query('COMMIT');

    res.json({ success: true, status: 'CANCELLED' });

  } catch (err) {
  try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      console.error('Rollback error:', rollbackError);
    }

    console.error('Order cancel error:', err);
    res.status(500).json({ error: 'Internal server error' });
  } finally {
    client.release();
  }
});

// ========== Order Status Simulator (background) ==========

if (require.main === module) {
  // Advance order status every 30 seconds per stage
  setInterval(async () => {
    try {
      await pool.query(`
        UPDATE orders
        SET
          status = CASE status
            WHEN 'ACCEPTED' THEN 'PREPARING'
            WHEN 'PREPARING' THEN 'OUT_FOR_DELIVERY'
            WHEN 'OUT_FOR_DELIVERY' THEN 'DELIVERED'
          END,
          updated_at = NOW(),
          delivered_at = CASE
            WHEN status = 'OUT_FOR_DELIVERY' THEN NOW()
            ELSE delivered_at
          END
        WHERE status IN ('ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY')
          AND updated_at <= NOW() - INTERVAL '30 seconds'
      `);

      await pool.query(`
        UPDATE order_previews op
        SET status = o.status, updated_at = NOW()
        FROM orders o
        WHERE op.confirmation_id = o.confirmation_id
          AND op.user_id = o.user_id
          AND op.status != o.status
      `);
    } catch (err) {
      console.error('Order status simulator error:', err);
    }
  }, 5000);

  const PORT = process.env.PORT || 3000;

  app.listen(PORT, () => {
    console.log(`API server running on port ${PORT}`);
  });
}

module.exports = app;