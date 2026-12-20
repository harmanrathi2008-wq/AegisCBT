# AEGIS component catalog

## New shared primitives

| Primitive | Location | Responsibility | State |
|---|---|---|---|
| Route design profile | `src/App.jsx` | Mark family/page identity for every route, including redirects and fallback | Implemented; source review pending |
| Obsidian token set | `src/styles/obsidian-holographic.css` | Palette, type, surfaces, timing, family light and responsive constants | Implemented; source review pending |
| Editorial width | `.aegis-editorial` | Consistent reading/section measure | Implemented |
| Technical kicker | `.aegis-kicker` | Small route-aware category label with line mark | Implemented |
| Display typography | `.aegis-display`, `.aegis-display-spectrum` | Large brand headline and spectrum accent | Implemented |
| Fine rule | `.aegis-rule` | Section separation without enclosing a card | Implemented |
| Shared interaction overlays | `.aegis-command-panel`, `.aegis-dialog-panel` | Crisp command and confirmation surfaces with focus and press feedback | Implemented; integration review pending |
| Error recovery | `src/components/HRTAErrorPage.jsx` | Route status, safe recovery action, support path, trace reference | Implemented; route checks pending |
| Loading state | `src/components/UniversalPreloader.jsx` | Indeterminate, accessible preparation state with reduced-motion fallback | Implemented; route checks pending |
| AI workspace skin | `.aegis-ai-chat-*` | Chat navigation, composer, message and quota-state surfaces | Implemented; responsive review pending |

## Existing component systems being refined

- `.aurora-border-card`, `.aurora-border-card-active`, `.aegis-card`, `.aegis-card-interactive`: changed in non-exam families from repeated rounded glass boxes to open surfaces with hairlines and a vertical accent rail.
- `.glass-card`: changed on admin routes to a restrained command-centre surface separated by rules.
- `.aegis-btn-*`, `.aegis-input`, native controls: existing controls remain in place; route layer improves focus, timing and disabled feedback.
- `PortalMotionField`: its canvas is retained only on selected public storytelling routes; it is not used for exam, timers, student workspace, admin workspace, utility or document routes.
- `AegisCardWaveEngine`: no longer mounted globally. The old pointer-driven per-card canvas and tilt interaction is removed from the frontend experience; the source file remains unused pending a later cleanup decision.

## Component sourcing

No marketplace component is marked as integrated. All new styling primitives in this milestone are original CSS and do not include copied upstream source.
