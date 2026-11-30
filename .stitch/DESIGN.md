# Design System: 网站工作台 (Website Workspace — Precision Studio)

## 1. Visual Theme & Atmosphere
A refined, tactile, studio-grade personal command workspace for curating cloud, local, and LAN websites by purpose. Balanced daily-app density (6/10) with crisp architectural structure, calm spatial hierarchy, and subtle hardware-accelerated spring micro-motion (6/10). Inspired by high-craft developer tools (Linear, Raycast, Arc) paired with the clarity of an editorial studio: generous breathing room around dense bookmark cards, razor-sharp 1px hairline borders, frosted translucent navigation bars, and zero visual clutter.

The default light canvas feels like warm architectural paper paired with deep midnight-slate ink and a calibrated teal-emerald signature accent that harmonizes seamlessly with the Midnight Star-Track "W" bookmark logo (and scales cleanly across the app's 10 user-selectable light, dark, and curated themes).

## 2. Color Palette & Roles
- **Studio Canvas** (`#F6F7FA`) — Primary application canvas background, calm cool-neutral off-white
- **Elevated Surface** (`#FFFFFF`) — Primary bookmark cards, modals, slide-over drawers, and command inputs
- **Subtle Recessed Surface** (`#EEF1F6`) — Sidebar rail background, search input wells, segmented controls, and icon wells
- **Midnight Ink** (`#111827`) — Primary headings, site names, and high-emphasis labels (never pure `#000000`)
- **Slate Secondary** (`#4B5565`) — Site purpose summaries, descriptions, and body copy
- **Muted Graphite** (`#7A8599`) — Hostnames, timestamps, secondary metadata, and inactive navigation icons
- **Hairline Border** (`#E2E7F0`) — Crisp 1px structural dividers, card outlines, and input borders
- **Strong Border** (`#CBD5E1`) — Hover-state borders and focused container framing
- **Signature Deep Teal** (`#0B8770`) — Single primary brand accent (< 80% saturation) for primary CTAs, active navigation indicators, active category pills, and focus rings
- **Teal Tint Surface** (`#E7F6F2`) — Soft accent wash for active sidebar rows, category badges, and quick-open actions
- **Warm Amber** (`#C27803`) — Secondary semantic status only (pinned badges, visit-frequency warm chips, update banners)
- **Crimson Danger** (`#C83E3B`) — Destructive actions (delete site, revoke device, block user)

## 3. Typography Rules
- **Display & UI Sans:** `Outfit`, `Plus Jakarta Sans`, `PingFang SC`, `Microsoft YaHei`, sans-serif — Tight negative tracking (`-0.025em`) on page titles and card headings; hierarchy driven by crisp weight contrast (`600`/`700` headings vs `400`/`500` body) rather than oversized screaming headers
- **Body Copy:** `14px` base (`line-height: 1.65`), `13px` dense card purpose text (`max-width: 65ch`), balanced readability for both Chinese and Latin scripts
- **Monospace Metadata:** `JetBrains Mono`, `Cascadia Code`, ui-monospace — Used exclusively for URLs/hostnames, SHA-256 hashes, account UUIDs, pairing codes, version badges, and visit counts (`font-variant-numeric: tabular-nums`)
- **Banned:** `Inter`, generic system serifs (`Times New Roman`, `Georgia`), and pure `#000000` ink

## 4. Component Stylings
* **Buttons:** Flat architectural surfaces with zero neon outer glow. Primary buttons use **Signature Deep Teal** (`#0B8770`) with subtle top inner highlight and tactile `-1px` hover lift / `scale(0.985)` active press. Secondary buttons use **Elevated Surface** (`#FFFFFF`) with crisp `1px` **Hairline Border** (`#E2E7F0`). Corner radius `10px`, minimum height `38px`.
* **Bookmark Cards:** Gently rounded corners (`16px`), crisp `1px` hairline border (`#E2E7F0`), tinted whisper elevation shadow (`0 1px 2px rgba(15, 23, 42, 0.04), 0 6px 20px -12px rgba(15, 23, 42, 0.08)`). Clean 4-zone internal anatomy:
  1. Top identity row: `40×40` squircle icon container (`11px` radius) + bold site title + subtle scope pill (`公网`/`本机`/`局域网`) + pin indicator + 3-dot overflow trigger
  2. Clean truncated hostname row in monospace (`JetBrains Mono`, `12px`)
  3. 2-line purpose/note summary in **Slate Secondary** (`#4B5565`)
  4. Bottom action bar separated by a `1px` hairline divider: category & visit chips on left, compact「查看截图」ghost button + tinted「打开」CTA on right
* **Navigation Sidebar:** Collapsible fixed left rail (`248px` expanded / `68px` icon rail) on **Subtle Recessed Surface** (`#EEF1F6`) with `1px` right hairline border. Brand header featuring the Midnight Star-Track "W" logo mark. Active nav item uses **Elevated Surface** (`#FFFFFF`) pill with subtle shadow and **Signature Deep Teal** left accent bar. Bottom anchored account profile card with circular `<UserAvatar>` + display name + settings trigger.
* **Sticky Command Topbar:** Translucent frosted glass (`rgba(246, 247, 250, 0.82)`, `backdrop-filter: blur(14px)`) with a prominent centered/left-aligned `Ctrl+K` command search pill, compact icon-badge utility buttons (theme switcher, recent visits, extension status, sharing, notifications, admin), and one high-contrast primary「+ 收藏网站」CTA.
* **Inputs & Forms:** Label positioned clearly above input (`12.5px`, `500` weight), `10px` radius, `1px` hairline border transitioning to **Signature Deep Teal** with a crisp `3px` soft focus ring (`rgba(11, 135, 112, 0.14)`). Inline validation messages below.
* **Modals & Slide-Over Drawers:** Softly blurred backdrop (`backdrop-filter: blur(6px)`), `18px` rounded surfaces, distinct header with `1px` divider, scrollable body, and anchored footer action bar with equal-height buttons.
* **Loading & Empty States:** Shimmering skeleton cards mirroring exact bookmark card geometry (never generic spinning loaders). Composed empty states with vector icon badge, clear instruction copy, and direct primary action.

## 5. Layout Principles
- **App Shell:** Persistent 2-column CSS Grid / Flex workspace shell (`248px` collapsible sidebar + fluid main workspace canvas, max content container `1440px` centered with generous `clamp(16px, 2.5vw, 32px)` horizontal padding).
- **Responsive Adaptive Grid:** Auto-fill bookmark card grid adapting smoothly across compact / standard / wide density presets without rigid media-query jumps; strict single-column collapse below `768px` with slide-in mobile navigation drawer and zero horizontal overflow.
- **Mailbox Split View:** Asymmetric 3-part layout (compact folder rail + scannable message list with sender avatars & delivery chips + spacious message reader with site preview cards and attachment download cards).
- **Auth Page:** Editorial asymmetric split screen — left showcase column with Midnight Star-Track brand emblem, concise product value pillars, and subtle ambient radial glow; right elevated login/invite-registration card.
- **Spatial Separation:** Zero overlapping elements; every control and text block occupies its own clean zone with consistent `4px / 8px / 12px / 16px / 24px` spacing rhythm.

## 6. Motion & Interaction
- **Spring Curve:** Smooth tactile cubic-bezier (`cubic-bezier(0.22, 1, 0.36, 1)`) for drawers, dialogs, card hover elevation (`translateY(-2px)`), and filter pill transitions (`180ms–240ms`).
- **GPU-Only Properties:** Animate exclusively `transform` and `opacity` — never layout-thrashing properties (`width`, `height`, `top`, `left`).
- **Micro-Feedback:** Crisp active press scale on primary buttons, subtle border & shadow illumination on hovered bookmark cards, and gentle pulsing status dot on live sync / online update indicators.

## 7. Anti-Patterns (Banned)
- No emojis in UI chrome (use crisp Phosphor vector icons exclusively)
- No `Inter` font and no generic serif fonts (`Times New Roman`, `Georgia`)
- No pure black (`#000000`) backgrounds or text
- No AI-slop purple/blue neon button outer glows or oversaturated rainbow gradients
- No fabricated fake telemetry/metrics cards (only real user data: real site counts, real visit counts, real pending inbox counts)
- No overlapping text over images or cards
- No generic equal 3-column marketing hero fluff
- No breaking of the existing 10-theme CSS custom property architecture (all structural tokens map cleanly to CSS variables so Light, Dark, Warm, Forest, Cyber, Aurora, Sunset, Matrix, Sakura, and Obsidian themes all look elevated)
