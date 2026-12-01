# Mobile polish pass

A layout and CSS pass. No data logic, pricing, API contract or pipeline change.

## What the screenshots are

The images in `docs/screenshots/` were taken from the built client with every
`/api/*` call stubbed inside the browser by a throwaway script that is not in
the repo. Names, prices and counts in them are synthetic placeholders used to
exercise layout; they are not product data. Real thumbnails will look different
but sit in the same fixed-ratio boxes.

## Decisions

- Phones get a bottom tab bar (Videos, Products, Affiliates, Saved, More). More
  holds Overview, Plans, Billing, Settings and Log out. The sidebar is md and up.
- Product images are square (1:1), video covers 9:16. Both live in `Thumb`, a
  fixed-ratio box with lazy loading and a placeholder if the image fails.
- Below xl the products and creators tables become cards (one column, two from
  lg). The table returns at xl. In Stock and Affiliate % columns only show from 2xl.
- Filters collapse into a bottom sheet below md. Changes apply immediately; the
  sheet button only closes it.
- Free-tier upsells are one `UpgradeCard`, not a banner-button.
- Interactive controls are 44px tall on phones.

## Root cause worth knowing

`<main>` lifted `min-w-0` at md, so a wide table widened the document instead of
scrolling inside its wrapper (scrollWidth 1457 on products at 768 and 1280).
`min-w-0` now applies at every width.
