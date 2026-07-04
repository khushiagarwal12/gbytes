// app.js
// Owns DOM rendering and wiring. All "intelligence" lives in logic.js
// (pure functions, also used by tests.js) or comes back from the real
// Gemini call made by api/plan.js — nothing here fabricates plan data.

import {
  validatePlanShape,
  calculateGroceryTotal,
  evaluateBudget,
  describeReplan,
  buildPlanRequest,
} from "./logic.js";
import { lookupMeal } from "./mealdb.js";

const form = document.getElementById("plan-form");
const generateBtn = document.getElementById("generate-btn");
const statusRegion = document.getElementById("status-region");
const resultsSection = document.getElementById("results");

const presetChips = document.querySelectorAll(".preset-chip");
let selectedPreset = null;

presetChips.forEach((chip) => {
  chip.addEventListener("click", () => {
    const isActive = chip.getAttribute("aria-pressed") === "true";
    presetChips.forEach((c) => c.setAttribute("aria-pressed", "false"));
    if (!isActive) {
      chip.setAttribute("aria-pressed", "true");
      selectedPreset = chip.dataset.preset;
    } else {
      selectedPreset = null;
    }
  });
});

// ---------- Settings drawer ----------
const settingsToggle = document.getElementById("settings-toggle");
const settingsDrawer = document.getElementById("settings-drawer");
const closeSettings = document.getElementById("close-settings");

settingsToggle.addEventListener("click", () => {
  const isOpen = !settingsDrawer.hidden;
  settingsDrawer.hidden = isOpen;
  settingsToggle.setAttribute("aria-expanded", String(!isOpen));
});
closeSettings.addEventListener("click", () => {
  settingsDrawer.hidden = true;
  settingsToggle.setAttribute("aria-expanded", "false");
});

document.getElementById("run-tests-btn").addEventListener("click", async () => {
  const { runTests } = await import("./tests.js");
  const output = document.getElementById("test-results");
  output.textContent = "Running self-checks...";
  const results = await runTests();
  output.textContent = results.map((r) => `${r.pass ? "PASS" : "FAIL"} — ${r.name}${r.detail ? `: ${r.detail}` : ""}`).join("\n");
});

// ---------- Status / loading helpers (plain language, tied to real state) ----------
function setStatus(message, { spinner = false } = {}) {
  statusRegion.innerHTML = "";
  if (!message) return;
  const line = document.createElement("div");
  line.className = "status-line";
  if (spinner) {
    const spin = document.createElement("span");
    spin.className = "spinner";
    spin.setAttribute("aria-hidden", "true");
    line.appendChild(spin);
  }
  const text = document.createElement("span");
  text.textContent = message;
  line.appendChild(text);
  statusRegion.appendChild(line);
}

function setError(message, { onRetry } = {}) {
  statusRegion.innerHTML = "";
  const card = document.createElement("div");
  card.className = "error-card";
  const text = document.createElement("p");
  text.textContent = message;
  card.appendChild(text);
  if (onRetry) {
    const retryBtn = document.createElement("button");
    retryBtn.className = "secondary-button";
    retryBtn.textContent = "Try again";
    retryBtn.addEventListener("click", onRetry);
    card.appendChild(retryBtn);
  }
  statusRegion.appendChild(card);
}

// ---------- Form submit: the real end-to-end flow ----------
form.addEventListener("submit", async (e) => {
  e.preventDefault();
  await generatePlan();
});

async function generatePlan() {
  generateBtn.disabled = true;
  resultsSection.hidden = true;
  setStatus("Thinking about your day...", { spinner: true });

  const dayDescription = document.getElementById("day-description").value;
  const budget = parseFloat(document.getElementById("budget").value) || null;
  const dietary = document.getElementById("dietary").value
    .split(",").map((s) => s.trim()).filter(Boolean);
  const pantryItems = document.getElementById("pantry").value
    .split(",").map((s) => s.trim()).filter(Boolean);

  const requestBody = buildPlanRequest({
    dayDescription,
    preset: selectedPreset,
    budget,
    dietary,
    pantryItems,
  });

  try {
    const res = await fetch("/api/plan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(requestBody),
    });

    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      throw new Error(errBody.error || `Server responded with ${res.status}`);
    }

    const { plan } = await res.json();

    const { valid, errors } = validatePlanShape(plan);
    if (!valid) {
      // Real failure — show it honestly rather than papering over with
      // partial/mock content.
      console.error("Plan validation failed:", errors);
      setError("We got a response back, but it wasn't in a format we could use. Please try again.", {
        onRetry: generatePlan,
      });
      return;
    }

    setStatus("Putting your grocery list together...", { spinner: true });

    const groceryTotal = calculateGroceryTotal(plan.grocery_list);
    const { needsReplan, overBy } = evaluateBudget(groceryTotal, budget);

    let substitutions = plan.substitutions || [];

    if (needsReplan) {
      setStatus("Your plan is a bit over budget — finding some swaps...", { spinner: true });
      try {
        const replanRes = await fetch("/api/replan", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ plan, budget, overBy }),
        });
        if (replanRes.ok) {
          const replanData = await replanRes.json();
          if (Array.isArray(replanData.substitutions) && replanData.substitutions.length) {
            substitutions = replanData.substitutions;
          }
        }
        // If the replan call fails, we don't block the whole result —
        // we just show the original plan with a plain note that budget
        // help wasn't available this time (see renderBudget below).
      } catch {
        // Same reasoning — non-fatal, handled by renderBudget's messaging.
      }
    }

    setStatus("Adding photos for your meals...", { spinner: true });
    await renderResults(plan, { groceryTotal, budget, overBy, needsReplan, substitutions });

    setStatus("");
  } catch (err) {
    console.error(err);
    setError(
      "Couldn't reach the planner — check your connection and try again.",
      { onRetry: generatePlan }
    );
  } finally {
    generateBtn.disabled = false;
  }
}

// ---------- Rendering ----------
async function renderResults(plan, { groceryTotal, budget, overBy, needsReplan, substitutions }) {
  document.getElementById("day-summary-text").textContent = plan.day_summary;

  // Timeline (the signature "order rail")
  const rail = document.getElementById("timeline-rail");
  rail.innerHTML = "";
  plan.timeline.forEach((step) => {
    const li = document.createElement("li");
    const time = document.createElement("span");
    time.className = "timeline-time";
    time.textContent = step.time;
    const task = document.createElement("span");
    task.className = "timeline-task";
    task.textContent = step.task;
    li.appendChild(time);
    li.appendChild(task);
    rail.appendChild(li);
  });

  // Meals + MealDB images (nice-to-have, degrades honestly)
  const mealsGrid = document.getElementById("meals-grid");
  mealsGrid.innerHTML = "";
  const slots = [["breakfast", "Breakfast"], ["lunch", "Lunch"], ["dinner", "Dinner"]];
  for (const [key, label] of slots) {
    const meal = plan.meals[key];
    if (!meal) continue;
    const card = document.createElement("div");
    card.className = "meal-card";

    const mealInfo = await lookupMeal(meal.name);
    if (mealInfo && mealInfo.image) {
      const img = document.createElement("img");
      img.src = mealInfo.image;
      img.alt = `${meal.name} dish photo`;
      card.appendChild(img);
    } else {
      const placeholder = document.createElement("div");
      placeholder.className = "meal-image-placeholder";
      placeholder.textContent = "No photo found for this dish";
      card.appendChild(placeholder);
    }

    const body = document.createElement("div");
    body.className = "meal-body";
    const slotLabel = document.createElement("span");
    slotLabel.className = "meal-slot";
    slotLabel.textContent = label;
    const name = document.createElement("p");
    name.className = "meal-name";
    name.textContent = meal.name;
    body.appendChild(slotLabel);
    body.appendChild(name);
    if (meal.prep_minutes) {
      const prep = document.createElement("p");
      prep.textContent = `${meal.prep_minutes} min prep`;
      prep.style.color = "var(--text-muted)";
      prep.style.fontSize = "0.85rem";
      body.appendChild(prep);
    }
    card.appendChild(body);
    mealsGrid.appendChild(card);
  }

  // Grocery list
  const groceryList = document.getElementById("grocery-list");
  groceryList.innerHTML = "";
  plan.grocery_list.forEach((item) => {
    const li = document.createElement("li");
    if (item.have_in_pantry) li.classList.add("in-pantry");
    const name = document.createElement("span");
    name.textContent = item.item;
    const cost = document.createElement("span");
    cost.textContent = item.have_in_pantry ? "have it" : `₹${Number(item.est_cost).toFixed(2)}`;
    li.appendChild(name);
    li.appendChild(cost);
    groceryList.appendChild(li);
  });
  document.getElementById("grocery-total").textContent = `Estimated total: ₹${groceryTotal.toFixed(2)}`;

  // Budget panel — plain language, explains itself
  const budgetPanel = document.getElementById("budget-panel");
  const budgetMessage = document.getElementById("budget-message");
  if (budget) {
    budgetPanel.hidden = false;
    if (needsReplan) {
      budgetPanel.classList.add("over-budget");
      budgetMessage.textContent = substitutions.length
        ? describeReplan(overBy, substitutions)
        : `Your plan was about ₹${overBy.toFixed(2)} over your ₹${budget} budget. We couldn't find a swap this time — try raising your budget slightly.`;
    } else {
      budgetPanel.classList.remove("over-budget");
      budgetMessage.textContent = `Nice — this plan fits within your ₹${budget} budget.`;
    }
  } else {
    budgetPanel.hidden = true;
  }

  // Substitutions
  const subsSection = document.getElementById("substitutions-section");
  const subsList = document.getElementById("substitutions-list");
  subsList.innerHTML = "";
  if (substitutions.length) {
    subsSection.hidden = false;
    substitutions.forEach((sub) => {
      const li = document.createElement("li");
      li.innerHTML = "";
      const text = document.createElement("span");
      text.textContent = `${sub.original} `;
      const arrow = document.createElement("span");
      arrow.className = "sub-arrow";
      arrow.textContent = "→";
      const alt = document.createElement("span");
      alt.textContent = ` ${sub.alternative}`;
      li.appendChild(text);
      li.appendChild(arrow);
      li.appendChild(alt);
      if (sub.reason) {
        const reason = document.createElement("span");
        reason.style.color = "var(--text-muted)";
        reason.style.display = "block";
        reason.style.fontSize = "0.85rem";
        reason.textContent = sub.reason;
        li.appendChild(reason);
      }
      subsList.appendChild(li);
    });
  } else {
    subsSection.hidden = true;
  }

  resultsSection.hidden = false;
  resultsSection.scrollIntoView({ behavior: "smooth", block: "start" });
}