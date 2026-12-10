/* Entry point. Picks which app draws the page from the Demo Controls'
 * Design System choice (localStorage `demo.designSystem.v2`, see
 * designSystem.ts):
 *   - SkillCat → the live app in src/ (main.tsx);
 *   - Eshwar's Play Area, Lab, Play Area Light → the frozen snapshot in
 *     frozen/src, taken 2026-12-10 so later SkillCat work never reaches them.
 * Only one of the two is loaded, so their stylesheets never meet. */
const KEY = "demo.designSystem.v2";
let ds: string | null = null;
try {
  ds = localStorage.getItem(KEY);
} catch {
  /* storage blocked — SkillCat, the default */
}
if (ds === "play" || ds === "lab" || ds === "light") import("../frozen/src/main");
else import("./main");
