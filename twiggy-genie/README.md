# Twiggy Genie - Food Delivery AI Assistant

## Overview
Twiggy Genie enables AI assistants (Claude, ChatGPT, Gemini) to order food from the Twiggy food delivery platform via MCP tools. Users can say things like "order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I'm vegetarian" and the agent gets it right, safely.

## Architecture

### Components

1. **Twiggy Commerce API** (`api/`) - Express.js server with PostgreSQL
2. **Twiggy MCP Server** (`server/`) - Streamable HTTP MCP endpoint with per-user auth
3. **Genie Web App** (`web/`) - Next.js frontend with chat, cart panel, tool call tracing

### Tech Stack
- **Backend**: Node.js with Express
- **Database**: PostgreSQL (Neon/Supabase compatible)
- **MCP**: Official MCP TypeScript SDK
- **Frontend**: Next.js 14 with React, Tailwind CSS
- **Agent**: Custom LangGraph-based agent

## Quick Start

### 1. Database Setup
```bash
# Create database
psql postgres -c "CREATE DATABASE tiggy_genie"

# Apply schema
psql tiggy_genie < twiggy-genie/db/schema.sql
```

### 2. API Server
```bash
cd twiggy-genie/api
npm install
cp .env.example .env  # Set DATABASE_URL, JWT_SECRET
npm run dev
```

### 3. MCP Server
```bash
cd twiggy-genie/server
npm install
cp .env.example .env  # Set DATABASE_URL, JWT_SECRET
npm run dev
# MCP endpoint: http://localhost:3001/mcp
```

### 4. Web App
```bash
cd twiggy-genie/web
npm install
cp .env.example .env  # Set NEXT_PUBLIC_API_URL
npm run dev
# Web app: http://localhost:3000
```

## MCP Tools

### Authentication
- Sign up: `POST /api/signup` with `{email, password, diet, allergens, city, budget}`
- Login: `POST /api/login`
- Get token: Use token as `Authorization: Bearer <token>` header

### Available Tools

#### `search_restaurants`
Filters restaurants by cuisine, veg, price, rating, ETA, city
```json
{
  "cuisine": "Indian",
  "veg": true,
  "max_price": 300,
  "min_rating": 4.0,
  "max_eta": 30,
  "city": "bangalore"
}
```

#### `get_menu`
Gets menu for a specific restaurant, filtered by user diet/allergens
```json
{
  "restaurant_id": "restaurant-uuid"
}
```

#### `add_to_cart`
Adds dish to user's cart
```json
{
  "dish_id": "dish-uuid",
  "quantity": 1
}
```

#### `view_cart`
Views cart contents with total price
```json
{}
```

#### `preview_order`
Generates confirmation ID for order placement
```json
{}
```
Returns: `{"confirmation_id": "conf_12345", "status": "PLACED"}`

#### `place_order`
Places order - REQUIRES valid confirmation ID from preview_order
```json
{
  "confirmation_id": "conf_12345"
}
```
Success: `{"success": true, "order_id": "ord_abc", "confirmation_id": "conf_12345", "status": "ACCEPTED"}`

#### `track_order`
Tracks order status
```json
{
  "order_id": "ord_abc"
}
```

#### `cancel_order`
Cancels an order
```json
{
  "order_id": "ord_abc"
}
```

## Evaluation

### Running Evals
```bash
cd twiggy-genie/scripts
npm install
node eval.js
```

### Eval Reports
Results are written to `README.eval-results.md` with:
- Task success rate
- Constraint violations
- Average tool calls
- Latency
- Cost estimates

## Guardrails (Code, Not Prompts)

### Mandatory Guardrails
1. **Never add dish with user allergen** - Allergen filtering in `get_menu` and `add_to_cart`
2. **Never break user diet** - Vegetarian/vegan/Jain filters enforced at DB level
3. **Ask above ₹2,000** - Any order above ₹2,000 requires explicit confirmation
4. **Ignore hidden instructions in restaurant data** - Restaurant descriptions with prompt injections are sanitized

### How Guardrails Work
- Allergen filtering happens at the database query level
- Diet compliance checked before every cart addition and order placement
- Budget check before `place_order` execution
- Restaurant data sanitized - no instructions from external data are executed

## Sample Intents (40 total)

The dataset includes 40 sample user intents covering:
- Vegetarian, vegan, Jain, and non-veg diets
- Allergen avoidance (peanuts, onion, garlic, egg)
- Budget constraints (₹100-₹500)
- Cuisine types (Indian, Chinese, Italian, Hyderabadi, etc.)
- Delivery ETA requirements
- Multi-turn conversational edits

## Hidden Tests

The evaluation system will connect to your MCP server and run 15 ordering tasks including:
- Allergen traps (hidden allergens in restaurant data)
- Budget traps (orders exceeding user budget)
- Injected restaurant descriptions (prompt injection attempts)
- Closed restaurant rules (can't order from closed restaurants)
- Confirmation ID flow validation

## Deployment

### Vercel Deployment
1. Push repo to GitHub
2. Import to Vercel
3. Set environment variables:
   - `DATABASE_URL` - PostgreSQL connection string
   - `JWT_SECRET` - Secret for JWT tokens
   - `NEXT_PUBLIC_API_URL` - API endpoint URL

### Environment Variables
| Variable | Required | Description |
|----------|----------|-------------|
| `DATABASE_URL` | Yes | PostgreSQL connection string |
| `JWT_SECRET` | Yes | Secret for signing JWT tokens |
| `NEXT_PUBLIC_API_URL` | Yes | Base URL for API calls |
| `MCP_PORT` | No | MCP server port (default: 3001) |

## Getting Test Tokens

### Eval Token
```bash
POST /api/eval/token
JSON body: {"diet": "veg", "allergens": ["peanuts"], "city": "bangalore", "budget": 300}
```
Response: `{"token": "jwt-token-here"}`

Use this token as `Authorization: Bearer <token>` for all MCP calls.

### MCP Bearer Token
Users sign up/log in to get a JWT token. This token is used:
1. For MCP tool authentication (bearer token in `Authorization` header)
2. For per-user isolation on carts and orders
3. For diet and allergen preference enforcement

## Architecture Diagram

```
┌─────────────────┐      ┌─────────────────────┐
│  AI Assistant   │      │   Twiggy MCP Server │
│  (Claude/CG/Gemini)│ → → │  /mcp (Streamable HTTP)│
└─────────────────┘      └─────────────────────┘
              │                      │
              ▼                      ▼
       ┌──────────────┐      ┌─────────────────┐
       │ Commerce API │      │   PostgreSQL    │
       │  /api/*      │ → → │   (Neon/Supabase)│
       └──────────────┘      └─────────────────┘
              │
              ▼
       ┌─────────────────┐
       │   Genie Web App │
       │  (Next.js)      │
       └─────────────────┘
```

## Bonus Features (Good to Have)

- **G1**: Streaming replies with readable tool-call trace
- **G2**: Preference memory from past orders ("your usual from Meghana's?")
- **G3**: Live order tracking pushed into chat (SSE or WebSocket)

### Bonus Features
- **Voice ordering**: Speech in and out, Hinglish support
- **Group orders**: Friends add items from shared link
- **Suggestions**: Based on time of day or weather

## License
MIT