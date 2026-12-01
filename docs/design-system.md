# Qrafter visual direction

## Concept

Qrafter should feel like a careful print and identity studio, not an analytics dashboard. The QR itself is the central object. A dark indigo navigation rail frames a quiet, light workspace; turquoise marks the editable, connected parts of the product.

## Tokens

| Role | Value |
| --- | --- |
| Navigation | `#17213A` |
| Canvas | `#F6F8FC` |
| Primary action | `#6658EF` |
| Interactive accent | `#70E5E7` |
| Main text | `#16213C` |
| Muted text | `#7B88A0` |

Typography uses Segoe UI Variable on Windows, falling back to Segoe UI and a system sans serif. Headlines are compact and bold, with a clear hierarchy; action labels use sentence case. The interface uses an 8 px spacing rhythm with smaller 4 px adjustments.

## Layout

```text
┌──────────────┬──────────────────────────────────────┐
│ Qrafter      │ Context / account                    │
│ navigation   ├──────────────────────────────────────┤
│              │ Page heading        Primary action   │
│              │                                      │
│              │ Content / forms     QR preview       │
│              │                                      │
│ Profile      │ Library cards / details              │
└──────────────┴──────────────────────────────────────┘
```

The creation flow stays left aligned so the eye can move naturally from type to content to save. The QR preview remains on the right at desktop widths and moves below the form on narrow windows. Status colors convey publishing state, while every status also has a text label.

## Interaction and accessibility

Motion is reserved for direct feedback: hover lift on cards, button press and loading indicators. Reduced motion is respected. Buttons and form fields have visible keyboard focus. Informational colors are paired with text, and empty states provide a next action.

## Self-review

The first concept used a large gradient on every surface. The final direction spends color on the welcome moment and primary action, leaving library and editor surfaces quiet so QR codes remain legible. The first onboarding composition overflowed at 720 px; the compact-height layout now keeps the form and privacy note visible.
