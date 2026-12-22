---
name: Розклад ВТФК
description: Робочий розклад коледжу з мальованим фасадом як підписом; рухається лише час.
colors:
  canvas: "oklch(98.6% 0.004 265)"
  canvas-dark: "oklch(18% 0.019 265)"
  surface: "oklch(100% 0 0)"
  surface-dark: "oklch(23% 0.022 265)"
  raised: "oklch(100% 0 0)"
  raised-dark: "oklch(26% 0.025 265)"
  sunken: "oklch(96.8% 0.004 265)"
  sunken-dark: "oklch(20.5% 0.02 265)"
  hover: "oklch(95% 0.009 265)"
  hover-dark: "oklch(31% 0.034 265)"
  active: "oklch(92% 0.015 265)"
  active-dark: "oklch(35% 0.042 265)"
  today-wash: "oklch(96.8% 0.016 265)"
  today-wash-dark: "oklch(26% 0.033 265)"
  sky: "oklch(94.3% 0.027 260)"
  sky-dark: "oklch(27.2% 0.056 263)"
  selected: "oklch(93.5% 0.032 265)"
  selected-dark: "oklch(34% 0.06 265)"
  separator: "oklch(91.5% 0.007 265)"
  separator-dark: "oklch(33% 0.022 265)"
  border: "oklch(87% 0.008 265)"
  border-dark: "oklch(40% 0.024 265)"
  control-border: "oklch(64% 0.015 265)"
  control-border-dark: "oklch(52% 0.016 265)"
  ink: "oklch(23% 0.04 266)"
  ink-dark: "oklch(96% 0.008 265)"
  ink-secondary: "oklch(41% 0.021 265)"
  ink-secondary-dark: "oklch(80% 0.014 265)"
  ink-muted: "oklch(48% 0.019 265)"
  ink-muted-dark: "oklch(71% 0.016 265)"
  accent: "oklch(49% 0.19 268)"
  accent-dark: "oklch(79% 0.12 265)"
  accent-hover: "oklch(41% 0.195 265)"
  accent-hover-dark: "oklch(84% 0.11 265)"
  on-accent: "oklch(99% 0.004 265)"
  on-accent-dark: "oklch(20% 0.03 265)"
  now: "oklch(55% 0.1 265)"
  now-dark: "oklch(79% 0.12 265)"
  brand: "oklch(44.8% 0.185 266)"
  on-brand: "oklch(100% 0 0)"
  office: "#142446"
  office-dark: "#101a30"
  focus: "oklch(53% 0.205 265)"
  focus-dark: "oklch(80% 0.12 265)"
  change-text: "oklch(51% 0.11 62)"
  change-text-dark: "oklch(83% 0.12 80)"
  change-wash: "oklch(96.2% 0.03 82)"
  change-wash-dark: "oklch(24% 0.02 75)"
  cancel-text: "oklch(52% 0.18 27)"
  cancel-text-dark: "oklch(76% 0.13 25)"
  add-text: "oklch(49% 0.12 150)"
  add-text-dark: "oklch(80% 0.13 152)"
  add-wash: "oklch(96.5% 0.032 150)"
  add-wash-dark: "oklch(24.5% 0.032 152)"
  room-text: "oklch(49% 0.09 222)"
  room-text-dark: "oklch(80% 0.09 222)"
  danger-fill: "oklch(55% 0.2 27)"
typography:
  numeral:
    fontFamily: "Geologica Variable, Manrope Variable, system-ui, sans-serif"
    fontSize: "5.5rem"
    fontWeight: 300
    lineHeight: "5rem"
    letterSpacing: "-0.04em"
    fontFeature: "tnum"
  display:
    fontFamily: "Geologica Variable, Manrope Variable, system-ui, sans-serif"
    fontSize: "2.75rem"
    fontWeight: 700
    lineHeight: "3rem"
    letterSpacing: "-0.025em"
  headline:
    fontFamily: "Geologica Variable, Manrope Variable, system-ui, sans-serif"
    fontSize: "1.875rem"
    fontWeight: 700
    lineHeight: "2.25rem"
    letterSpacing: "-0.032em"
  title:
    fontFamily: "Geologica Variable, Manrope Variable, system-ui, sans-serif"
    fontSize: "1.375rem"
    fontWeight: 700
    lineHeight: "1.75rem"
    letterSpacing: "-0.01em"
  heading:
    fontFamily: "Geologica Variable, Manrope Variable, system-ui, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 700
    lineHeight: "1.5rem"
  body:
    fontFamily: "Manrope Variable, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 450
    lineHeight: "1.5rem"
  cell:
    fontFamily: "Manrope Variable, system-ui, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 650
    lineHeight: "1.25rem"
  ui:
    fontFamily: "Manrope Variable, system-ui, sans-serif"
    fontSize: "0.90625rem"
    fontWeight: 550
    lineHeight: "1.25rem"
  caption:
    fontFamily: "Manrope Variable, system-ui, sans-serif"
    fontSize: "0.84375rem"
    fontWeight: 500
    lineHeight: "1.125rem"
  meta:
    fontFamily: "Manrope Variable, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 600
    lineHeight: "1rem"
  figures:
    fontFamily: "Geologica Variable, system-ui, sans-serif"
    fontSize: "inherit"
    fontWeight: 500
    lineHeight: "inherit"
    fontFeature: "tnum"
rounded:
  tag: "6px"
  control: "8px"
  cell: "10px"
  popover: "14px"
  panel: "14px"
  hero: "18px"
  dialog: "20px"
  full: "9999px"
spacing:
  hair: "2px"
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
  2xl: "32px"
  3xl: "48px"
  4xl: "72px"
components:
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.on-accent}"
    rounded: "{rounded.control}"
    padding: "0 16px"
    height: "40px"
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "0 16px"
    height: "40px"
  input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "0 14px"
    height: "40px"
  brand-tile:
    backgroundColor: "{colors.brand}"
    textColor: "{colors.on-brand}"
    rounded: "{rounded.control}"
    size: "32px"
  now-hero:
    backgroundColor: "{colors.sky}"
    textColor: "{colors.ink}"
    rounded: "{rounded.hero}"
  office-surface:
    backgroundColor: "{colors.office}"
    textColor: "#ffffff"
  lesson-cell:
    backgroundColor: "discipline tint, 4px inset"
    textColor: "{colors.ink}"
    typography: "{typography.cell}"
    rounded: "{rounded.cell}"
    padding: "12px 14px"
  lesson-cell-change:
    backgroundColor: "{colors.change-wash}"
    textColor: "{colors.ink}"
    rounded: "{rounded.cell}"
  lesson-cell-add:
    backgroundColor: "{colors.add-wash}"
    textColor: "{colors.ink}"
    rounded: "{rounded.cell}"
  auth-card:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.hero}"
    width: "29rem"
---

# Design System: Розклад ВТФК

**Direction: «Кампус».** A light, working timetable for one real college, signed with a painted
illustration of its own building. The page itself is quiet: cool paper, ink, hairlines and one saturated
indigo for "now". The character comes from two places only: the painted campus (day and night) behind the
"now" block, and the same façade drawn as thin white lines on a navy surface (the admin sidebar and the
public footer). Only time moves.

The owner's brief: stylish, beautiful, alive but calm; not overloaded with buttons, numbers and letters; the
user never wonders what to do; every page has an obvious way back; the theme follows the system.

It replaced «Повітря» (pale sky blue, an animated spire on the sign-in page), which itself replaced the
tram-stop direction. Token values live in `src/styles/theme.css` and `src/styles/lines.css`; §15 maps the code
to this document.

---

## 2. Principles

1. **Only time moves, and only "now" is indigo.**
   - The accent marks the current moment, the selected thing, links, the single primary action and focus.
2. **One loud thing per screen.**
   - Home and the teacher's day: the painted "now" block.
   - Group page: the group code and the grid.
   - Admin «Заміни»: the decision in the options column.
   - Everything else is ink on canvas, with hairlines.
3. **Every state is shape and word first, colour second.** A change is readable in greyscale: a word, a
   strike-through, a wash or an outline. Never a side stripe on a rounded block.
4. **Say it in a sentence, not in a number.** "Далі перерва 20 хв, 5 пара о 13:30" replaces eight timestamps.
5. **Secondary things wait.** Hover/focus cards, a single `⋯` menu and disclosures hold everything a person
   does not need in the first second.
6. **The theme follows the system.** `preference: 'system'` is the default in `src/stores/theme.ts`. The
   manual override lives in the footer (public) or the user menu (cabinets), never in the header.

---

## 3. Colour

### 3.1 Token architecture

- Raw values `--c-*` are declared once per theme in `theme.css`: `:root, [data-theme='light']` and
  `[data-theme='dark']`. **No `light-dark()`**: Lightning CSS polyfills it with variables resolved on
  `:root`, so light "islands" (the order sheet, QR, print) went dark with the page.
- Role variables (`--background-color-surface` and the rest) are re-declared on every `[data-theme]`
  element, and `@theme inline` points the utilities (`bg-surface`) at the same `--c-*`.
- A surface may override roles for its subtree. `.office-surface` (`office.css`) does this for the navy
  sidebar and footer, so ordinary utilities inside it (`bg-hover`, `text-secondary`, the focus ring) read
  correctly on navy without special classes.

### 3.2 Palette

Neutrals are cool, tinted toward hue 265 in both themes. The accent is a saturated indigo (268°), close to
the college's blue but deep enough for white text. `<meta name="theme-color">` is `#f9fafd` light and
`#0d111a` dark.

| Role (Tailwind utility) | Light | Dark | Use |
|---|---|---|---|
| `bg-canvas` | `98.6% 0.004 265` | `18% 0.019 265` | page, header, tab bar |
| `bg-surface` | `100% 0 0` | `23% 0.022 265` | panels, inputs, the week grid |
| `bg-raised` | `100% 0 0` | `26% 0.025 265` | popovers, menus, dialogs, toasts |
| `bg-sunken` | `96.8% 0.004 265` | `20.5% 0.02 265` | segmented-control track, code blocks |
| `bg-hover` / `bg-active` | `95% 0.009 265` / `92% 0.015 265` | `31% 0.034 265` / `35% 0.042 265` | row hover, pressed |
| `bg-today-wash` | `96.8% 0.016 265` | `26% 0.033 265` | today column |
| `bg-sky` | `94.3% 0.027 260` | `27.2% 0.056 263` | behind the painted campus and the Дзвінки strip; equals the painting's own sky |
| `bg-selected` | `93.5% 0.032 265` | `34% 0.06 265` | selected row, current-pair track |
| `border-separator` / `border-default` | `91.5% 0.007` / `87% 0.008` | `33% 0.022` / `40% 0.024` | hairlines / panel edges |
| `border-control` | `64% 0.015 265` | `52% 0.016 265` | input boundary (≥ 3:1) |
| `text-primary` | `23% 0.04 266` | `96% 0.008 265` | text |
| `text-secondary` | `41% 0.021 265` | `80% 0.014 265` | teacher · room, sentences |
| `text-muted` | `48% 0.019 265` | `71% 0.016 265` | times in the gutter, captions (≥ 4.5:1 even on `selected`) |
| `text-accent`, `bg-accent` | `49% 0.19 268` | `81% 0.115` / `79% 0.12 265` | links; the one primary button, now pill |
| `text-on-accent` | `99% 0.004 265` | `20% 0.03 265` | label on accent |
| `fill-now` / `stroke-now` | `55% 0.1 265` | `79% 0.12 265` | now-line, live dot |
| `bg-brand` / `text-on-brand` | `44.8% 0.185 266` / white | same | the brand tile only (§3.6) |
| `outline-focus` | `53% 0.205 265` | `80% 0.12 265` | 2 px focus ring |
| `bg-danger` | `55% 0.2 27` | same | destructive confirm only |

### 3.3 Semantic states (lesson changes)

| State | Word (always shown) | Text (light / dark) | Wash | Shape |
|---|---|---|---|---|
| **Заміна** | «Заміна» | `51% 0.11 62` / `83% 0.12 80` | `96.2% 0.03 82` / `24% 0.02 75` | wash plus the old lesson struck through |
| **Скасовано** | «Пари не буде» | `52% 0.18 27` / `76% 0.13 25` | none in the grid | title struck, cell "empties" |
| **Додано** | «Додаткова пара» | `49% 0.12 150` / `80% 0.13 152` | `96.5% 0.032 150` / `24.5% 0.032 152` | wash and the word |
| **Інша аудиторія** | «Інша аудиторія» | `49% 0.09 222` / `80% 0.09 222` | none | `ауд. ~~301~~ 208` |
| **Перенесено** | «Перенесено» | `text-primary` | none | dashed 1 px inset outline plus «з пн, 2 пари» |
| **Блок пар** | «Блок пар» | `text-secondary` | `bg-block-subtle` | solid 1 px inset outline in the neutral border colour; hatching is kept for a day without lessons |

Numerator and denominator have no colour: a half-filled 14 px disc (top half чисельник, bottom half
знаменник), once per screen next to the week label.

### 3.4 Discipline colour

- Five lines in `lines.css` (`LINE_HUES = [115, 186, 290, 320, 352]`), at least 30° from every state hue and
  from the accent. `assignLines` gives them to the five most frequent disciplines on screen; the rest are
  neutral. A colour stored in the catalog wins through the nearest-line lookup.
- Each line has a **dot** (`56% 0.12 h` light, `72% 0.09 h` dark), a **tint** and a **text** colour.
- **A regular lesson cell is filled with its discipline tint**, inset 4 px (grid) or 4 px top and bottom
  (day list), `rounded-cell`. Light uses the tint mixed 50 % with the surface at rest and the full tint on
  hover; dark uses the tint (`27% 0.009 h`) as is, kept near-neutral so warm hues do not turn brown on the blue slate. Disciplines without a line get the neutral tint.
- State cells (change, add), provisional cells and the current pair drop the tint: the state wins.
  Finished pairs today keep the tint at 60 % opacity.
- The dot still sits before the title, so colour is never the only cue. Never a side bar, never text colour.

### 3.5 Contrast

Checked OKLCH → sRGB → WCAG 2.x. Text needs 4.5:1, non-text 3:1.

- Muted text is the floor: light `48%` passes on canvas, surface, sunken, hover, washes and selected; dark
  `71%` passes on all dark layers including `selected` (34 %, 4.59:1).
- Accent fill with on-accent text passes in both themes (white on `49% 0.19 268`; dark ink on `79%`).
- The white glyph on the brand tile (`44.8% 0.185 266`) passes well above 4.5:1.
- On navy (`#142446`): white, `#dce6ff` and `#acbfdf` all pass 4.5:1; the focus ring `#a8ccff` passes 3:1.
- Separators and the default border are decorative (≈1.2–1.4:1). Day-track past/future segments are
  decorative too; the sentence under the track carries the meaning.
- Under `prefers-contrast: more`: `secondary → primary`, `muted → secondary`, `border-default → border-control`.

### 3.6 Brand tile

The college mark (ring plus spire, redrawn monoline from the logo) always sits on a **tile**: `bg-brand`
indigo, white glyph, `rounded-control`, padding ≈ 12 % of the size. 32 px in the headers, 44 px on the
sign-in card, the same in both themes (`BrandTile` in `Wordmark.tsx`; the boot screen in `index.html`
copies it). On navy surfaces the tile inverts: white tile, indigo glyph. The mark is never a loose outline
on the canvas.

---

## 4. Typography

Two OFL families, self-hosted through Fontsource (variable, `wght.css` only).

| Family | Package | CSS family | Use |
|---|---|---|---|
| **Manrope** | `@fontsource-variable/manrope` | `'Manrope Variable'` | UI and text: 450 body, 550 UI, 600–650 labels and cell titles |
| **Geologica** | `@fontsource-variable/geologica` | `'Geologica Variable'` | headings, figures, group codes: 300 countdown, 500 figures, 700 headings |

- Both ship Cyrillic with `unicode-range`; і ї є Ґ ґ № ʼ ₴ are covered.
- `.figures` (Geologica, `tabular-nums`, 500) goes on times, pair numbers, dates, counts and rooms in
  columns. Times inside a running sentence stay in Manrope.

| Role (`text-*`) | Size / line (px) | Family, weight | Where |
|---|---|---|---|
| `numeral` | 88 / 80 | Geologica 300, −0.04em, tnum | the countdown |
| `display` | 44 / 48 | Geologica 700, −0.025em | «2 пара», group code «4КІ1» |
| `headline` | 30 / 36 | Geologica 700, −0.032em | page titles |
| `title` | 22 / 28 | Geologica 700 | section and dialog titles |
| `heading` | 18 / 24 | Geologica 700 | panel headings («Потребують уваги», «Останні дії») |
| `body` | 16 / 24 | Manrope 450 | sentences, forms |
| `cell` | 15 / 20 | Manrope 650 | lesson title, list item title |
| `ui` | 14.5 / 20 | Manrope 550 | buttons, nav, table cells |
| `caption` | 13.5 / 18 | Manrope 500 | teacher · room, help text |
| `meta` | 12 / 16 | Manrope 600 | state words, tab-bar labels (the minimum) |

`text-heading` and larger get Geologica automatically (`@layer components` in `base.css`); do not add
`font-display` beside them. Headings are bold (700), not semibold.

**Rules:** no uppercase; no eyebrow above a heading except the date line in the hero; headings are content
(«4КІ1 сьогодні»), not category names; `text-wrap: balance` on headings and `pretty` on paragraphs; body
never under 13 px.

---

## 5. Space, radii, surfaces, illustration

- **Spacing:** 4-pt steps `4 8 12 16 20 24 32 48 72`. Between sections 48 px desktop, 32 px mobile; inside a
  block 8–16 px. Density belongs to the week grid and admin tables.
- **Gutters and widths:** gutters 16 / 20 / 32 / 48 px at < 400 / < 768 / < 1024 / ≥ 1024. Public content max
  1216 px; admin fluid up to 1600 px.
- **Radii:** `tag` 6 · `control` 8 (buttons, inputs, segmented, brand tile) · `cell` 10 · `popover` 14 ·
  `panel` 14 · `hero` 18 (painted blocks, the Дзвінки strip, the sign-in card) · `dialog` 20 · pills 999.
  Nested radius equals the outer radius minus the padding.
- **Surfaces are flat.** Panels separate by a 1 px hairline or by tone. The only shadows are
  `--shadow-popover` and `--shadow-dialog` (floating layers) and `--shadow-lift` for a dragged item. Cards,
  heroes and the sign-in card have no shadow.
- **Heights:** header 64 (≤ 1023: 56); bottom tab bar 60 plus the safe area; buttons and inputs **40**
  (compact 32 in tables), segmented control 40; on a coarse pointer every control is at least 44.

**Illustration.** Two assets, used only where named:

| Asset | Where | How |
|---|---|---|
| `campus-day.webp` / `campus-night.webp` (painted façade; night in dark theme) | home "now" block, the teacher's day block, the weekend block on the admin dashboard, the sign-in card banner (SPA and `/auth/login`) | on `bg-sky`, `rounded-hero`, `.campus` in `campus.css`. The text column sits on the plain sky; the picture fills the rest. On phones and in the teacher's two-column layout it becomes a fixed-height band under the text. |
| `facade.svg` (the same building as thin white lines) | bottom of the admin sidebar (`.office-skyline`), bottom-right of the public footer (`.office-footer`) | on the navy `.office-surface`, opacity 0.4, `aria-hidden`; hidden in forced colours and when there is no room |

No other imagery: no stock photos, no blobs, no gradients, no empty-state illustrations.

---

## 6. Motion

**Tokens (in `theme.css` and `motion.css`)**

| Token | Value | Use |
|---|---|---|
| `--duration-instant` | 100 ms | press feedback |
| `--duration-fast` | 160 ms | hover, colour, reveal of row actions |
| `--duration-base` | 200 ms | popover and menu in, digit roll, wash fade |
| `--duration-slow` | 280 ms | dialog and sheet in |
| `--duration-tick` | 1000 ms | now-line glide, current-pair fill (linear) |
| `--duration-live` | 1600 ms | live-dot halo (×2 only) |
| `--ease-out` | `cubic-bezier(0.22, 1, 0.36, 1)` | everything entering |
| `--ease-in` | `cubic-bezier(0.4, 0, 1, 1)` | exits (at 0.75× duration) |
| `--ease-in-out` | `cubic-bezier(0.4, 0, 0.2, 1)` | the theme swap view transition |

Animate only `transform` and `opacity`, plus `clip-path` for the strike line. Buttons press to
`scale(0.98)`. Popovers enter with fade, a 4 px rise and 0.98 → 1 scale. Nothing loops forever
except the spinner. Keep `--animate-live` at 2 iterations.

**Rules for every new motion (review checklist):**
- At most two things move at once on a screen. An entrance counts as one thing however many items it staggers.
- Only composite properties: `transform` and `opacity` (plus the existing `clip-path` strike and the brand
  glyph's stroke). No height, width, top or margin animation, so no layout shift and no per-frame layout.
- A signature moment plays once per mount or per state change, never on a timer. The admin gets none:
  it keeps the functional motions only (popovers, dialogs, reveal, arrival wash).
- `prefers-reduced-motion: reduce` turns it off; content is simply there.
- Hover effects only with a fine pointer (below).
- 60 fps on a mid-range laptop: no long task (> 50 ms) and CLS 0 during the motion.

Hover styles apply only with a fine pointer that can hover. `theme.css` redefines the built-in
`hover:` variant as `@media (hover: hover) and (pointer: fine)` and keeps `hover-fine:` as the same
thing for new code, so a tap on a phone never leaves a tint or an underline behind. Keyboard focus
gets an equivalent `focus-visible` state.

Pressing is its own moment, for touch and mouse alike. `interaction.css` redefines `active:` as
`:active:not(:disabled, [aria-disabled='true'])`, so it comes after `hover-fine:` in the cascade and wins
over hover, and disabled controls never look pressed. Rows, links and cards get one step stronger than
their hover while held (`bg-hover` → `bg-active`, selected → selected-hover), with no movement, no scale and
no extra animation; quiet text links use `press-text`. A finger that scrolls does not activate a row.

**Signature motions (the "alive" layer)**

1. **The now-line glides.**
   - Every minute (the existing `useNow`), the week-grid now-line and its pill move by `translateY`
     over 1 s linear.
   - In the day track, the current-segment fill grows with `scaleX` from the left.
2. **The countdown rolls.** When the minute changes, the old digits leave upward (opacity 1 → 0,
   −4 px) and the new ones enter from +4 px, over 200 ms `--ease-out`. Only the digits that changed move.
3. **A pair begins.** When the current pair changes:
   - the live dot plays its halo twice (`live-pulse`, 1.6 s);
   - the finished pair's dot fades to 40 % and its title fades to `secondary` over 280 ms ("settling").
4. **A change arrives live (SSE), once.**
   - The strike line draws across the old value: `clip-path: inset(0 100% 0 0) → inset(0)`, 200 ms.
   - Then the wash fades in over 200 ms and the state word slides 4 px.
   - No repeated pulses.
5. **The brand glyph draws itself once** on the sign-in card: stroke-dashoffset, 1.4 s `--ease-out`.
   On the sign-in service page (`/auth/login`, ≥ 1024 px) the large spire mark beside the card draws
   itself at the same time and then a light runs along its lines in a 6.4 s loop: the only decorative
   loop in the product, kept from «Повітря» at the owner's request (§10.5). It ends after 50 turns.
6. **A new row arrives, once (arrival wash).** A substitution request that appears in the teacher's
   list (`SubstitutionCard`, `fresh`) gets `anim-arrive`: a selected-tint wash behind the row starts at
   full strength after 200 ms and fades out over 1.6 s `--ease-out`. The strike line and the state word
   play as in item 4. The schedule's `useArrivedChanges` drops its mark after 1 s, so a remount of the
   same cell does not replay it.
7. **Disclosures reveal.** Content opened by a disclosure (`anim-reveal` on an un-`hidden` panel, or a
   `<details open>` body) drops 4 px and fades in over 200 ms `--ease-out`. The height changes at once:
   no height animation, no per-frame layout.
8. **First appearance (entrance).** When a schedule or the changes list first shows on a page
   (`useEntrance`, `components/public/entrance.ts`), its parts fade in and rise 6 px over 280 ms
   `--ease-out`, 40 ms apart, capped at 6 steps (≤ 520 ms in all):
   - the week grid by columns, left to right (pair column first, then Пн … Сб; a practice cell that spans
     rows keeps its own column);
   - the day list and the phone week by rows, top down; the changes list by groups.
   - It plays once per mount. Switching to another group remounts the page, so the new group enters the
     same way; paging weeks, День ↔ Тиждень and live updates keep their own motion (slide 8 px or fade,
     `useNavTransition`) and do not replay it.
   - Web Animations with `fill: backwards`: nothing stays on the cells afterwards.
9. **"Where am I" after a jump (target wash, `targetWash.ts`).** After an explicit jump from a conflict to a
   lesson in the timetable grid, «Показати в сітці», a restore by Ctrl+Z, or the return to the conflict row,
   only the target gets `data-wash`: once page, list or drawer scrolling has settled, a soft selected-tint fill
   under the text fades out over 560 ms (opacity only). Focus ring, selection, error colour and text stay
   visible. It does not run on data refresh, render or hover, nor when the target is already selected; focus
   moves at once, so the keyboard never waits for it.
10. **New options for another pair (`useOptionsFade`).** In «Заміни», when ready options of a different pair
   appear, the block under the header fades in over 140 ms (opacity only). The header switches at once, the
   block is not remounted, there is no added delay, and while the new pair loads only the skeleton shows.
11. **The sign-in form enters** while the mark draws (`auth-page.css`, `auth-enter`): the title, lead,
   buttons and footer rise 8 px and fade in, 50 ms apart from 120 ms, 280 ms each. The brand tile is not
   part of it (its glyph draws itself). When the page returns with an error message there is no entrance.

**Considered and left out (do not add without a new decision):**
- A progress fill on the current pair in the week grid: the gliding now-line already shows the same thing;
  two indicators of one fact is noise. The day track keeps its fill.
- The View Transitions API for day/week and group switches: it snapshots the whole page (sticky header
  included) and blocks input for the duration; `useNavTransition` and the entrance do the same with
  composite animations on the content only. View Transitions stay for the theme swap.
- A celebratory "day is over" state: people open the page in the evening for tomorrow's first pair
  (`afterDay`), and a motion every evening visit would turn into noise.

**Hover delays (`Tooltip.helpers.ts`)**

- Tooltips open after 300 ms (`HOVER_DELAY_MS`); moving straight to the next tooltip within 300 ms
  skips the delay (`skipDelayDuration`).
- `HoverDetails` (the lesson card and other detail cards) opens after 550 ms (`HOVER_CARD_DELAY_MS`)
  and closes 100 ms after the pointer leaves (`HOVER_CARD_CLOSE_DELAY_MS`), so the pointer can cross to
  the card. Right after another card was open it opens at once.
- A click, a tap or Enter **pins** the card: it stays when the pointer leaves, until Escape, a click outside, a second
  click or another card. While it is pinned, a neighbouring lesson opens its own card only after the full 550 ms, so the
  pointer may cross the grid. Buttons that open a form (`pinOnClick={false}`) close the card instead.
- While a card is open, the pointer that leaves its trigger towards the card stays in a safe triangle
  (exit point → the card's near side, `hover-intent.ts`): a lesson crossed on the way takes the card only
  if the pointer rests on it for 150 ms (`HOVER_SWITCH_REST_MS`) or leaves the triangle; the card stays open
  while the pointer is on it.
- The delays apply to the mouse only. Enter or a tap toggles the card at once.
- Admin `HoverCard`s (lesson list, order sheet, board chip) set their own: 350–400 ms open,
  100–120 ms close.

**`prefers-reduced-motion: reduce`:**
- All transitions and animations are off.
- Values update in place: the line jumps, the digits swap.
- The mark is shown fully drawn.
- No arrival wash and no reveal: rows and disclosure content appear in place.
- No target wash and no options fade: selection, text and focus carry the change.

---

## 7. Restraint budget (the "not overloaded" rules, enforceable in review)

| Area | Visible at rest, at most | Moves to a menu, hover or disclosure |
|---|---|---|
| Public header | wordmark, 4 text links (Розклад, Заміни, Аудиторії, Дзвінки), search, «Увійти» | theme override (footer), Telegram (footer), «Про систему» (footer) |
| Page header | title, 1 line of context, ≤ 2 controls (День/Тиждень, week stepper), `⋯` | share, ICS, QR, print, subgroup filter → `⋯` |
| Any section or panel | **1 primary** button, ≤ 2 secondary or ghost | everything else → `⋯` |
| List or table row (pointer) | 0 buttons at rest | row actions appear on hover or focus (`RowActions`) |
| List or table row (touch) | 1 trailing `⋯` | — |
| Lesson cell | ≤ 3 text lines plus 1 state line | full name, original lesson, reason, order №, jump links → hover card or sheet |
| Admin option (not top) | title plus 1 reason sentence (plus 1 warning line if any) | «Призначити» appears on hover, focus or selection |

**Numbers.**
- A number appears only when it decides something: a time, a room, a "3 з 7" still to resolve.
- No KPI tile rows.
- Zero counts are never shown: write it in words ("Сьогодні замін немає") or hide the block.
- At most one count per section heading, and always with its noun («2 заміни цього тижня»).
- Scores (`OptionDto.score`) are never shown.

**Letters.**
- Parity and week number appear **once** per screen.
- No help paragraph under every field (§11.4).
- No "A · B · C · D" meta strings longer than 2 separators.
- No feature descriptions under page titles.
- Order and amendment numbers appear only in hover cards and in the order sheet.

**Badges.**
- Lesson states are never chips.
- `Badge` is kept only for admin entity statuses that have no sentence form (import job state). Even
  there, prefer `StatusText` (dot plus word).

**Density per breakpoint.**
- 360–767: one column, one idea per block, no side-by-side metadata.
- 768–1023: two columns on home only.
- ≥ 1024: the full grid and the 3-column admin.
- ≥ 1920: extra width becomes margin, never more columns or more data (§13).

---

## 8. Signature components

### 8.1 Now-hero with a day track that cannot overlap labels (home)

**Layout at ≥ 768:** a `.campus` block (§5): `bg-sky`, `rounded-hero`, the painted campus on the right,
the text on the plain sky on the left, no shadow. The day track sits in a surface strip under it, inside
the same rounded frame. On phones the picture is a band between the headline and the progress bar.
The teacher's day (`MyNow`) and the Дзвінки strip share the headline anatomy: «2 пара», a hairline divider,
then «25 хв до дзвінка». The Дзвінки strip is plain sky (no picture) with `KyivDial`, whose arcs mark the
current pair (accent) and the next break (muted) on the 12-hour face.

1. **Date line** (`body`, secondary): «Середа, 11 листопада · ◐ чисельник».
2. **Headline row**, sharing one baseline:
   - «4 пара» in `display`, primary;
   - «38» in `numeral`, accent;
   - «хв до дзвінка» in `body`, secondary.

   On the right, `body` secondary, two lines: «Далі перерва 20 хв, / **5 пара о 13:30**».
3. **Optional one line** if a remembered group (`favorites.lastViewed`) has a lesson now:
   «У 4КІ1 зараз Прогр., ауд. 301, Стець» (caption, secondary, with the group code as a link).
4. **Day track:** three stacked rows on one CSS grid with **identical column definitions**:
   - **Now layer (pill row + bar row, full track width):** the now pill «зараз 12:32» (`meta` 600,
     accent fill and on-accent text, `rounded-full`, 92 px) and a 2 px accent stem down through the bar.
     - x is the exact minute along the track: columns are equal `1fr` and gaps fixed, so
       `x = (100% − all gaps) × (i + elapsed) / n + gaps before` (`nowPosition`). In a break x lies
       inside the gap at the elapsed fraction of the break.
     - The stem sits at x. The pill sits at `clamp(0, x − w/2, 100% − w)` of the *whole track*, so it is
       never clipped (an 8 px gap column cannot hold it) and never leaves the track.
     - Only transforms move (1 s linear, off with reduced motion). No pill before the first pair.
   - **Bar row (8 px):** one rounded-full segment per pair.
     - Past: `fill-track-past`.
     - Current: a `bg-selected` track with an accent fill growing to the elapsed fraction.
     - Future: `fill-track-future`.
     - All pairs are equal width. The gaps are 8 px, and a long break (≥ 20 min) gets a 20 px gap.
       That keeps rhythm without a time axis.
   - **Label rows:** every bar has its pair number under it (muted `figures`), so no hover is needed to
     know which bar is which. Start-aligned in the bar's *own* column:
     - the focus pair — the current one, or in a break and before the day the one about to start —
       reads «4 пара» and «12:10–13:10» under it, accent 600;
     - during a pair, the next one reads «5 пара» and «13:30», secondary.
     - A label never spans into a neighbouring column (`min-width: 0; overflow: clip`).
     - No end-aligned labels.
     - When a column is too narrow for the time, the times go into one row under the track:
       «4 пара · 12:10–13:10» left, «далі 5 пара о 13:30» right.

   This makes a collision impossible: one label per column, and columns are at least
   (1216 − 80) / 8 ≈ 140 px at 1440 and at least 80 px at 768.
5. **Accessibility:** the bar is `role="img"` with an `aria-label` from the sentence. The existing
   `liveText` keeps `aria-live="polite"` and changes only on a state change, not every minute.

**States**, each rendering only the headline and the sentence; the track adapts:

| State | Headline | Sentence |
|---|---|---|
| before the day | «Перша пара о 08:30» + «за 25 хв» | — |
| break | «Перерва» + «9» «хв до 5 пари»; the gap between segments lights in accent | «Далі 5 пара, 13:30–14:30» |
| after the day | «На сьогодні все» (display) | «Завтра перша о 09:40» + (group known) «ЕУ, ауд. 22»; the track is all past |
| no classes | «Сьогодні пар немає» | next school day and its first time |
| weekend or holiday | the period's name from the calendar («Канікули до 2 січня») | — |

**Below 768:**
- The hero comes **first**, before search.
- The headline wraps: «4 пара» then «38 хв».
- The track becomes **one progress bar for the current pair** with exactly two labels, start
  (left) and end (right), in their own row. In a break the bar is the break: «12:00» left and
  «4 пара о 12:10» right.
- The sentence goes underneath.

Component: rewrite `NowIndicator` variants `compact` and `inline` and the new `hero`. `strip` stays
for the Дзвінки page, but it must use the same per-column label row.

### 8.2 Week grid (group, teacher, room)

**Page header:**
- Left: «4КІ1» (`display`) with «Комп'ютерна інженерія · 4 курс» (secondary) beside it.
- Right: `SegmentedControl` День/Тиждень, the week stepper («‹ 9–13 листопада ›», with
  «◐ чисельник» in muted under the range), and `⋯`.
- One optional line under the title: «2 заміни цього тижня» in change text with a change-mark
  dot. Clicking it moves focus to the first changed cell. Never list the changes again above the grid.

**Grid:**
- A `bg-surface` panel (`rounded-panel`, 1 px `border-default`) with horizontal hairlines only.
- **Time gutter, 88 px:** the pair number (`title`, `figures`), the start time (caption, secondary,
  `figures`) and the end time (caption, muted). The times never move and never share a row.
- **Day columns:** equal width.
  - Header: «Середа» (`ui` 650) plus the day number. For today the number sits in an accent pill
    (on-accent) and the whole column gets `bg-today-wash`.
- **Rows:** `min-height: 104px` and they **grow to fit**. Nothing is clipped; this fixes the Thursday
  subgroup overflow in.
- **Now-line:** 2 px `stroke-now` across the today column at the exact minute, with a 6 px dot at the
  left end. The **pill «зараз 10:15» sits in the time gutter of the current pair, under its times**, static,
  so it never covers a lesson or a time; a short tick at the gutter edge marks the exact minute in line
  with the dot.
- **Empty slot** in today's column after the group's last pair: «вільно до кінця дня» (caption,
  muted, centred), shown in the first empty row only.
- **Footnote under the grid**, only when next week's bells or parity differ: «Наступного тижня
  знаменник: у середу й четвер пари починаються пізніше.» plus a link «Подивитися 16–20 листопада».

**Lesson cell** (`LessonCell`; padding 12/14; no border, no side bar; a regular lesson is filled with its
discipline tint, §3.4):
1. *(optional)* the state word, `meta`, in the state's text colour.
2. A discipline dot (8 px) and the title, `cell`, clamped to 2 lines (`line-clamp-2`; the full name
   is in the hover card).
3. The teacher on the left and «ауд. 14» on the right (caption; secondary; room in `figures`). If
   both don't fit, the room wraps under the teacher; it never truncates.
4. *(substitution or room only)* the old value struck through, caption, muted, with
   `text-decoration-color: var(--change-mark)`: «~~КМ, Колесник А.~~».

**Subgroups:**
- Stacked halves separated by a hairline.
- Each half has a `meta` label «1 п/г» or «2 п/г» and its own teacher and room line.
- The cell grows to fit.

**Numerator/denominator split cell:**
- Two halves separated by a 1 px dashed `border-default` line, labelled «чис.» and «знам.» (meta, muted).
- An empty half says «вільно».
- When the week resolves parity (a dated week), show only the active half and mention the other in the hover card.

**State washes:**
- Inset 4 px inside the cell, `rounded-cell`.
- Only Заміна (`change-wash`) and Додано (`add-wash`) have washes.
- Скасовано has no wash: the title is struck in `cancel-mark` and «Пари не буде» is in cancel text.
- Інша аудиторія changes only the room line.
- Перенесено gets a dashed inset outline.

**Settling** (today only): finished pairs drop the title to `secondary`, the dot to 40 % and the tint to
60 %. Earlier days of the week stay normal.

**Hover/focus card** (`HoverCard` on pointer, `Drawer` bottom sheet on touch):
- The full title (`heading`).
- A `dl` with «Веде», «Де», «Коли», «Група» (caption labels in muted, values in primary).
- The teacher, room and group values are links to their schedules (same view and date), primary ink with
  a thin `decoration-accent` underline, accent on hover; the page's own entity stays plain text. No
  separate link row.
- «Коли» from a grid or day list is only «3-тя пара · 11:00–12:00»; elsewhere (change lists, search) it
  keeps the date. A lesson that runs only on one parity gets a small tag «лише по знаменниках»; the
  week's parity is not repeated (it is in the page header).
- For a change: «Було: ~~КМ · Колесник А.~~», «Причина: …» and «Розпорядження №39».

**Day view and phones (< 1024):**
- `WeekDayTabs` shows Пн–Пт as plain day numbers; today gets the accent pill.
- Below it, the `DayList`: time column (`figures`, 56 px) → hairline → lesson block, with the same
  anatomy and state rules as the cell.
- A finished pair is settled.
- The now-line becomes a 2 px rule between rows, with the pill at the left.

### 8.3 Change states in lists (home "4КІ1 сьогодні", teacher's day, public «Заміни»)

One row per lesson:
- the time (`figures`);
- the state word in its colour, above the title;
- the title;
- the struck old value;
- teacher · room.

There is no chip, no left bar and no icon apart from the moved arrow. The public «Заміни» page
groups changes by group and states each one in one sentence (for example «1 пара: СТП замість КМ,
Кренцін, ауд. 14»). The amendment number goes into the row's hover card.

---

## 9. Shell and navigation

**Public header (≥ 1024):**
- `bg-canvas` with a bottom hairline. Left: the brand tile (32 px, §3.6) and «Розклад ВТФК» (`ui` 700).
- Text links «Розклад · Заміни · Аудиторії · Дзвінки». The active link uses accent ink with a 2 px accent
  underline; the others are secondary.
- Right:
  - on home: no search in the header, because the page has the big field;
  - elsewhere: a search trigger styled as a quiet field («Група, викладач, аудиторія» with `Ctrl K` in a
    `tag`). The right group is a container (`@container/tools`): the field shows from 22 rem of the group,
    else a 44 px search icon button with the tooltip «Пошук розкладу · Ctrl K». Inside the field the hint is
    «Пошук» below 13 rem, and `Ctrl K` shows only where it fits beside the hint;
  - the stand-time badge is «пт 10:00 · тест» unless the group has 42 rem for the full text;
  - then «Увійти», or the avatar menu when signed in (a 44 px circle, `shrink-0`). Its menu: cabinet or
    panel, «Тема ›» (a submenu of three radio items), «Змінити пароль» (staff), «Вийти».

**Below 1024:** the tile, the title, the stand-time badge, a 44 px search icon button and the avatar.
`BottomTabBar` has 4 tabs (Розклад · Заміни · Аудиторії · Дзвінки): solid `bg-canvas`, a top hairline, no
blur, a 22 px icon plus a `meta` label; the active tab is accent on `bg-selected`.

**Footer (`PublicFooter`):** the navy `.office-surface` with the façade line drawing bottom-right
(`.office-footer`). Quiet links: «Про систему · Конфіденційність · Сайт коледжу ↗ · Кабінет викладача»
(«Telegram-бот» only while the bot runs, `features.telegram`; the coursework has none). Then «Тема: …»
as a small menu (`ThemeMenu`). The footer clears the tab bar on phones.

**Admin shell:**
- Sidebar 232 px, the navy `.office-surface`, with the façade line drawing at the bottom when there is room
  (`.office-skyline`). The brand tile here is the inverted white tile.
- Items: «Сьогодні», «Заміни», «Розпорядження», «Розклад», then two collapsible groups «Планування»
  (Навантаження, Облік годин, Генерація, Імпорт, Календар, Види періодів, Довідники) and «Система»
  (Налаштування, Telegram only with the bot, Сповіщення, Доступи), in `nav.order` of `src/app/routes.ts`.
- Group headers are quiet: `caption` 600 muted with a chevron, no icon. Open children are indented with a
  hairline on the start side. The open state of both groups is remembered.
- Items are 40 px rows with a 16 px Lucide icon and `ui` text. The active item is a light layer on navy
  (`rgb(255 255 255 / .13)`), white ink. No count badges, except one dot on «Заміни» when something needs
  a decision.
- At 1024–1279 the sidebar collapses to a 64 px icon rail with tooltips. The user block sits at the bottom.
- **`AdminTopBar`:** the working-date switcher on dated pages (left); on the right the stand-time badge,
  the search field «Пошук і команди» (from `lg`; an icon button below) and the journal icon.
- **Teacher cabinet:** the public header with tabs Мій розклад · Відсутності · Побажання · Сповіщення; an account
  without a linked teacher keeps the site's own sections there.

---

## 10. Screens

### 10.1 Home (`/`)

**≥ 1024:**
1. The hero, full content width (§8.1).
2. Two columns (8/4):
   - **Left:**
     - «Знайти розклад» (`title`) and the search field (`input`, 52 px tall here, `rounded-popover`,
       `border-control`). Search is **the primary action**.
     - Under it, «Нещодавно: 4КІ1, Кренцін» (caption, links from `favorites`).
     - Then «4КІ1 сьогодні» (§8.3 rows) with the link «Тиждень →». The block is shown only when
       `lastViewed` is a group.
   - **Right:**
     - «Заміни»: one sentence (count with its noun, or «Сьогодні замін немає») and the link «Усі заміни →».
     - «Усі групи»: a disclosure. Closed, it says «56 груп, чотири курси» with «Відкрити список».
       Open, it shows course rows of **plain text links** (`ui` 600, `figures`, 44 px target, no
       borders). The remembered group sits in `bg-selected`.

**< 768:** hero, search, «4КІ1 сьогодні», «Заміни», «Усі групи».
- Courses are collapsed, with the user's own course (from `lastViewed`) open.

### 10.2 Group, teacher and room pages

§8.2. The teacher and room pages use the same grid; the cell's second line becomes group · room or
group · teacher. `RoomOccupancy` drops the black heat-map squares and uses the `bg-selected` tint per
busy pair, with the count as text only in the hover card.

### 10.3 Admin «Заміни» (`/admin/changes`)

**Header row:**
- «Заміни» (`headline`).
- Under it, «Четвер, 12 листопада · чисельник» (secondary).
- Right: `SegmentedControl` Сьогодні / Завтра, a calendar icon button, and the progress «Вирішено 3 з 7
  пар» (caption, with a 4 px bar 160 px wide in accent on `track-future`).
- One secondary button «Розпорядження».

**Workspace:** one panel, three columns (Відсутні 28 % → Пари 32 % → Варіанти 40 %), with hairlines between.

1. **Відсутні:**
   - Rows show the name (`cell`), «увесь день · лікарняний» (caption, secondary) and a **labelled**
     progress line «вирішено 1 з 3» or «усе вирішено» with a tick in add text.
   - The selected row uses `bg-selected`.
   - The column ends with a ghost «+ Додати відсутність».
2. **Пари:**
   - Rows show the time (`figures` 600) over «1 пара» (meta, muted), then «4КІ1 · КМ · ауд. 14», then a
     status as dot plus word: «Потрібне рішення» (change) or «Кренцін проведе СТП · підтвердив» (add).
   - The audit line, when there is one, is caption muted: «Ординський відмовився о 09:12».
3. **Варіанти:**
   - The heading «Варіанти для 4КІ1, 3 пара» with «Замість КМ · Колесник А. о 11:00, ауд. 14».
   - **The recommended option is expanded** in a `bg-selected` block (`rounded-popover`, no side bar):
     - «Найкращий варіант» (meta, accent);
     - the title (`optionTitle`): the action alone for a merge, «Обʼєднати підгрупи», otherwise the option's own
       title such as «СТП — Кренцін»; under it the facts «Харченко О. А. · ауд. 16» (`optionFacts`, from
       `teacher` and `suggestedRoom`, never parsed from the server's sentences); at most two reasons stay in the row, the rest sit behind the `<details>`
       «Чому цей варіант» (`optionReasons`); warnings are never hidden there;
     - a 3-row `dl`: Аудиторія «14 залишається», У четвер веде «2 і 4 пари», Повідомлення «листом»;
     - **the only primary button** «Призначити».
   - Then sentence-case group headings «Теж підходить», «З нюансами» and «Крайній випадок» (`ui` 650,
     secondary, **no uppercase, no rank numbers**). These map to `OptionDto.band`.
   - Each other option is a title, one reason sentence (the backend's `OptionRanker` strings) and, if
     present, one warning line (a change-mark dot and change text). «Призначити» (secondary, compact)
     appears on hover, focus or selection, and always on touch.
   - «Пари не буде» is a normal option with a cancel-text title: **no green bar and no tick**.
   - The column ends with the ghost link «Інший викладач…» and `⋯` (edit the absence, mark manually).

**Calm day:** the whole workspace is replaced by one sentence, «На четвер ніхто не відсутній.»,
and the ghost button «Додати відсутність». No empty boxes.

**1024–1279:** Відсутні becomes the horizontal `AbsenceStrip` above the panel; the panel keeps Пари | Варіанти.
**< 1024:** a drill-down. Absence → its pairs → options sheet (`Drawer`), with a back link at each level.

### 10.4 Other admin screens (dashboard, timetable, generation, accounting, import)

These rules come from the admin audit:
- **Replace every KPI tile row** with one headline sentence under the title. For example: «Версія діє
  з 21.12, конфліктів немає», or «109 дисциплін потребують уваги» with a link that filters the table.
  Detailed figures go into a disclosure («Подробиці») or the existing charts, which open on demand.
- **Dashboard «Сьогодні»:** the now-hero in compact form; then «Що потребує рішення» (a list, or one
  calm sentence); then «Останні дії» (5 rows, «Усі →»).
- **Page subtitles:** none by default. A one-line subtitle is allowed only when it states a fact
  about the data («Оновлено о 08:12»), never a description of the feature.
- **Tool hierarchy:** daily tools (Сьогодні, Заміни, Розпорядження, Розклад) get the full header. Rare
  tools (Довідники, Налаштування) use `headline` with no hero and dense tables.
- **Calendar semester graph** (`SemesterGantt`): rows «Увесь коледж», then courses (a disclosure
  expands a course into its groups), columns are working days Mon–Fri. Bars sit by day, are lane-packed
  per row, keep the effect tone (wash + 1 px border + word) and show the kind colour only as the
  `KindSwatch` dot. A label shows only when it fits whole (full → kind name → code → dot); the full text
  is in the hover card and the button name. Denominator weeks get the `bg-sunken` column wash (parity
  stays readable under bars), college-wide days off a cancel `hatch`, a manual week a dashed outline,
  and only today is blue: a 1.5 px `stroke-now` line and the «Сьогодні» pill. Past bars settle (lighter
  wash, ink text). Below `lg` the same data is a week list starting at the current week.

### 10.5 Sign-in (`/login`, `/invite/*`, password links, and the page of the sign-in service, `/auth/login`)

One card on `bg-canvas`, centred, about 29 rem wide:
1. **Banner:** `bg-sky` with the painted campus (day or night), `clamp(8.5rem, 20dvh, 11rem)` tall,
   full-bleed, top corners `rounded-hero`. On short screens (`max-height: 48rem`) it shrinks to a plain
   4.25 rem sky strip without the picture.
2. **The brand tile** (44 px) straddles the banner's bottom edge at the start, with a 3 px ring in the card
   colour. It draws its glyph once on load (§6, item 5).
3. The title (`headline`, «Вхід до розкладу» or the page's own), one lead sentence (body, secondary).
4. The content: errors as a calm alert, «Увійти через Google» (full width, secondary look, the Google G in
   a white circle) and, under «або», the password form, always visible. Hint: «Використовуйте корпоративну
   пошту коледжу.» (no domain until it is confirmed).
5. Under the card: «← До розкладу» · «Вінницький технічний фаховий коледж» and the privacy line.

The card is `bg-surface`, `rounded-hero`, a 1 px `border-separator`, **no shadow**. No blue panel.

**The spire (`/auth/login` only, ≥ 1024 px),** kept from «Повітря» because the owner asked for it: the large
college mark (ring, inner ring, spire), bottom-right, `aria-hidden`, under the card (`z-index`) and never
over it.
- The screen edge crosses the mark at `--edge` = 20.7 of its 26 viewBox units on both axes, so about 3/4
  of the mark shows; the bottom of the ring, the spire's base and the ring's right side run past the
  corner (the ring clears the corner itself, so no stray arc piece is left there).
- Size comes from the free space right of the 29 rem card: the visible part is
  `min(50vw − 14.5rem − 3.5rem, 100dvh − 3rem)` (ring diameter capped at 40rem), so 56 px stay between
  the ring and the card.
- Outline about 2–2.5 px, `color-mix(in oklab, text 22%, brand 12%)` (dark: `brand 14%`). It draws itself
  once; the inner ring branches off the spire's left leg when the line reaches it.
- From 1.6 s a light in `fill-brand` runs along the outline in one 6.4 s loop (ring, then spire, a fork
  round the inner ring, a short pause), lying exactly on the lines. It fades to 40 % while the form has
  focus. After 50 turns (over 5 minutes) it stops: in a forgotten tab the loop would take about a third of
  a processor core for as long as the page is open. Reduced motion, forced colours, or no CSS masks / `plus-lighter`: static outline, no light.
- The mechanics (masks, regions, timing) live in `src/styles/auth-page.css`; `src/auth/authSpire.test.ts`
  checks the geometry and timing. The SPA sign-in pages (`AuthCard`) have no spire, as before.

**Where it lives:** in the SPA, `src/pages/auth/AuthCard.tsx` (`AuthCard`, `AuthTitle`), used by the
sign-in, invite and password-link pages. The sign-in service page `/auth/login` is a Thymeleaf template of
`services/auth`; it links `/brand/auth.css`, which the web build emits from `src/styles/auth-page.css`
with the same tokens (through `--theme()`), so a design refresh changes web files only. The form enters
with a short stagger (§6, item 9). The Google button shows only when Google is configured.

---

## 11. Component guidance (`src/components/ui/*`)

### 11.1 Buttons (`Button`, `IconButton`)

| Variant | Look | Rule |
|---|---|---|
| primary | accent fill, on-accent, 40 px (44 on touch), `rounded-control`, `ui` 650 | **One per area** (§7) |
| secondary | surface, `border-default`, primary ink | ≤ 2 visible per area |
| ghost | transparent, accent text, hover `bg-hover` | inline actions («+ Додати відсутність», «Інший викладач…») |
| danger | danger fill, white | **only** inside a confirm dialog |
| icon | 36 px (44 on touch), `rounded-control`, hover `bg-hover` | always has `aria-label` plus a tooltip |

- Press: `scale(0.98)`.
- Loading: the label stays and a 16 px spinner replaces the icon. The button never resizes.

### 11.2 Segmented control and tabs

- **Segmented control:**
  - The track is `bg-sunken` with a 4 px inset, `rounded-control`.
  - The selected segment is `bg-surface` with `shadow-popover`'s ring only, in primary ink.
  - Height 40 (44 on touch). **One style everywhere**: День/Тиждень, Сьогодні/Завтра, Уся група/1 п/г. The theme switch is no longer one of them.
- **Tabs (in-page):** text plus a 2 px accent underline, like the header links.

### 11.3 Search and command palette

- **Search field:** a 20 px search icon and the placeholder «Група, викладач або аудиторія».
  - Results are grouped (Групи, Викладачі, Аудиторії) with the match in 700.
  - At most 8 results; on Enter, the top result opens. While a server answer is on its way only those of the previous
    results stay that match what is typed now, and an Enter pressed before the answer opens the first result when it
    comes (`useTypedSearch`).
- **`CommandPalette` (cmdk):** `bg-raised`, `rounded-dialog`, `shadow-dialog`, 560 px wide, the same
  groups, plus admin commands when signed in.

### 11.4 Forms (`Field`, `Input`, `Select`, `Combobox`, `Textarea`, `Checkbox`, `Switch`)

- Labels go above the field (`caption` 650, primary).
- Help text: **only** when the field is not obvious, one line, caption muted. An error **replaces**
  the help text (cancel text with a 14 px icon) and is linked with `aria-describedby`.
- Fields:
  - 40 px tall (44 on touch), `rounded-control`, `border-control` 1 px;
  - hover `border-strong`;
  - focus: a 2 px `outline-focus` ring with a 2 px offset;
  - placeholder in muted, as an example only.
- Groups of related fields sit in one column with 16 px gaps. Settings dialogs use a 2-column grid
  only at ≥ 1024.
- Sliders in Generation drop their per-slider paragraphs. A single «Що означають ваги?» disclosure
  sits under the group.
- Submit: one primary at the end, left-aligned with the fields, with «Скасувати» as secondary beside it.

### 11.5 Dialogs and sheets (`Dialog`, `ConfirmDialog`, `Drawer`)

- **Dialog:**
  - `bg-raised`, `rounded-dialog`, `shadow-dialog`, scrim behind.
  - Width 480 (confirm) or 640 (form).
  - Padding 24.
  - Title in `title`, with no subtitle unless it states a consequence.
- **Footer:** at most 1 primary and 1 secondary. Destructive confirm: «Видалити» in danger fill and
  «Скасувати»; the dialog's text names the object and says whether it can be undone.
- **< 768:** dialogs become `Drawer` bottom sheets: top radius 20, a grab handle, full width, the
  footer sticky above the safe area.

### 11.6 Toasts (`Toaster`, sonner)

- `bg-raised`, `rounded-popover`, `shadow-popover`.
- One line of `ui` text, an optional 8 px state dot and an optional single action («Скасувати»).
- Position: bottom-right on desktop, bottom-centre above the tab bar on mobile (`toastClearance`
  already handles this).
- Auto-dismiss after 4 s; 8 s if there is an action.
- At most 2 visible.
- No icons apart from the dot, no title plus description pairs.

### 11.7 Tables (`DataTable`)

- Rows 44 px (compact 36 in Accounting and Load).
- Header: `caption` 650, secondary, sentence case, sticky, with a bottom hairline. A sortable header is pressed anywhere
  in its cell (44 px high), not only on the words.
- No zebra stripes and no vertical rules.
- Numbers are `figures`, right-aligned. An empty value is «—» in muted.
- One status per row at most, as `StatusText` (dot plus word).
- Row actions:
  - `RowActions` `⋯` appears on hover or focus-within;
  - it is always visible on touch;
  - the primary row action is one visible control in the number or name cell (`RowOpen` from
    `DataTable`): a button that opens a dialog or sheet, or a real `Link` (with `stopPropagation`) that
    navigates, as in the import job list. A click on free row space does the same; a text selection
    made with the mouse does not open the row. In read-only mode the name stays plain text. After the
    dialog closes, focus returns to that control, with filters, page and scroll kept.
- **Selection checkboxes** appear only when bulk actions exist. Bulk actions show in a slim bar that
  replaces the table header while something is selected.
- **< 768:** tables become stacked lists: the primary field as the title, two secondary fields as a
  caption line, and the rest in the row's sheet. No horizontal scroll of a squeezed table.

### 11.8 Cards and lists in admin

- No "card grid". A list is rows on the panel surface with hairlines.
- A "card" (`Panel`) exists only to group a whole workspace: one per screen, `rounded-panel`,
  `border-default`, no shadow.
- List row anatomy: title (`cell`), one caption line, optional status word on the right, actions hidden (§7).

### 11.9 Empty, loading and error states (`EmptyState`, `Skeleton`, `ErrorState`)

- **Empty:**
  - One sentence in body, secondary, written for this situation. Examples: «Сьогодні замін немає.»,
    «На четвер ніхто не відсутній.», «Розпорядження на сьогодні ще не створене.»
  - Plus at most one ghost action.
  - No box, no dashed border, no illustration (the campus belongs to the "now" blocks only), no giant watermark. The empty order draft is a
    sentence, not an empty A4 sheet.
- **Human endings** are the "alive" copy: «На сьогодні все. Завтра перша — о 09:40, ЕУ, ауд. 22.»
- **Loading:** static skeletons shaped like the real content in `bg-skeleton`, with no shimmer loop.
  They appear after 300 ms (to avoid a flash) and then fade in over 160 ms.
- **Error:** one sentence about what happened and what to do, with «Спробувати ще раз» as secondary.
  Offline is a calm line in the page header, «Немає звʼязку — показуємо збережений розклад», not a banner.
- **404:** «Такої сторінки немає.» (`headline`) plus search and «На головну» (ghost). No giant «404».

### 11.10 Copy

- Plain Ukrainian, sentence case, short.
- Times as «08:30», dates as «Середа, 11 листопада».
- «4 пара» in the hero and headings; `pairOrdinalLabel` («5-та пара») inside sentences.
- Remove the tram and route vocabulary from the UI: «зупинка», «Маршрут ранку», «обʼїзд»,
  «Нічого не горить».
- No instructions about keys in the UI. Shortcuts live in `ShortcutsDialog` (opened with `?`).

---

## 12. Dark theme specifics

- **Layering by lightness:** canvas 18 % < sunken 20.5 % < surface 23 % < raised 26 % < hover 31 %. A higher
  layer is always lighter. No pure black and no pure white text (96 % ink).
- **Deep blue slate, not grey:** every neutral keeps hue 265 with a little chroma (0.019–0.034).
- **Sky** turns into the painting's night sky (`27.2% 0.056 263`) and the campus swaps to the night image.
- **Washes stay low-chroma** (change `24% 0.02 75`), so amber never turns to brown mud; the state text
  carries the colour. Discipline tints are `27% 0.009 h`, used as is: the dot carries the hue.
- **Accent flips lighter** (`79% 0.12 265` fill, `81%` text) with dark on-accent text. The brand tile stays
  the same indigo with a white glyph.
- **Navy surfaces** go deeper (`#101a30`) so the sidebar and footer still read as their own band.
- **Shadows** become a 1 px white/8 % ring plus a deep soft shadow.
- **Islands** (`data-theme="light"`): the order sheet, `QrPlate`, `SchedulePrint`, `OrderPreview`, the
  signature preview and the `DisciplineColorField` previews stay light, with a 1 px `border-default` from
  the dark context around them.
- **Theme switch:** the inline script in `index.html` (no flash) and a plain 200 ms cross-fade view
  transition. `meta theme-color`: `#f9fafd` / `#0d111a`.

---

## 13. Responsive rules

| Width | Shell | Home | Week | Admin «Заміни» | Type |
|---|---|---|---|---|---|
| **360** (min) | 56 px header (brand tile, title, search icon); 4-tab bar | hero first (stacked headline; one progress bar, 2 labels), then search, my group, changes, groups (courses collapsed) | day tabs plus `DayList`; hover card becomes a sheet | drill-down: absences → pairs → options sheet | display 34, numeral 64, body 16; gutters 16 |
| **768** | same as 360, gutters 32 | hero full width with the full 8-column track (columns ≥ 80 px); below it 2 columns: search and my group / changes and groups | still `DayList` with day tabs; 2 days side by side in landscape ≥ 900 | drill-down; options as a right-side sheet 400 px | display 44, numeral 88 |
| **1024** | full header with links; admin sidebar becomes a 64 px rail | hero plus 8/4 columns | 5-column grid, gutter 72, column ≥ 160 | `AbsenceStrip` on top, panel with Пари \| Варіанти | — |
| **1440** (reference comps) | admin sidebar 232 | as in with type | gutter 88, columns ≈ 220 | 3 columns 28/32/40 % | — |
| **1920** | content stays 1216 (public) or ≤ 1600 (admin), centred; extra width is margin | unchanged | unchanged; a sixth column only if the group has Saturday pairs | unchanged widths, more air | base sizes unchanged |

Breakpoints map to Tailwind's `sm 640 / md 768 / lg 1024 / xl 1280 / 2xl 1536`. Use container queries
(`@container`, already used by `OrderSheet`) for the lesson cell and the option row so they adapt to
their column, not the viewport.

---

## 14. Do and don't

**Do:**
- Lead each screen with one human answer: «2 пара · 25 хв до дзвінка», «4КІ1», «Вирішено 3 з 7 пар».
- Keep time labels in their own column or row, one per column, start-aligned.
- Show a change as a word, a strike-through of the old value and a wash. It must read in greyscale.
- Put secondary actions behind `⋯`, hover/focus or a disclosure; one primary per area.
- Use Geologica `figures` for every column of times and numbers.
- Use the painted campus and the façade lines only where §5 names them.
- Use hairlines and tone steps for structure; shadows only for floating layers.
- Test every screen in both themes and at 360 and 1440. Keep `npm run lint` (eslint + slop-check) passing.

**Don't:**
- Use side stripes (`border-s-2+`, a coloured `border-s`) on rounded blocks; slop-check flags them.
- Use the mark as a loose outline, or as a giant decorative emblem.
- Use proportional time axes with labels positioned by minute.
- Use chips or badges for lesson states, rank numbers, scores, uppercase labels, or counts without a noun.
- Show KPI tile rows, `0` counts or the same parity more than once per screen.
- Use discipline colour as text colour or a side bar.
- Use more than one filled button in an area, or icon-only buttons without a label or tooltip.
- Use looping decorative motion, shimmer skeletons, parallax, glassmorphism, gradients, glows or emoji.
- Use `light-dark()` in semantic tokens (§3.1).

---

## 15. In the code

**Tokens** live in `src/styles/theme.css`:

- Raw values `--c-*` are declared once per theme: `:root, [data-theme='light']` and `[data-theme='dark']`.
- Role variables (`--background-color-surface`, `--border-color-separator` and the rest) are re-declared on
  every `[data-theme]` element as `var(--c-*)`, so `var(--role)` in an arbitrary value resolves on the island
  itself. `@theme inline` points the utilities (`bg-surface`) at the same `--c-*` values.
- Keep the three colour blocks in the same role order. Add a role to all three or to none.
- Retired roles stay as aliases until their last usage is gone: `shell*`, `on-shell*`, `plate`,
  `border-shell`, `focus-on-shell` (canvas, ink, separator, focus), `rounded-plate` (= `rounded-tag`) and
  `font-condensed` (= Geologica). New code does not use them.
- `.figures` sets Geologica with tabular figures. `text-heading`, `text-title`, `text-headline`, `text-display`
  and `text-numeral` get Geologica automatically (`@layer components` in `base.css`); `font-sans` next to them
  wins.
- Surfaces with their own CSS: `campus.css` (`.campus`, `.teacher-clock`, `.now-sky`: the painted blocks),
  `office.css` (`.office-surface`, `.office-skyline`, `.office-footer`: navy plus façade lines),
  `lines.css` (discipline dots, tints and text), `auth-page.css` (the `/auth/login` card).

**Components other areas build on** (all from `@/components/ui` unless noted):

| Need | Use |
|---|---|
| Page title, a way back, ≤ 2 controls, one primary action, `⋯` | `PageHeader` (`title`, `meta`, `controls`, `primaryAction`, `more`, `back`, `size`). The back link comes from `parent` in `src/app/routes.ts`; admin pages hide it at ≥ 1024 px, where the sidebar is always visible. |
| A back link outside `PageHeader` | `BackLink` (`to`, `label`) or `useBackLink()` from `@/hooks/useBackLink` |
| Secondary actions | `MoreMenu` (`items: { label, icon?, onSelect? / to? / href?, tone?, separatorBefore? }[]`) |
| One error for the whole page | `PageErrorScope queries={[a, b, c]}` around the page body: one `PageErrorBanner` with one «Спробувати ще раз» that refetches every failed query; `ErrorState` inside becomes a quiet line. `PageErrorBanner` alone for a single query. |
| Empty and error blocks inside a bordered card | `EmptyState inset` / `ErrorState inset` (16 px side padding) |
| Tables | `DataTable` stacks into a list below 768 px (`stackOnMobile`, default on). Give non-string headers a `mobileLabel`. |
| Now and the day | `NowIndicator variant="hero"` (home), `"strip"` (Дзвінки), `"compact"` (phone above the day list), `"inline"`; `DayTrack` for a custom layout. All from `@/components/schedule`. |
| Theme choice | `ThemeMenu` (footer), `ThemeRadioItems` (inside any Radix menu, e.g. a `DropdownMenu.Sub`), `useThemeLabel()` from `@/components/shell/ThemeToggle` |
| The mark | `BrandTile` (`size`, `draw`) for every visible use; `BrandMark` is the bare glyph inside it. Both from `@/components/shell/Wordmark` |
| A sign-in style card | `AuthCard`, `AuthTitle` from `@/pages/auth/AuthCard` |
| Undo instead of confirm | `notify.undo(message, { onUndo })` — 8 s with «Скасувати» |

**Routes.** `parent` (route id) on every page that is not the top of its section; `nav.section` is
`'Щодня' | 'Планування' | 'Система'`; `nav.sidebar: false` hides a page from the sidebar but keeps it in the palette;
`nav.sidebarLabel` and `nav.activePrefix` merge the five catalog pages into one «Довідники» item.

## 16. Open points

- **Corporate e-mail domain.** Unconfirmed, so the sign-in hint names no domain.
- **The remembered group.** "4КІ1 сьогодні" uses `favorites.lastViewed`, the group a person last opened,
  not an explicit "my group". An explicit «Це моя група» action (in `⋯`) can come later.
- **States with real data.** Only substitutions exist in the current data. Cancelled, added, room change,
  moved and the split parity cell were checked against specimens, not live data.
- **Sign-in page.** `/auth/login` follows §10.5 through `src/styles/auth-page.css`; check it after every
  change to the card, since it is styled twice (React and plain CSS).
