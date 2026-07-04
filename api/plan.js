// api/plan.js
// Vercel-style serverless function (Edge/Node runtime). Deploy this behind
// /api/plan. It is the ONLY place that ever sees GEMINI_API_KEY — the
// browser never receives it, and it is never committed to source control.
//
// Local dev: run `vercel dev` (or the Netlify equivalent) from the project
// root with a `.env` file containing GEMINI_API_KEY=your-key-here.
// The frontend never needs to know this file exists beyond its URL.

const GEMINI_MODEL = "gemini-2.5-flash";
const GEMINI_URL = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;

const RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    day_summary: { type: "string" },
    timeline: {
      type: "array",
      items: {
        type: "object",
        properties: {
          time: { type: "string" },
          task: { type: "string" },
        },
        required: ["time", "task"],
      },
    },
    meals: {
      type: "object",
      properties: {
        breakfast: { type: "object", properties: { name: { type: "string" }, prep_minutes: { type: "number" } }, required: ["name"] },
        lunch: { type: "object", properties: { name: { type: "string" }, prep_minutes: { type: "number" } }, required: ["name"] },
        dinner: { type: "object", properties: { name: { type: "string" }, prep_minutes: { type: "number" } }, required: ["name"] },
      },
      required: ["breakfast", "lunch", "dinner"],
    },
    grocery_list: {
      type: "array",
      items: {
        type: "object",
        properties: {
          item: { type: "string" },
          est_cost: { type: "number" },
          have_in_pantry: { type: "boolean" },
        },
        required: ["item", "est_cost"],
      },
    },
    substitutions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          original: { type: "string" },
          alternative: { type: "string" },
          reason: { type: "string" },
        },
      },
    },
    budget: {
      type: "object",
      properties: {
        estimated_total: { type: "number" },
      },
      required: ["estimated_total"],
    },
  },
  required: ["day_summary", "timeline", "meals", "grocery_list", "substitutions", "budget"],
};

function buildPrompt({ day_description, budget, dietary, pantry_items }) {
  const lines = [
    "You are a practical home cooking assistant. Based on the user's day, generate:",
    "1. A short day_summary restating their situation in one sentence.",
    "2. An hourly-style timeline of concrete cooking/prep tasks synced to their day (not just three meal names — actual sequenced actions, e.g. 'start rice cooker', 'chop vegetables while rice cooks').",
    "3. Breakfast, lunch, and dinner recommendations matching their available time and energy.",
    "4. A grocery_list with realistic estimated costs per item in Indian Rupees (INR), marking have_in_pantry:true for anything the user says they already have.",
    "5. Sensible ingredient substitutions if the user has dietary restrictions.",
    "6. A budget object with your estimated_total grocery cost.",
    "",
    `User's day: ${day_description || "No specific description given — assume a typical weekday."}`,
  ];
  if (budget) lines.push(`Budget limit: ₹${budget}. Try to design within this if realistic.`);
  if (dietary && dietary.length) lines.push(`Dietary restrictions: ${dietary.join(", ")}.`);
  if (pantry_items && pantry_items.length) lines.push(`Already has in pantry: ${pantry_items.join(", ")}.`);
  return lines.join("\n");
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed. Use POST." });
    return;
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    // Fails loudly and honestly rather than falling back to canned data.
    res.status(500).json({ error: "Server is not configured with a Gemini API key." });
    return;
  }

  let body;
  try {
    body = typeof req.body === "string" ? JSON.parse(req.body) : req.body;
  } catch {
    res.status(400).json({ error: "Invalid request body." });
    return;
  }

  const prompt = buildPrompt(body || {});

  try {
    const geminiRes = await fetch(`${GEMINI_URL}?key=${apiKey}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: {
          responseMimeType: "application/json",
          responseSchema: RESPONSE_SCHEMA,
          temperature: 0.8,
        },
      }),
    });

    if (!geminiRes.ok) {
      const errText = await geminiRes.text();
      res.status(geminiRes.status).json({ error: `Gemini API error: ${errText}` });
      return;
    }

    const data = await geminiRes.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;

    if (!text) {
      res.status(502).json({ error: "Gemini returned no usable content." });
      return;
    }

    let plan;
    try {
      plan = JSON.parse(text);
    } catch {
      res.status(502).json({ error: "Gemini's response was not valid JSON." });
      return;
    }

    res.status(200).json({ plan });
  } catch (err) {
    res.status(500).json({ error: `Failed to reach Gemini: ${err.message}` });
  }
}

/**
 * Second endpoint-style export used by /api/replan (same file, different
 * route, or split into api/replan.js — wire whichever your host prefers).
 * Makes a genuine second Gemini call asking specifically for budget-driven
 * substitutions, rather than computing them client-side.
 */
export async function replanHandler(req, res) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed. Use POST." });
    return;
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    res.status(500).json({ error: "Server is not configured with a Gemini API key." });
    return;
  }

  const { plan, budget, overBy } = (typeof req.body === "string" ? JSON.parse(req.body) : req.body) || {};

  const prompt = [
    "A user's grocery plan is over their budget.",
    `Current plan: ${JSON.stringify(plan)}`,
    `Budget limit: ₹${budget}. Currently about ₹${overBy} over.`,
    "Suggest 1-3 specific ingredient substitutions to close the gap, keeping the meals recognizable.",
    "Return JSON: { substitutions: [{ original, alternative, reason }], new_estimated_total: number }",
  ].join("\n");

  try {
    const geminiRes = await fetch(`${GEMINI_URL}?key=${apiKey}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: "application/json", temperature: 0.7 },
      }),
    });

    if (!geminiRes.ok) {
      const errText = await geminiRes.text();
      res.status(geminiRes.status).json({ error: `Gemini API error: ${errText}` });
      return;
    }

    const data = await geminiRes.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) {
      res.status(502).json({ error: "Gemini returned no usable content." });
      return;
    }

    res.status(200).json(JSON.parse(text));
  } catch (err) {
    res.status(500).json({ error: `Failed to reach Gemini: ${err.message}` });
  }
}