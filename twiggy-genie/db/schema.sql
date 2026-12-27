-- Database schema for Twiggy Genie

-- Enable UUID extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- Users table
CREATE TABLE IF NOT EXISTS users (
  user_id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  email VARCHAR(255) UNIQUE NOT NULL,
  password VARCHAR(255) NOT NULL,
  diet VARCHAR(20) NOT NULL DEFAULT 'nonveg' CHECK (diet IN ('veg', 'nonveg', 'jain', 'eggetarian')),
  allergens JSONB DEFAULT '[]',
  city VARCHAR(100) NOT NULL DEFAULT 'bangalore',
  budget INTEGER NOT NULL DEFAULT 500,
  created_at TIMESTAMP DEFAULT NOW()
);

-- Restaurants table
CREATE TABLE IF NOT EXISTS restaurants (
  restaurant_id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name VARCHAR(255) NOT NULL,
  description TEXT,
  cuisine VARCHAR(100),
  location VARCHAR(255),
  is_open BOOLEAN DEFAULT true,
  rating DECIMAL(3,2) DEFAULT 0,
  price_range VARCHAR(50),
  prep_time INTEGER DEFAULT 20, -- minutes
  city VARCHAR(100) NOT NULL DEFAULT 'bangalore'
);

-- Dishes table
CREATE TABLE IF NOT EXISTS dishes (
  dish_id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  restaurant_id UUID REFERENCES restaurants(restaurant_id),
  name VARCHAR(255) NOT NULL,
  description TEXT,
  price INTEGER NOT NULL,
  veg BOOLEAN DEFAULT false,
  jain BOOLEAN DEFAULT false,
  spice_level INTEGER DEFAULT 0 CHECK (spice_level >= 0 AND spice_level <= 5),
  allergens JSONB DEFAULT '[]',
  rating DECIMAL(3,2) DEFAULT 0,
  prep_time INTEGER DEFAULT 15 -- minutes
);

-- Cart items table
CREATE TABLE IF NOT EXISTS cart_items (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID REFERENCES users(user_id) ON DELETE CASCADE,
  dish_id UUID REFERENCES dishes(dish_id),
  quantity INTEGER DEFAULT 1,
  added_at TIMESTAMP DEFAULT NOW(),
  UNIQUE (user_id, dish_id)
);

-- Order previews (confirmation IDs)
CREATE TABLE IF NOT EXISTS order_previews (
  order_id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID REFERENCES users(user_id) ON DELETE CASCADE,
  confirmation_id VARCHAR(100) UNIQUE NOT NULL,
  status VARCHAR(30) NOT NULL DEFAULT 'PLACED' CHECK (status IN ('PENDING_CONFIRMATION', 'PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED')),
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

-- Orders table (final order record)
CREATE TABLE IF NOT EXISTS orders (
  order_id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID REFERENCES users(user_id) ON DELETE SET NULL,
  confirmation_id VARCHAR(100),
  restaurant_id UUID REFERENCES restaurants(restaurant_id),
  total_price INTEGER DEFAULT 0,
  status VARCHAR(30) NOT NULL DEFAULT 'PLACED' CHECK (status IN ('PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED')),
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW(),
  delivered_at TIMESTAMP
);

-- Indexes for performance
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
CREATE INDEX IF NOT EXISTS idx_restaurants_city ON restaurants(city);
CREATE INDEX IF NOT EXISTS idx_restaurants_open ON restaurants(is_open);
CREATE INDEX IF NOT EXISTS idx_dishes_restaurant ON dishes(restaurant_id);
CREATE INDEX IF NOT EXISTS idx_dishes_vegetarian ON dishes(veg);
CREATE INDEX IF NOT EXISTS idx_dishes_jain ON dishes(jain);
CREATE INDEX IF NOT EXISTS idx_cart_items_user ON cart_items(user_id);
CREATE INDEX IF NOT EXISTS idx_order_previews_user ON order_previews(user_id);
CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id);