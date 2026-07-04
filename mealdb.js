// mealdb.js
// Thin wrapper around TheMealDB's free, keyless public API. Purely a visual
// nice-to-have — if it fails or finds nothing, callers must show a labeled
// placeholder, never a substituted stock image presented as the real dish.

const MEALDB_SEARCH_URL = "https://www.themealdb.com/api/json/v1/1/search.php?s=";
const CACHE_PREFIX = "gbytes_mealdb_";

/**
 * Looks up a meal by name. Returns { image, sourceName, instructions } on
 * success, or null if nothing was found / the request failed. Never throws.
 */
export async function lookupMeal(mealName) {
  if (!mealName || typeof mealName !== "string") return null;

  const cacheKey = CACHE_PREFIX + mealName.trim().toLowerCase();
  try {
    const cached = sessionStorage.getItem(cacheKey);
    if (cached) return JSON.parse(cached);
  } catch {
    // sessionStorage unavailable (e.g. private browsing) — fall through to a live fetch.
  }

  try {
    const res = await fetch(MEALDB_SEARCH_URL + encodeURIComponent(mealName));
    if (!res.ok) return null;

    const data = await res.json();
    const match = data?.meals?.[0];
    if (!match) return null;

    const result = {
      image: match.strMealThumb || null,
      sourceName: match.strMeal || mealName,
      instructions: match.strInstructions || null,
    };

    try {
      sessionStorage.setItem(cacheKey, JSON.stringify(result));
    } catch {
      // Non-fatal if storage is full or unavailable.
    }

    return result;
  } catch {
    // Network failure, CORS issue, etc. Caller shows a labeled placeholder.
    return null;
  }
}
