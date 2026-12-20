# Motion catalog

## Responsibility model

- **CSS** handles focus, press, hover, a brief route arrival, and landing section reveals with transform/opacity transitions.
- **Shared overlays** use 140 ms backdrop and 180 ms panel entrances; the confirmation host contains keyboard focus and restores it after close.
- **Existing `PortalMotionField` canvas** handles ambient crystal-field motion on landing and selected public storytelling routes only.
- **Per-card wave/tilt engine** is no longer mounted globally because it conflicts with the open-panel direction and wastes work on administrative surfaces.
- **Loading motion** is an indeterminate progress line; it makes no false percentage claim and becomes static under reduced motion.
- **No GSAP, Motion, Lenis or Vanta dependency is added** in this phase.

## Context profiles

| Context | Motion profile |
|---|---|
| Landing/public story | Restrained crystal hero, section reveals and selected ambient art; no scroll interception |
| Login | Short focus and state transitions; no large animated background scene |
| Student workspace | Fast feedback for controls and state changes; AI workspace uses an open reading/composer layout, no full-screen canvas |
| Admin/security | No fabricated live animation; data changes only when actual state changes |
| Active exam | Immediate answer, keyboard, timer and submit response; no canvas, smooth-scroll or large transitions; question palette uses a short 120 ms affordance |
| Timer/legal/upload/verification | No background loop; use short state transitions only |

Core CSS durations and easing values have shared tokens, but many legacy transitions remain page-local and have not been comprehensively audited. Reduced-motion rules and the existing canvas fallback are present; route-by-route motion, interruption, resize, and interaction verification is still pending. Functional states should be conveyed in text/icons too, never only by animation.
