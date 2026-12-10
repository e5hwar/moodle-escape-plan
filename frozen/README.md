# Frozen: Eshwar's Play Area, Lab, Play Area Light

A copy of `src/` taken on 2026-12-10 (working tree, including uncommitted
changes). These three looks are drawn ONLY from this copy; `src/boot.ts` loads
it when the Demo Controls' Design System is Play Area, Lab or Light. The live
app in `src/` now serves SkillCat alone.

**Do not edit anything in here.** Changes made in `src/` for SkillCat do not
reach this copy, and that is the point.

The only differences from the original `src/`:
- `designSystem.ts`: choosing SkillCat stores the choice and reloads into the live app.
- localStorage keys are prefixed `frozen:` (`data/sharedStore.ts`,
  `hooks/usePersisted.ts`, `data/awards.ts`, `App.tsx`) so data written by the
  live app, whose shapes will drift, can never break this copy.
- `light-ds.css` is the last generated file; the generator only reads `src/index.css`.
