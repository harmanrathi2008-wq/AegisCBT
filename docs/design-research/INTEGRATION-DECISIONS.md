# Integration decisions

| Candidate | Decision | Target | Rationale |
|---|---|---|---|
| Existing AEGIS canvas ambience | Keep and restrict | Landing and selected public story pages | Already implemented, no new runtime dependency, has DPR/visibility/reduced-motion handling |
| Existing card wave | Disabled pending a scoped review | None currently | The app-wide mount was removed; no selected per-route mount was added. Reintroduce only after a page-specific need and interaction review |
| CSS design tokens and route profile | Integrate | All page families | Makes every route use one palette and family-level visual atmosphere |
| Open editorial surface styling | Integrate | Public, auth, student, admin, utility, document, verification, error families | Removes excessive boxed-card repetition while preserving a small number of emphasized surfaces |
| GSAP | Defer | Public-only timelines if needed later | Current requirements can be addressed without a second animation runtime |
| Motion for React | Defer | Component-level gestures if proven necessary | No existing need that justifies adding a dependency now |
| Vanta / ThreeUI WebGL | Reject for current app-wide use | None | Cost, licensing granularity, GPU/context lifecycle and distraction outweigh use across operational routes |
| Lenis | Reject | None | Native scroll is clearer for exam, timer, nested/editor panels, anchors and accessibility |
| 21st.dev components/templates | Reference only | No exact component yet | Marketplace and individual licenses need exact verification; demo assets are not assumed reusable |
| Remote photography/font assets | Not used | None | Avoid downloads, external dependencies and unresolved attribution |
