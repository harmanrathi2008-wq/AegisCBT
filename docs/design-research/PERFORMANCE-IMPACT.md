# Performance impact and validation plan

## Changes with expected impact

- Adds one route observer and CSS design profile; no dependency added.
- Reuses existing route-level lazy loading.
- Limits full-screen canvas ambience to seven public storytelling routes instead of rendering it across most non-exam routes.
- Does not add WebGL/Vanta, Lenis, GSAP or Motion bundle weight.
- Removes backdrop blur from broad repeated panels and uses static gradients/hairlines.
- Keeps the active exam canvas-free and gives its control transitions no transform movement.

## Automated measurements recorded

- `npm run lint`: passed, including the project's esbuild frontend bundle check.
- `npm run build`: passed; Vite transformed 3,848 modules and PWA generation completed. Build emitted its configured large-chunk warning; `vendor-mermaid` is ~3,055 kB minified and `vendor-livekit` ~617 kB.
- `npm test`: passed, 161 tests, 4 skipped, 0 failed.
- `git diff --check`: passed.
- These checks did not start the app, open a browser, or test rendered UI.

## Not measured yet

No browser, bundle analyzer, Core Web Vitals, GPU, memory, mobile-device, keyboard walkthrough, accessibility audit or screenshot review has been run for this milestone. No performance or visual-quality claims are made from code alone.

## Validation checklist

- Re-run the repository static checks, unit tests and production build after the `/executive-access` page pass.
- Inspect all 48 route entries on desktop, tablet and phone widths.
- Check keyboard focus, contrast, forced-colors and reduced-motion.
- Confirm exam answer selection, timer, autosave, recovery, navigation and submit behavior.
- Confirm no stale classes/data attributes after route changes and no canvas outside the selected paths.
- Inspect route bundle changes and browser console before stating visual or performance validation.
