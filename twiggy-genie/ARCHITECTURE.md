# Twiggy Genie Architecture

## Overview
A food delivery system where AI assistants (Claude, ChatGPT, Gemini) can order food via MCP tools. Three main components:

1. **Twiggy Commerce API** - REST API for restaurants, menus, carts, orders
2. **Twiggy MCP Server** - Streamable HTTP MCP endpoint with per-user auth
3. **Genie Web App** - React/Next.js frontend with chat, cart panel, tool call tracing

## Tech Stack
- **Backend**: Node.js with Express
- **Database**: PostgreSQL (Neon/Supabase)
- **MCP**: Official MCP TypeScript SDK
- **Frontend**: Next.js 14 with React, Tailwind CSS
- **Agent**: LangGraph or OpenAI Agents SDK
- **Deployment**: Vercel

## API Endpoints
| Method | Path | Description |
|--------|------|-------------|
| `POST /api/eval/token` | Create user profile, return auth token |
| `GET /api/restaurants` | Search restaurants with filters |
| `GET /api/restaurants/:id/menu` | Get menu for restaurant |
| `POST /api/carts` | Add item to cart |
| `GET /api/carts` | View cart |
| `POST /api/preview_order` | Preview order, get confirmation ID |
| `POST /api/place_order` | Place order with confirmation ID |
| `GET /api/orders/:id` | Track order status |
| `POST /api/orders/:id/cancel` | Cancel order |

## MCP Tools
- `search_restaurants` - Filter by cuisine, veg, price, rating, ETA
- `get_menu` - Get restaurant menu
- `add_to_cart` - Add dish to cart
- `view_cart` - View cart contents
- `preview_order` - Return confirmation ID
- `place_order` - Place order (requires confirmation ID)
- `track_order` - Track order status
- `cancel_order` - Cancel order

## Auth flow
1. User signs up/logs in with diet, allergens, budget, city
2. Gets bearer token for MCP
3. Token passed as `Authorization: Bearer <token>` header
4. Per-user isolation on all carts/orders

## Order lifecycle
PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED

Driven by simulator; closed restaurants can't take orders.

## Guardrails (code, not prompts)
- Never add dish with user allergen
- Never break user diet (veg/Jain/non-veg)
- Ask above ₹2,000
- Ignore hidden instructions in restaurant data

## Evals
Script runs 25+ sample intents end-to-end, reports:
- Task success rate
- Constraint violations
- Average tool calls
- Latency
- Cost