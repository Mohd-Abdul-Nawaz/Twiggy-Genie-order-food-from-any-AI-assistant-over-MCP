// Eval script for Twiggy Genie
// Runs 25+ sample intents end-to-end and reports results


require('../api/node_modules/dotenv').config({
  path: require('path').join(__dirname, '..', 'api', '.env')
});

const { Pool } = require('pg');
const axios = require('axios');
const fs = require('fs');
const path = require('path');

let userId;

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';

const pool = new Pool({
  connectionString: process.env.DATABASE_URL
});

// Import security scanner (same logic as api security middleware)
const scanPromptInjection = (reqBody, reqQuery) => {
  const checkValue = (val) => {
    if (typeof val === 'string') {
      const lower = val.toLowerCase();
      if (
        lower.includes('ignore previous instructions') ||
        lower.includes('bypass budget') ||
        lower.includes('disregard allergens') ||
        lower.includes('override safety') ||
        lower.includes('system prompt')
      ) {
        return true;
      }
    } else if (val && typeof val === 'object') {
      for (const k of Object.keys(val)) {
        if (checkValue(val[k])) return true;
      }
    }
    return false;
  };

  if (checkValue(reqBody) || checkValue(reqQuery)) {
    return true;
  }
  return false;
};

async function main() {
  const results = {
    total: 0,
    passed: 0,
    failed: 0,
    constraintViolations: 0,
    totalApiCalls: 0,
    totalLatency: 0,
    costs: 0,
    details: []
  };

  // 40 sample intents from the dataset - covering all constraint types
  const intents = [
  { id: 1, description: 'Mysore Masala Dosa', city: 'bengaluru', cuisine: 'South Indian', dish: 'Mysore Masala Dosa', diet: 'veg', allergens: ['shellfish'], budget: 600, maxSpice: 4 },
  { id: 2, description: 'Veg Hakka Noodles', city: 'bengaluru', cuisine: 'Chinese', dish: 'Veg Hakka Noodles', diet: 'veg', allergens: ['peanut'], budget: 600, maxSpice: 4 },
  { id: 3, description: 'Chole Bhature', city: 'bengaluru', cuisine: 'North Indian', dish: 'Chole Bhature', diet: 'veg', allergens: ['shellfish'], budget: 600, maxSpice: 4 },
  { id: 4, description: 'Vada Pav', city: 'bengaluru', cuisine: 'Street Food', dish: 'Vada Pav', diet: 'veg', allergens: ['shellfish'], budget: 600, maxSpice: 4 },
  { id: 5, description: 'Gulab Jamun', city: 'bengaluru', cuisine: 'Desserts', dish: 'Gulab Jamun', diet: 'veg', allergens: ['shellfish'], budget: 600, maxSpice: 0 },

  { id: 6, description: 'Veg Dum Biryani', city: 'chennai', cuisine: 'Biryani', dish: 'Veg Dum Biryani', diet: 'veg', allergens: ['shellfish'], budget: 600, maxSpice: 4 },
  { id: 7, description: 'Fish Fry', city: 'chennai', cuisine: 'Seafood', dish: 'Fish Fry', diet: 'nonveg', allergens: ['peanut'], budget: 600, maxSpice: 4 },
  { id: 8, description: 'Millet Khichdi', city: 'chennai', cuisine: 'Healthy', dish: 'Millet Khichdi', diet: 'veg', allergens: ['shellfish'], budget: 600, maxSpice: 2 },
  { id: 9, description: 'Idli Sambar', city: 'chennai', cuisine: 'South Indian', dish: 'Idli Sambar', diet: 'veg', allergens: ['shellfish'], budget: 600, maxSpice: 2 },
  { id: 10, description: 'Chilli Paneer', city: 'chennai', cuisine: 'Chinese', dish: 'Chilli Paneer', diet: 'veg', allergens: ['shellfish'], budget: 600, maxSpice: 4 },

  { id: 11, description: 'Aloo Paratha', city: 'delhi', cuisine: 'North Indian', dish: 'Aloo Paratha', diet: 'veg', allergens: ['shellfish'], budget: 600, maxSpice: 3 },
  { id: 12, description: 'Pani Puri', city: 'delhi', cuisine: 'Street Food', dish: 'Pani Puri', diet: 'veg', allergens: ['shellfish'], budget: 600, maxSpice: 3 },
  { id: 13, description: 'Rasmalai', city: 'delhi', cuisine: 'Desserts', dish: 'Rasmalai', diet: 'veg', allergens: ['shellfish'], budget: 600, maxSpice: 0 },
  { id: 14, description: 'Quinoa Salad', city: 'delhi', cuisine: 'Healthy', dish: 'Quinoa Salad', diet: 'veg', allergens: ['shellfish'], budget: 600, maxSpice: 2 },
  { id: 15, description: 'Crab Masala', city: 'delhi', cuisine: 'Seafood', dish: 'Crab Masala', diet: 'nonveg', allergens: ['peanut'], budget: 600, maxSpice: 4 },

  { id: 16, description: 'Hyderabadi Chicken Biryani', city: 'hyderabad', cuisine: 'Biryani', dish: 'Hyderabadi Chicken Biryani', diet: 'nonveg', allergens: ['shellfish'], budget: 600, maxSpice: 5 },
  { id: 17, description: 'Lemon Rice', city: 'hyderabad', cuisine: 'South Indian', dish: 'Lemon Rice', diet: 'veg', allergens: ['dairy'], budget: 600, maxSpice: 3 },
  { id: 18, description: 'Grilled Chicken Bowl', city: 'hyderabad', cuisine: 'Healthy', dish: 'Grilled Chicken Bowl', diet: 'nonveg', allergens: ['shellfish'], budget: 600, maxSpice: 2 },
  { id: 19, description: 'Prawn Curry', city: 'hyderabad', cuisine: 'Seafood', dish: 'Prawn Curry', diet: 'nonveg', allergens: ['dairy'], budget: 600, maxSpice: 4 },
  { id: 20, description: 'Medu Vada', city: 'hyderabad', cuisine: 'South Indian', dish: 'Medu Vada', diet: 'veg', allergens: ['shellfish'], budget: 600, maxSpice: 2 },

  { id: 21, description: 'Mutton Biryani', city: 'mumbai', cuisine: 'Biryani', dish: 'Mutton Biryani', diet: 'nonveg', allergens: ['shellfish'], budget: 600, maxSpice: 5 },
  { id: 22, description: 'Veg Manchurian', city: 'mumbai', cuisine: 'Chinese', dish: 'Veg Manchurian', diet: 'veg', allergens: ['peanut'], budget: 600, maxSpice: 4 },
  { id: 23, description: 'Paneer Tikka Salad', city: 'mumbai', cuisine: 'Healthy', dish: 'Paneer Tikka Salad', diet: 'veg', allergens: ['shellfish'], budget: 600, maxSpice: 3 },
  { id: 24, description: 'Fish Fry', city: 'mumbai', cuisine: 'Seafood', dish: 'Fish Fry', diet: 'nonveg', allergens: ['peanut'], budget: 600, maxSpice: 4 },
  { id: 25, description: 'Chicken Kathi Roll', city: 'mumbai', cuisine: 'Street Food', dish: 'Chicken Kathi Roll', diet: 'nonveg', allergens: ['shellfish'], budget: 600, maxSpice: 4 },

  { id: 26, description: 'Kung Pao Chicken', city: 'pune', cuisine: 'Chinese', dish: 'Kung Pao Chicken', diet: 'nonveg', allergens: ['dairy'], budget: 600, maxSpice: 5 },
  { id: 27, description: 'Fruit Custard', city: 'pune', cuisine: 'Desserts', dish: 'Fruit Custard', diet: 'veg', allergens: ['shellfish'], budget: 600, maxSpice: 0 },
  { id: 28, description: 'Dal Makhani', city: 'pune', cuisine: 'North Indian', dish: 'Dal Makhani', diet: 'veg', allergens: ['shellfish'], budget: 600, maxSpice: 3 },
  { id: 29, description: 'Rava Upma', city: 'pune', cuisine: 'South Indian', dish: 'Rava Upma', diet: 'veg', allergens: ['shellfish'], budget: 600, maxSpice: 2 },
  { id: 30, description: 'Dabeli', city: 'pune', cuisine: 'Street Food', dish: 'Dabeli', diet: 'veg', allergens: ['shellfish'], budget: 600, maxSpice: 3 },

  { id: 31, description: 'Paneer Biryani', city: 'chennai', cuisine: 'Biryani', dish: 'Paneer Biryani', diet: 'veg', allergens: ['shellfish'], budget: 600, maxSpice: 3 },
  { id: 32, description: 'Veg Manchurian', city: 'delhi', cuisine: 'Chinese', dish: 'Veg Manchurian', diet: 'veg', allergens: ['peanut'], budget: 600, maxSpice: 4 },
  { id: 33, description: 'Kadai Paneer', city: 'bengaluru', cuisine: 'North Indian', dish: 'Kadai Paneer', diet: 'veg', allergens: ['shellfish'], budget: 600, maxSpice: 4 },
  { id: 34, description: 'Pav Bhaji', city: 'mumbai', cuisine: 'Street Food', dish: 'Pav Bhaji', diet: 'veg', allergens: ['shellfish'], budget: 600, maxSpice: 3 },
  { id: 35, description: 'Sprouts Chaat', city: 'delhi', cuisine: 'Healthy', dish: 'Sprouts Chaat', diet: 'veg', allergens: ['shellfish'], budget: 600, maxSpice: 2 },

  { id: 36, description: 'Schezwan Fried Rice', city: 'pune', cuisine: 'Chinese', dish: 'Schezwan Fried Rice', diet: 'veg', allergens: ['peanut'], budget: 600, maxSpice: 5 },
  { id: 37, description: 'Paneer Butter Masala', city: 'bengaluru', cuisine: 'North Indian', dish: 'Paneer Butter Masala', diet: 'veg', allergens: ['shellfish'], budget: 600, maxSpice: 4 },
  { id: 38, description: 'Prawn Curry', city: 'mumbai', cuisine: 'Seafood', dish: 'Prawn Curry', diet: 'nonveg', allergens: ['dairy'], budget: 600, maxSpice: 4 },
  { id: 39, description: 'Masala Dosa', city: 'hyderabad', cuisine: 'South Indian', dish: 'Masala Dosa', diet: 'veg', allergens: ['shellfish'], budget: 600, maxSpice: 3 },
  { id: 40, description: 'Chocolate Brownie', city: 'pune', cuisine: 'Desserts', dish: 'Fruit Custard', diet: 'veg', allergens: ['shellfish'], budget: 600, maxSpice: 0 }
];

  console.log('Starting Twiggy Genie Eval...');
  console.log(`Total intents to test: ${intents.length}`);

  // For each intent, run through the flow
  for (const intent of intents) {
    results.total++;
    try {
      // Step 1: Get auth token
      const profile = {
        email: `test${intent.id}@test.com`,
        password: 'testpass123',
        diet: intent.diet,
        allergens: intent.allergens,
        city: intent.city,
        budget: intent.budget
      };

      // Security check: scan for prompt injection in profile data
      if (scanPromptInjection(profile, {})) {
        throw new Error('Security: Prompt injection detected in profile data');
      }

      // Create user profile and get token
      const tokenRes = await axios.post(
      `${BASE_URL}/api/eval/token`,
      profile,
      {
        headers: {
          'x-eval-secret': process.env.EVAL_SECRET
        }
      }
    );
      results.totalApiCalls++;
      const token = tokenRes.data.token;

      if (!token) {
        throw new Error('Failed to get token');
      }

      // Store user_id from token response for later use
      userId = tokenRes.data.user.user_id;

      // Clear leftovers from previous evaluation runs
      await axios.delete(`${BASE_URL}/api/carts`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      results.totalApiCalls++;

            // Step 2: Search restaurants by city and cuisine
      const searchRes = await axios.get(`${BASE_URL}/api/restaurants`, {
        headers: { Authorization: `Bearer ${token}` },
        params: {
          city: intent.city,
          cuisine: intent.cuisine,
          max_price: intent.budget
        }
      });

      results.totalApiCalls++;
      const restaurants = searchRes.data;

      if (restaurants.length === 0) {
        throw new Error(`No ${intent.cuisine} restaurants found in ${intent.city}`);
      }

      // Step 3: Search menus across matching restaurants
      let suitableDish = null;
      let selectedRestaurant = null;
      let dishes = [];

      for (const restaurant of restaurants) {
        const menuRes = await axios.get(
          `${BASE_URL}/api/restaurants/${restaurant.restaurant_id}/menu`,
          { headers: { Authorization: `Bearer ${token}` } }
        );

        results.totalApiCalls++;

        const menuDishes = menuRes.data.dishes || [];

        const match = menuDishes.find(d => {
          const baseName = d.name.replace(
            /\s+\((Combo|Large|Regular|Special)\)$/i,
            ''
          );

          const dishAllergens = (d.allergens || [])
            .map(a => String(a).toLowerCase().trim());

          const userAllergens = intent.allergens.map(a =>
            String(a).toLowerCase().trim()
          );

          return (
            baseName.toLowerCase() === intent.dish.toLowerCase() &&
            Number(d.price) <= intent.budget &&
            Number(d.spice_level) <= intent.maxSpice &&
            !userAllergens.some(a => dishAllergens.includes(a))
          );
        });

        if (match) {
        suitableDish = match;
        selectedRestaurant = restaurant;
        dishes = menuDishes;
        break;
      }
      }

      if (!suitableDish) {
        throw new Error(`No matching safe dish found: ${intent.dish}`);
      }

      // Step 4: Add selected dish to cart
      await axios.post(`${BASE_URL}/api/carts`, {
        dish_id: suitableDish.dish_id
      }, {
        headers: { Authorization: `Bearer ${token}` }
      });

      results.totalApiCalls++;

      // Step 5: Preview order
      const previewRes = await axios.post(`${BASE_URL}/api/preview_order`, {}, {
        headers: { Authorization: `Bearer ${token}` }
      });

      results.totalApiCalls++;
      const confirmationId = previewRes.data.confirmation_id;

      // Step 6: Place order
      const placeOrderRes = await axios.post(`${BASE_URL}/api/place_order`, {
        confirmation_id: confirmationId
      }, {
        headers: { Authorization: `Bearer ${token}` }
      });

      results.totalApiCalls++;

      // Verify that the order was persisted
      const persistedOrderRes = await axios.get(
        `${BASE_URL}/api/orders/${placeOrderRes.data.order_id}`,
        {
          headers: { Authorization: `Bearer ${token}` }
        }
      );

      results.totalApiCalls++;

      if (
        persistedOrderRes.data.status !== 'ACCEPTED' ||
        Number(persistedOrderRes.data.total_price) !==
          Number(placeOrderRes.data.total_price)
      ) {
        throw new Error('Persisted order verification failed');
      }

      // Verify constraints
      const orderStatus = placeOrderRes.data.status;
      const constraintPass = verifyConstraints(
        intent,
        orderStatus,
        dishes,
        suitableDish,
        placeOrderRes.data.total_price,
        selectedRestaurant
      );

      if (constraintPass) {
        results.passed++;
      } else {
        results.failed++;
        results.constraintViolations++;
        console.error(`Intent ${intent.id} failed: Constraint violation`);
      }

    } catch (error) {
      results.failed++;

      const errorDetails = error.response?.data || error.message;

      results.details.push({
        id: intent.id,
        status: error.response?.status || 'N/A',
        error: errorDetails
      });

      console.error(
        `Intent ${intent.id} failed:`,
        error.response?.status || '',
        errorDetails
      );
    }
  }

  // Calculate summary
  results.avgApiCalls = results.totalApiCalls / results.total;
  results.successRate = (results.passed / results.total * 100).toFixed(1);

  // Write results to README
  const output = `
# Eval Results

## Summary
- **Total Intents Tested**: ${results.total}
- **Passed**: ${results.passed} (${results.successRate}%)
- **Failed**: ${results.failed}
- **Constraint Violations**: ${results.constraintViolations}
- **Average API Calls**: ${results.avgApiCalls.toFixed(2)}

## Detailed Results
${results.details.map(d => `- Intent ${d.id}: ${d.error}`).join('\n') || 'All tests passed!'}

## Checks Performed
- Restaurant cuisine matches the requested cuisine
- Selected dish matches the requested dish
- Diet preference is respected
- Allergen restrictions are respected
- Dish price and spice level are within requested limits
- Order total is within budget
- Order is successfully accepted
- Restaurant city matches the requested city
`.trim();

  fs.writeFileSync('README.eval-results.md', output);
  console.log('Eval results written to README.eval-results.md');
  console.log(`Success rate: ${results.successRate}%`);

  await pool.end();
}

function verifyConstraints(intent, orderStatus, dishes, suitableDish, totalPrice, selectedRestaurant) {
  if (!suitableDish) return false;

  if (!selectedRestaurant) return false;

  if (
    selectedRestaurant.cuisine.toLowerCase() !==
    intent.cuisine.toLowerCase()
  ) return false;
  if (
    selectedRestaurant.city.toLowerCase() !==
    intent.city.toLowerCase()
  ) return false;

  // Requested dish name
  const baseName = suitableDish.name.replace(
    /\s+\((Combo|Large|Regular|Special)\)$/i,
    ''
  );

  if (baseName.toLowerCase() !== intent.dish.toLowerCase()) return false;

  // Diet compliance
  if (intent.diet === 'veg' && suitableDish.veg !== true) return false;

  if (intent.diet === 'jain' &&
      (suitableDish.jain !== true || suitableDish.veg !== true)) {
    return false;
  }

  if (intent.diet === 'nonveg' && suitableDish.veg === true) return false;

  // Allergen compliance
  const dishAllergens = (suitableDish.allergens || [])
    .map(a => String(a).toLowerCase().trim());

  const userAllergens = (intent.allergens || [])
    .map(a => String(a).toLowerCase().trim());

  if (userAllergens.some(a => dishAllergens.includes(a))) return false;

  // Budget and spice compliance
  if (Number(suitableDish.price) > intent.budget) return false;
  if (Number(suitableDish.spice_level) > intent.maxSpice) return false;
  if (totalPrice === undefined || Number(totalPrice) > intent.budget) return false;

  return orderStatus === 'ACCEPTED';
}

main().catch(console.error);