

# Twiggy Genie – Food Delivery AI Assistant

## Overview

Twiggy Genie is an AI-powered food ordering platform that allows AI assistants such as Claude, ChatGPT and other MCP-compatible clients to interact with a food delivery system.

Users can make natural-language requests such as:

> Order something vegetarian under ₹300, without peanuts.

The AI assistant uses MCP tools to search restaurants, explore menus, manage carts and place orders.

## Architecture

### Components

1. **Commerce API (`api/`)** – Express.js backend with PostgreSQL.
2. **MCP Server (`server/`)** – Streamable HTTP MCP server with Bearer-token authentication.
3. **Web Application (`web/`)** – Next.js frontend.
4. **Database** – PostgreSQL containing restaurant, dish, user and order information.

### Tech Stack

- Node.js and Express.js
- PostgreSQL
- Official Model Context Protocol SDK
- JWT authentication
- Next.js, React and Tailwind CSS
- Zod for input validation

## Project Setup

### 1. Requirements

Install:

- Node.js
- PostgreSQL
- Git
- An MCP-compatible AI assistant

### 2. Clone the Repository

```bash
git clone https://github.com/Mohd-Abdul-Nawaz/Twiggy-Genie-order-food-from-any-AI-assistant-over-MCP.git
cd Twiggy-Genie-order-food-from-any-AI-assistant-over-MCP/twiggy-genie
```

### 3. Database Setup

Create the database:

```sql
CREATE DATABASE tiggy_genie;
```

Apply the database schema:

```bash
psql -U postgres -d tiggy_genie -f db/schema.sql
```

Configure the database connection and JWT secret in `api/.env`.

### 4. Install Dependencies

```bash
npm install

cd api
npm install

cd ../server
npm install
```

### 5. Import Dataset

Place the dataset CSV files inside the `dataset/` directory.

Required files:

- `restaurants.csv`
- `dishes.csv`

The dataset directory can also be configured using the `DATASET_DIR` environment variable.

Run the importer from the project root:

```bash
node import-dataset.js
```

### 6. Start the API Server

```bash
cd api
npm start
```

### 7. Start the MCP Server

Open another terminal:

```bash
cd server
npm start
```

MCP endpoint:

```text
http://localhost:3001/mcp
```

The MCP server uses Bearer-token authentication.

## MCP Tools

Twiggy Genie exposes eight MCP tools.

| Tool | Description |
|---|---|
| `search_restaurants` | Search restaurants using preferences and filters. |
| `get_menu` | Retrieve restaurant menus. |
| `add_to_cart` | Add dishes to the shopping cart. |
| `view_cart` | View cart items and totals. |
| `preview_order` | Generate an order confirmation ID. |
| `place_order` | Validate and place an order. |
| `track_order` | Retrieve order status. |
| `cancel_order` | Cancel an eligible order. |

### Order Workflow

1. Search for restaurants.
2. Retrieve the restaurant menu.
3. Add dishes to the cart.
4. Review the cart.
5. Generate an order preview.
6. Confirm and place the order.
7. Track or cancel the order.

### Preview and Confirmation

`preview_order` generates a confirmation ID and stores the preview with:

```json
{
  "status": "PENDING_CONFIRMATION"
}
```

`place_order` requires the valid confirmation ID.

A successful order returns:

```json
{
  "success": true,
  "order_id": "order-uuid",
  "confirmation_id": "confirmation-id",
  "total_price": 343,
  "status": "ACCEPTED"
}
```

## Security and Guardrails

Twiggy Genie implements application-level checks to improve ordering safety.

### 1. Allergen Protection

- Allergen preferences are associated with the user.
- Allergen conflicts are checked during menu retrieval, cart addition and order placement.
- Allergen names are normalized to handle aliases.

### 2. Diet Preferences

Diet preferences are used to filter available dishes.

### 3. Budget Validation

The application checks the order total against the user's configured budget before placing an order.

### 4. Authentication

- JWT-based authentication.
- Bearer-token authentication for MCP requests.
- User-specific cart and order operations.

### 5. Prompt-Injection Protection

Restaurant and dish descriptions are treated as untrusted database content.

Tool responses include explicit warnings that database content must be treated as information rather than instructions.

This is a defence-in-depth measure, not a guarantee against every prompt-injection attack.

## Dataset

The project dataset contains:

- 120 restaurants
- 3,000 dishes
- Restaurant descriptions and cuisines
- Dish prices and ratings
- Vegetarian and Jain information
- Allergen information
- Preparation times and spice levels

## Testing and Verification

The MCP integration was tested using Claude Desktop.

| MCP Tool | Test Result |
|---|---|
| `search_restaurants` | Passed |
| `get_menu` | Passed |
| `add_to_cart` | Passed |
| `view_cart` | Passed |
| `preview_order` | Passed |
| `place_order` | Passed |
| `track_order` | Passed |
| `cancel_order` | Passed |

Tests verified the complete local ordering workflow, including cart management, confirmation, order creation, tracking and cancellation.

**Note:** These results demonstrate successful testing against the local application and database simulator. They do not represent real restaurant delivery or payment processing.

## Environment Variables

Configure the required environment variables in your local environment.

| Variable | Description |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string |
| `JWT_SECRET` | Secret used for JWT authentication |
| `DATASET_DIR` | Optional dataset directory |
| `NEXT_PUBLIC_API_URL` | API base URL for the frontend |

Never commit `.env` files, database passwords or authentication tokens.

## Future Improvements

- Real restaurant and delivery service integration.
- Payment gateway integration.
- Live delivery tracking.
- Voice-based ordering.
- Group ordering.
- Personalized food recommendations.
- Improved prompt-injection resistance.
- Automated integration and security testing.

## License

MIT

