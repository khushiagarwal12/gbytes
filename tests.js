// tests.js
// Runs in the browser via the settings drawer ("Run self-checks"). Imports
// the exact functions app.js uses in production — no simplified stand-ins —
// so a pass here means something about real app behavior.

import {
  validatePlanShape,
  calculateGroceryTotal,
  evaluateBudget,
  describeReplan,
  buildPlanRequest,
} from "./logic.js";

function assert(condition, name, detail) {
  return { name, pass: !!condition, detail: condition ? undefined : detail };
}

export async function runTests() {
  const results = [];

  // ---- validatePlanShape: happy path ----
  const goodPlan = {
    day_summary: "Busy weekday",
    timeline: [{ time: "18:00", task: "Start rice" }],
    meals: {
      breakfast: { name: "Oats" },
      lunch: { name: "Salad" },
      dinner: { name: "Stir fry" },
    },
    grocery_list: [{ item: "rice", est_cost: 2.5 }],
    substitutions: [],
    budget: { estimated_total: 2.5 },
  };
  const goodResult = validatePlanShape(goodPlan);
  results.push(assert(goodResult.valid, "validatePlanShape accepts a well-formed plan", JSON.stringify(goodResult.errors)));

  // ---- validatePlanShape: edge cases ----
  results.push(assert(!validatePlanShape(null).valid, "validatePlanShape rejects null"));
  results.push(assert(!validatePlanShape({}).valid, "validatePlanShape rejects empty object"));
  results.push(assert(
    !validatePlanShape({ ...goodPlan, timeline: [] }).valid,
    "validatePlanShape rejects empty timeline"
  ));
  results.push(assert(
    !validatePlanShape({ ...goodPlan, grocery_list: [{ item: "rice" }] }).valid,
    "validatePlanShape rejects grocery items missing est_cost"
  ));
  results.push(assert(
    !validatePlanShape({ ...goodPlan, meals: { breakfast: { name: "Oats" } } }).valid,
    "validatePlanShape rejects meals missing lunch/dinner"
  ));

  // ---- calculateGroceryTotal ----
  results.push(assert(
    calculateGroceryTotal([{ item: "a", est_cost: 3 }, { item: "b", est_cost: 2 }]) === 5,
    "calculateGroceryTotal sums plain items"
  ));
  results.push(assert(
    calculateGroceryTotal([{ item: "a", est_cost: 3, have_in_pantry: true }, { item: "b", est_cost: 2 }]) === 2,
    "calculateGroceryTotal excludes pantry items"
  ));
  results.push(assert(calculateGroceryTotal([]) === 0, "calculateGroceryTotal handles empty list"));
  results.push(assert(calculateGroceryTotal(null) === 0, "calculateGroceryTotal handles null gracefully"));

  // ---- evaluateBudget ----
  results.push(assert(
    evaluateBudget(20, null).needsReplan === false,
    "evaluateBudget skips check when no budget is set"
  ));
  results.push(assert(
    evaluateBudget(20, 15).needsReplan === true && evaluateBudget(20, 15).overBy === 5,
    "evaluateBudget flags over-budget with correct overBy amount"
  ));
  results.push(assert(
    evaluateBudget(10, 15).needsReplan === false,
    "evaluateBudget does not flag under-budget plans"
  ));
  results.push(assert(
    evaluateBudget(15, 15).needsReplan === false,
    "evaluateBudget treats exact match as not over budget"
  ));

  // ---- describeReplan ----
  results.push(assert(
    describeReplan(0, []) === "",
    "describeReplan returns empty string when nothing is over budget"
  ));
  results.push(assert(
    describeReplan(3.5, [{ original: "paneer", alternative: "tofu" }]).includes("paneer") &&
    describeReplan(3.5, [{ original: "paneer", alternative: "tofu" }]).includes("tofu"),
    "describeReplan mentions the actual swap made"
  ));
  results.push(assert(
    describeReplan(3.5, []).toLowerCase().includes("no swap"),
    "describeReplan is honest when no substitution was found"
  ));

  // ---- buildPlanRequest ----
  const req = buildPlanRequest({
    dayDescription: "Meetings all day",
    preset: "busy",
    budget: 20,
    dietary: ["dairy-free"],
    pantryItems: ["rice"],
  });
  results.push(assert(
    req.day_description.includes("busy day") && req.day_description.includes("Meetings all day"),
    "buildPlanRequest merges preset text with free-form description"
  ));
  results.push(assert(
    req.budget === 20 && req.dietary.includes("dairy-free") && req.pantry_items.includes("rice"),
    "buildPlanRequest passes through budget, dietary, and pantry fields"
  ));
  const reqNoPreset = buildPlanRequest({ dayDescription: "Just a normal day" });
  results.push(assert(
    reqNoPreset.budget === null && reqNoPreset.dietary.length === 0,
    "buildPlanRequest defaults safely when optional fields are missing"
  ));

  return results;
}
