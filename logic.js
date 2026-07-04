// logic.js
// Pure, framework-free functions used by BOTH the live app (app.js) and the
// automated test runner (tests.js). Keeping them here — instead of duplicating
// simplified copies inside tests.js — means the test suite proves something
// real about the app's actual behavior.

/**
 * Validates that a parsed AI response has the shape the UI depends on.
 * Returns { valid: boolean, errors: string[] }.
 */
export function validatePlanShape(plan) {
  const errors = [];

  if (!plan || typeof plan !== "object") {
    return { valid: false, errors: ["Response was not a JSON object."] };
  }

  if (typeof plan.day_summary !== "string" || plan.day_summary.trim() === "") {
    errors.push("Missing or empty day_summary.");
  }

  if (!Array.isArray(plan.timeline) || plan.timeline.length === 0) {
    errors.push("timeline must be a non-empty array.");
  } else {
    plan.timeline.forEach((step, i) => {
      if (typeof step.time !== "string" || typeof step.task !== "string") {
        errors.push(`timeline[${i}] must have string "time" and "task" fields.`);
      }
    });
  }

  if (!plan.meals || typeof plan.meals !== "object") {
    errors.push("Missing meals object.");
  } else {
    for (const slot of ["breakfast", "lunch", "dinner"]) {
      if (!plan.meals[slot] || typeof plan.meals[slot].name !== "string") {
        errors.push(`meals.${slot} must have a "name" string.`);
      }
    }
  }

  if (!Array.isArray(plan.grocery_list)) {
    errors.push("grocery_list must be an array.");
  } else {
    plan.grocery_list.forEach((item, i) => {
      if (typeof item.item !== "string" || typeof item.est_cost !== "number") {
        errors.push(`grocery_list[${i}] must have "item" (string) and "est_cost" (number).`);
      }
    });
  }

  if (!Array.isArray(plan.substitutions)) {
    errors.push("substitutions must be an array.");
  }

  if (!plan.budget || typeof plan.budget.estimated_total !== "number") {
    errors.push("budget.estimated_total must be a number.");
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Sums the estimated cost of a grocery list, ignoring items already in the
 * user's pantry (have_in_pantry: true) since those don't need to be bought.
 */
export function calculateGroceryTotal(groceryList) {
  if (!Array.isArray(groceryList)) return 0;
  return groceryList
    .filter((item) => !item.have_in_pantry)
    .reduce((sum, item) => sum + (Number(item.est_cost) || 0), 0);
}

/**
 * Decides whether a re-plan (a second AI call to bring the plan under budget)
 * should be triggered. Returns { needsReplan, overBy }.
 */
export function evaluateBudget(estimatedTotal, budgetLimit) {
  if (typeof budgetLimit !== "number" || budgetLimit <= 0) {
    // No budget set by the user — nothing to evaluate against.
    return { needsReplan: false, overBy: 0 };
  }
  const overBy = Math.round((estimatedTotal - budgetLimit) * 100) / 100;
  return { needsReplan: overBy > 0, overBy: Math.max(0, overBy) };
}

/**
 * Turns a raw over-budget amount into a plain-language sentence a
 * non-technical user can understand, given the substitutions the AI chose.
 */
export function describeReplan(overBy, substitutions) {
  if (!overBy || overBy <= 0) return "";
  if (!Array.isArray(substitutions) || substitutions.length === 0) {
    return `Your plan was about ₹${overBy.toFixed(2)} over budget, but no swap was found to close the gap — try raising your budget slightly or removing a dietary restriction.`;
  }
  const first = substitutions[0];
  return `Your plan was about ₹${overBy.toFixed(2)} over budget, so we swapped ${first.original} for ${first.alternative} to bring it down.`;
}

/**
 * Formats a raw day-description + preset choice into the prompt payload
 * sent to the serverless function. Keeping this here means both the app
 * and a test can confirm presets actually change what gets sent.
 */
export function buildPlanRequest({ dayDescription, preset, budget, dietary, pantryItems }) {
  const presetText = {
    busy: "This is a busy day with limited time for cooking.",
    relaxed: "This is a relaxed day with plenty of time for cooking.",
    gym: "This is a gym day — meals should support recovery and energy.",
  }[preset] || "";

  const combinedDescription = [presetText, dayDescription].filter(Boolean).join(" ");

  return {
    day_description: combinedDescription.trim(),
    budget: typeof budget === "number" && budget > 0 ? budget : null,
    dietary: Array.isArray(dietary) ? dietary : [],
    pantry_items: Array.isArray(pantryItems) ? pantryItems : [],
  };
}