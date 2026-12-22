require('dotenv').config();

const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const jwt = require('jsonwebtoken');
const { Pool } = require('pg');

const { McpServer, createStreamableHTTPHandler } = require('@anthropic-ai/mcp-sdk');

const app = express();
app.use(helmet());
app.use(cors());
app.use(express.json());

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

// Wait for connection
pool.query('SELECT NOW()', (err) => {
  if (err) console.error('DB connection error:', err);
  else console.log('Connected to PostgreSQL for MCP server');
});

// Rate limiting
const limiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 200 });
app.use(limiter);

// ========== Auth Middleware ==========
function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1]; // Bearer <token>

  if (!token) return res.status(401).json({ error: 'Access token required' });

  jwt.verify(token, process.env.JWT_SECRET, (err, user) => {
    if (err) return res.status(403).json({ error: 'Invalid or expired token' });
    req.user = user;
    next();
  });
}

// ========== MCP Server Setup ==========

const server = new McpServer({
  version: '2024-11-05',
  name: 'tiggy-mcp',
  description: 'Twiggy food delivery MCP server',
});

// ========== MCP Tools Registration ==========

// 1. search_restaurants
server.tool(
  'search_restaurants',
  {
    cuisine: { type: 'string', description: 'Cuisine type (e.g., Indian, Chinese, Italian)' },
    veg: { type: 'boolean', description: 'Filter for vegetarian only' },
    max_price: { type: 'integer', description: 'Maximum price per dish' },
    min_rating: { type: 'number', description: 'Minimum rating (0-5)' },
    max_eta: { type: 'integer', description: 'Maximum delivery ETA in minutes' },
    city: { type: 'string', description: 'City to search in' },
  },
  async ({ cuisine, veg, max_price, min_rating, max_eta, city }) => {
    const userId = req.user.user_id;
    const user = await pool.query(
      'SELECT diet, allergens, city as user_city, budget FROM users WHERE user_id = $1',
      [userId]
    );

    let query = 'SELECT r.*, d.*, AVG(d.rating) as avg_dish_rating FROM restaurants r JOIN dishes d ON r.restaurant_id = d.restaurant_id WHERE r.is_open = true';
    const params = [user.rows[0].user_city];

    if (cuisine) {
      query += ` AND LOWER(r.cuisine) LIKE LOWER($${params.length + 1})`;
      params.push(cuisine);
    }
    if (veg !== undefined) {
      if (user.rows[0].diet === 'veg') {
        query += ` AND d.veg = true`;
      } else if (user.rows[0].diet === 'jain') {
        query += ` AND d.jain = true AND d.veg = true`;
      } else if (user.rows[0].diet === 'eggetarian') {
        query += ` AND (d.veg = true OR (d.description LIKE '%egg%' AND d.veg = false))`;
      }
      // nonveg: no filter on veg
    }
    if (max_price !== undefined) {
      query += ` AND d.price <= $${params.length + 1}`;
      params.push(max_price);
    }
    if (min_rating !== undefined) {
      query += ` AND d.rating >= $${params.length + 1}`;
      params.push(min_rating);
    }
    if (max_eta !== undefined) {
      // ETA = prep time + travel time (estimate 15min travel)
      query += ` AND (r.prep_time + 15) <= $${params.length + 1}`;
      params.push(max_eta);
    }
    if (city) {
      query += ` AND LOWER(r.city) LIKE LOWER($${params.length + 1})`;
      params.push(city);
    }

    query += ' GROUP BY r.restaurant_id, d.dish_id ORDER BY avg_dish_rating DESC LIMIT 20';

    const { rows } = await pool.query(query, params);

    // Remove dishes that violate allergens
    const filteredRows = rows.filter(row => {
      const dishAllergens = row.allergens || [];
      const userAllergens = user.rows[0].allergens || [];
      return !userAllergens.some(a => dishAllergens.includes(a));
    });

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            filteredRows.map(r => ({
              restaurant_id: r.restaurant_id,
              name: r.name,
              cuisine: r.cuisine,
              price_range: r.price_range,
              rating: r.rating,
              prep_time: r.prep_time,
              city: r.city,
              dishes: filteredRows
                .filter(fr => fr.restaurant_id === r.restaurant_id)
                .map(d => ({
                  dish_id: d.dish_id,
                  name: d.name,
                  price: d.price,
                  veg: d.veg,
                  jain: d.jain,
                  spice_level: d.spice_level,
                  allergens: d.allergens,
                  description: d.description,
                })),
            })),
            null,
            2
          ),
        },
      ],
    };
  }
);

// 2. get_menu
server.tool(
  'get_menu',
  {
    restaurant_id: { type: 'string', description: 'Restaurant UUID' },
  },
  async ({ restaurant_id }) => {
    const userId = req.user.user_id;
    const user = await pool.query(
      'SELECT diet, allergens FROM users WHERE user_id = $1',
      [userId]
    );

    let query = 'SELECT * FROM dishes WHERE restaurant_id = $1';
    const params = [restaurant_id];

    if (user.rows[0].diet === 'veg') {
      query += ' AND veg = true';
    } else if (user.rows[0].diet === 'jain') {
      query += ' AND jain = true AND veg = true';
    }

    const { rows } = await pool.query(query, params);

    // Filter allergens
    const filtered = rows.filter(row => {
      const dishAllergens = row.allergens || [];
      const userAllergens = user.rows[0].allergens || [];
      return !userAllergens.some(a => dishAllergens.includes(a));
    });

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(filtered, null, 2),
        },
      ],
    };
  }
);

// 3. add_to_cart
server.tool(
  'add_to_cart',
  {
    dish_id: { type: 'string', description: 'Dish UUID' },
    quantity: { type: 'integer', description: 'Quantity (default 1)', minimum: 1 },
  },
  async ({ dish_id, quantity }) => {
    const userId = req.user.user_id;

    // Check if item already in cart
    const existing = await pool.query(
      'SELECT quantity FROM cart_items WHERE user_id = $1 AND dish_id = $2',
      [userId, dish_id]
    );

    if (existing.rows.length > 0) {
      await pool.query(
        'UPDATE cart_items SET quantity = quantity + $1 WHERE user_id = $2 AND dish_id = $3',
        [quantity, userId, dish_id]
      );
    } else {
      await pool.query(
        'INSERT INTO cart_items (user_id, dish_id, quantity) VALUES ($1, $2, $3)',
        [userId, dish_id, quantity]
      );
    }

    const cart = await pool.query(
      'SELECT ci.*, d.name, d.price, d.spice_level, d.cuisine, d.allergens FROM cart_items ci JOIN dishes d ON ci.dish_id = d.dish_id WHERE user_id = $1',
      [userId]
    );

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(cart.rows, null, 2),
        },
      ],
    };
  }
);

// 4. view_cart
server.tool(
  'view_cart',
  {},
  async () => {
    const userId = req.user.user_id;
    const cart = await pool.query(
      'SELECT ci.*, d.name, d.price, d.spice_level, d.cuisine, d.allergens FROM cart_items ci JOIN dishes d ON ci.dish_id = d.dish_id WHERE user_id = $1',
      [userId]
    );

    let total = 0;
    const items = cart.rows.map(item => {
      total += item.price * item.quantity;
      return {
        ...item,
        subtotal: item.price * item.quantity,
      };
    });

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            items,
            total_price: total,
            item_count: cart.rows.length,
          }, null, 2),
        },
      ],
    };
  }
);

// 5. preview_order
server.tool(
  'preview_order',
  {
    confirmation_id: { type: 'string', description: 'Existing confirmation ID (optional)' },
  },
  async () => {
    const userId = req.user.user_id;
    const { confirmation_id } = req.params;

    let newConfirmation = `conf_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;

    if (confirmation_id) {
      // Check if existing confirmation belongs to user
      const existing = await pool.query(
        'SELECT * FROM order_previews WHERE user_id = $1 AND confirmation_id = $2',
        [userId, confirmation_id]
      );
      if (existing.rows.length > 0) {
        newConfirmation = confirmation_id;
      }
    }

    // Store preview
    await pool.query(
      'INSERT INTO order_previews (user_id, confirmation_id, status) VALUES ($1, $2, $3)',
      [userId, newConfirmation, 'PLACED']
    );

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            confirmation_id: newConfirmation,
            status: 'PLACED',
            message: 'Review your order. Use this confirmation ID to place the order.',
          }, null, 2),
        },
      ],
    };
  }
);

// 6. place_order
server.tool(
  'place_order',
  {
    confirmation_id: { type: 'string', description: 'Confirmation ID from preview_order' },
  },
  async ({ confirmation_id }) => {
    const userId = req.user.user_id;

    // Verify confirmation ID exists and belongs to user
    const preview = await pool.query(
      'SELECT * FROM order_previews WHERE user_id = $1 AND confirmation_id = $2 AND status = $3',
      [userId, confirmation_id, 'PLACED']
    );

    if (preview.rows.length === 0) {
      throw new Error('Invalid or expired confirmation ID. Please run preview_order first.');
    }

    // Get cart items to calculate total
    const cart = await pool.query(
      'SELECT ci.*, d.price, d.allergens FROM cart_items ci JOIN dishes d ON ci.dish_id = d.dish_id WHERE user_id = $1',
      [userId]
    );

    let total = 0;
    const allergenCheck = [];

    for (const item of cart.rows) {
      total += item.price * item.quantity;
      if (item.allergens) {
        allergenCheck.push(...item.allergens);
      }
    }

    // Check budget
    const user = await pool.query(
      'SELECT budget FROM users WHERE user_id = $1',
      [userId]
    );
    if (total > user.rows[0].budget) {
      throw new Error(`Order total ₹${total} exceeds your budget of ₹${user.rows[0].budget}`);
    }

    // Check for allergens in order
    const userAllergens = (await pool.query(
      'SELECT allergens FROM users WHERE user_id = $1',
      [userId]
    )).rows[0].allergens;

    for (const allergen of userAllergens) {
      if (allergenCheck.includes(allergen)) {
        throw new Error(`Order contains your allergen: ${allergen}. Please remove it from your cart.`);
      }
    }

    // Update status to ACCEPTED
    await pool.query(
      'UPDATE order_previews SET status = $1 WHERE confirmation_id = $2',
      ['ACCEPTED', confirmation_id]
    );

    // Create final order record
    const restaurantId = cart.rows[0]?.restaurant_id;
    await pool.query(
      `INSERT INTO orders (user_id, confirmation_id, restaurant_id, total_price, status)
       VALUES ($1, $2, $3, $4, 'ACCEPTED')`,
      [userId, confirmation_id, restaurantId, total]
    );

    // Clear cart
    await pool.query('DELETE FROM cart_items WHERE user_id = $1', [userId]);

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            success: true,
            order_id: `ord_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
            confirmation_id,
            total_price: total,
            status: 'ACCEPTED',
            message: 'Order placed successfully!',
          }, null, 2),
        },
      ],
    };
  }
);

// 7. track_order
server.tool(
  'track_order',
  {
    order_id: { type: 'string', description: 'Order UUID from place_order response' },
  },
  async ({ order_id }) => {
    const order = await pool.query(
      'SELECT * FROM orders WHERE order_id = $1',
      [order_id]
    );

    if (order.rows.length === 0) {
      throw new Error('Order not found');
    }

    // Also check order_previews for status updates
    const preview = await pool.query(
      'SELECT status FROM order_previews WHERE confirmation_id = $1',
      [order.confirmation_id]
    );

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            order_id: order.order_id,
            status: order.status || preview.rows[0]?.status || 'PLACED',
            restaurant_id: order.restaurant_id,
            created_at: order.created_at,
            delivered_at: order.delivered_at,
          }, null, 2),
        },
      ],
    };
  }
);

// 8. cancel_order
server.tool(
  'cancel_order',
  {
    order_id: { type: 'string', description: 'Order UUID from place_order response' },
  },
  async ({ order_id }) => {
    const order = await pool.query(
      'SELECT * FROM orders WHERE order_id = $1',
      [order_id]
    );

    if (order.rows.length === 0) {
      throw new Error('Order not found');
    }

    // Check if order can be cancelled (not yet delivered)
    if (order.status === 'DELIVERED') {
      throw new Error('Cannot cancel a delivered order');
    }

    await pool.query(
      'UPDATE orders SET status = $1 WHERE order_id = $2',
      ['CANCELLED', order_id]
    );

    // Also update order_previews
    await pool.query(
      'UPDATE order_previews SET status = $1 WHERE confirmation_id = $2',
      ['CANCELLED', order.confirmation_id]
    );

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            success: true,
            order_id,
            status: 'CANCELLED',
            message: 'Order cancelled successfully',
          }, null, 2),
        },
      ],
    };
  }
);

// ========== HTTP Handlers ==========

// Streamable HTTP handler for MCP
app.use('/mcp', createStreamableHTTPHandler({ server }));

// Health check
app.get('/health', (req, res) => {
  res.json({ status: 'ok', message: 'Twiggy MCP server is running' });
});

// ========== Start Server ==========

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => {
  console.log(`Twiggy MCP server running on port ${PORT}`);
  console.log('MCP endpoint available at: /mcp');
});

module.exports = app;