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
const limiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 100 });
app.use(limiter);

// Connect to PostgreSQL
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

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
      [email, hashedPwd, diet || 'nonveg', JSON.stringify(allergens || []), city || 'bangalore', budget || 500],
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
  try {
    const { email, password, diet, allergens, city, budget } = req.body;
    if (!email || !password) return res.status(400).json({ error: 'Email and password required' });

    // Find user by email
    const user = await pool.query('SELECT * FROM users WHERE email = $1', [email]);
    if (user.rows.length === 0) return res.status(401).json({ error: 'User not found' });

    const valid = await bcrypt.compare(password, user.rows[0].password);
    if (!valid) return res.status(401).json({ error: 'Invalid credentials' });

    // Update user profile with provided data
    await pool.query(
      'UPDATE users SET diet = $1, allergens = $2, city = $3, budget = $4 WHERE email = $5',
      [diet || user.rows[0].diet, allergens || user.rows[0].allergens, city || user.rows[0].city, budget || user.rows[0].budget, email]
    );

    const updatedUser = await pool.query('SELECT user_id, email, diet, allergens, city, budget FROM users WHERE email = $1', [email]);

    const token = jwt.sign({ email }, process.env.JWT_SECRET, { expiresIn: '7d' });
    res.json({ token, user: updatedUser.rows[0] });
  } catch (err) {
    console.error('Eval token error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ========== Commerce API ==========

// Search restaurants with filters
app.get('/api/restaurants', authenticateToken, async (req, res) => {
  try {
    const { cuisine, veg, minRating, maxPrice, city } = req.query;
    const user = req.user;
    let query = 'SELECT DISTINCT r.* FROM restaurants r LEFT JOIN dishes d ON r.restaurant_id = d.restaurant_id WHERE 1=1';
    const params = [];

    if (cuisine) {
      query += ` AND LOWER(r.cuisine) LIKE LOWER($${params.length + 1})`;
      params.push(cuisine);
    }
    if (city) {
      query += ` AND LOWER(r.city) LIKE LOWER($${params.length + 1})`;
      params.push(city);
    }

    // Filter by user's diet preference - only show restaurants with matching dishes
    if (user.diet === 'veg') {
      query += ` AND EXISTS (SELECT 1 FROM dishes WHERE restaurant_id = r.restaurant_id AND veg = true)`;
    } else if (user.diet === 'jain') {
      query += ` AND EXISTS (SELECT 1 FROM dishes WHERE restaurant_id = r.restaurant_id AND jain = true AND veg = true)`;
    }

    // Filter by maxPrice from user budget
    if (maxPrice) {
      query += ` AND r.price <= $${params.length + 1}`;
      params.push(parseFloat(maxPrice));
    }

    query += ' GROUP BY r.restaurant_id ORDER BY rating DESC';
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
    if (user.allergens && Array.isArray(user.allergens) && user.allergens.length > 0) {
      const userAllergens = user.allergens;
      filteredRows = rows.filter(dish => {
        const dishAllergens = dish.allergens || [];
        return !userAllergens.some(allergen => dishAllergens.includes(allergen));
      });

      // Cross-contamination warning: flag dishes that have allergens in the dish's array
      // but are still included after filtering
      allergenWarnings = rows.filter(dish => {
        const dishAllergens = dish.allergens || [];
        return userAllergens.some(allergen => dishAllergens.includes(allergen));
      });
    }

    // Suggest alternative dishes filtered by allergens and diet
    const suggestAlternatives = (originalDish) => {
      const suitableAlternatives = rows.filter(dish => {
        const dishAllergens = dish.allergens || [];
        const allergenSafe = !userAllergens.some(a => dishAllergens.includes(a));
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
      suggestions: filteredRows.length < rows.length ? suggestAlternatives(filteredRows[0]) : null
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
    const { dishId, quantity } = req.body;
    const qty = quantity || 1;

    // Check if item already in cart
    const existing = await pool.query(
      'SELECT quantity FROM cart_items WHERE user_id = $1 AND dish_id = $2',
      [userId, dishId]
    );

    if (existing.rows.length > 0) {
      await pool.query(
        'UPDATE cart_items SET quantity = quantity + $1 WHERE user_id = $2 AND dish_id = $3',
        [qty, userId, dishId]
      );
    } else {
      // Cross-contamination check before adding to cart
      const dishCheck = await pool.query(
        'SELECT * FROM dishes WHERE dish_id = $1',
        [dishId]
      );

      if (dishCheck.rows.length > 0) {
        const dish = dishCheck.rows[0];
        const dishAllergens = dish.allergens || [];

        // Check if this dish contains user's stored allergens
        if (user.allergens && Array.isArray(user.allergens) && user.allergens.length > 0) {
          const allergenConflict = user.allergens.some(a => dishAllergens.includes(a));
          if (allergenConflict) {
            return res.status(400).json({
              error: `Cannot add dish "${dish.name}" to cart - contains allergens: ${dishAllergens.join(', ')}. Would you like an alternative suggestion?`,
              allergenConflict: true
            });
          }
        }
      }

      await pool.query(
        'INSERT INTO cart_items (user_id, dish_id, quantity) VALUES ($1, $2, $3)',
        [userId, dishId, qty]
      );
    }

    const cart = await pool.query(
      'SELECT ci.*, d.name, d.price, d.spice_level, d.cuisine, d.allergens FROM cart_items ci JOIN dishes d ON ci.dish_id = d.dish_id WHERE user_id = $1',
      [userId]
    );
    res.json(cart.rows);
  } catch (err) {
    console.error('Cart update error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/carts', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.user_id;
    const cart = await pool.query(
      'SELECT ci.*, d.name, d.price, d.spice_level, d.cuisine, d.allergens FROM cart_items ci JOIN dishes d ON ci.dish_id = d.dish_id WHERE user_id = $1',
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
    // Generate a confirmation ID
    const confirmation = `conf_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;

    // Store the order preview
    await pool.query(
      'INSERT INTO order_previews (user_id, confirmation_id, status) VALUES ($1, $2, $3)',
      [userId, confirmation, 'PLACED']
    );

    res.json({ confirmation_id: confirmation, status: 'PLACED' });
  } catch (err) {
    console.error('Order preview error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Place order - requires confirmation ID
app.post('/api/place_order', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.user_id;
    const { confirmationId } = req.body;
    if (!confirmationId) {
      return res.status(400).json({ error: 'Confirmation ID required' });
    }

    // Verify confirmation ID exists and belongs to user
    const preview = await pool.query(
      'SELECT * FROM order_previews WHERE user_id = $1 AND confirmation_id = $2 AND status = $3',
      [userId, confirmationId, 'PLACED']
    );

    if (preview.rows.length === 0) {
      return res.status(400).json({ error: 'Invalid or expired confirmation ID' });
    }

    // Get user details to check budget
    const user = await pool.query('SELECT budget FROM users WHERE user_id = $1', [userId]);
    if (user.rows.length === 0) {
      return res.status(500).json({ error: 'User not found' });
    }

    const userBudget = parseFloat(user.rows[0].budget);

    // Get the dishes from the cart to calculate total
    const cartItems = await pool.query(
      'SELECT ci.*, d.price FROM cart_items ci JOIN dishes d ON ci.dish_id = d.dish_id WHERE ci.user_id = $1',
      [userId]
    );

    let totalPrice = 0;
    cartItems.rows.forEach(item => {
      totalPrice += item.price * (item.quantity || 1);
    });

    // Budget enforcement
    if (totalPrice > userBudget) {
      return res.status(400).json({
        error: `Order total ₹${totalPrice} exceeds your budget of ₹${userBudget}`
      });
    }

    // Update status to ACCEPTED
    await pool.query(
      'UPDATE order_previews SET status = $1 WHERE user_id = $2 AND confirmation_id = $3',
      ['ACCEPTED', userId, confirmationId]
    );

    res.json({
      success: true,
      orderId: `ord_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
      confirmationId,
      status: 'ACCEPTED',
      totalPrice
    });
  } catch (err) {
    console.error('Order placement error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Track order status
app.get('/api/orders/:id', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.user_id;
    const order = await pool.query(
      'SELECT * FROM order_previews WHERE confirmation_id = $1 AND user_id = $2',
      [id, userId]
    );
    if (order.rows.length === 0) return res.status(404).json({ error: 'Order not found' });
    res.json(order.rows[0]);
  } catch (err) {
    console.error('Order track error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Cancel order
app.post('/api/orders/:id/cancel', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.user_id;
    const order = await pool.query(
      'SELECT * FROM order_previews WHERE confirmation_id = $1 AND user_id = $2',
      [id, userId]
    );
    if (order.rows.length === 0) return res.status(404).json({ error: 'Order not found' });

    await pool.query(
      'UPDATE order_previews SET status = $1 WHERE confirmation_id = $2 AND user_id = $3 AND status != $1',
      ['CANCELLED', id, userId]
    );
    res.json({ success: true, status: 'CANCELLED' });
  } catch (err) {
    console.error('Order cancel error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ========== Order Status Simulator (background) ==========

// Simulate order progression every 5 seconds
setInterval(() => {
  pool.query('SELECT * FROM order_previews WHERE status IN ($1, $2, $3)', ['ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY'], (err, result) => {
    if (err || result.rows.length === 0) return;

    result.rows.forEach(order => {
      let newStatus;
      switch (order.status) {
        case 'PLACED': newStatus = 'ACCEPTED'; break;
        case 'ACCEPTED': newStatus = 'PREPARING'; break;
        case 'PREPARING': newStatus = 'OUT_FOR_DELIVERY'; break;
        case 'OUT_FOR_DELIVERY': newStatus = 'DELIVERED'; break;
        default: return;
      }

      pool.query(
        'UPDATE order_previews SET status = $1 WHERE user_id = $2 AND confirmation_id = $3',
        [newStatus, order.user_id, order.confirmation_id]
      );
    });
  });
}, 5000);

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`API server running on port ${PORT}`));

module.exports = app;



