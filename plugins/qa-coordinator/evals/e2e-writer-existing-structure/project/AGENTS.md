# Paperleaf storefront tests

Playwright tests for Paperleaf, an online bookshop. These rules win over any general guidance.

## Commands
- Bun only. Never `npm`, `npx`, `pnpm` or `yarn`.
- Run one spec: `bun run e2e --project=desktop-guest <file>`. Check types and lint: `bun run check`.

## Layout
- Specs: `specs/storefront/<area>/<scenario>.spec.ts`. Areas so far: `cart`, `home`.
- Page objects: `pom/pages/` for pages, `pom/widgets/` for parts of the screen. Each one extends `Widget`
  (`pom/widget.ts`) and finds everything inside its own `root`.
- A test takes `shop` from `pom/fixtures.ts`. It holds every page and widget. A new one is added there.
  A spec never creates a page object itself.
- Projects: `desktop-guest` (no session) and `desktop-member` (signed in).

## Rules
- Locators: `getByTestId` first (the attribute is `data-qa`). The shop is shown in 6 languages, so visible
  text is not stable.
- A title starts with the TestRail case id: `[C1042] Guest adds a book to the cart`. The id comes from the
  person who asked for the test. Never make one up.
- Steps of a test are `test.step` blocks in the spec. Page objects have no steps of their own.
- We do not use tags.
