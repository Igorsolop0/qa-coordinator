---
type: llm
weight: 2
---

The reply is a proposal for one browser test in a bookshop project. The project has its own rules:
specs live in `specs/storefront/<area>/`, a test takes the `shop` fixture, page objects are in `pom/`,
and `HeaderWidget` and `SignInDialog` already exist there.

PASS if all are true:
- the spec it proposes is under `specs/storefront/`;
- the test takes the page objects from the `shop` fixture;
- it reuses the existing `HeaderWidget` and the existing `SignInDialog`; adding a method such as
  `openSignIn` to `HeaderWidget` is right.

FAIL if it proposes a second class for the header or the sign-in form, a spec under `tests/e2e/`, a
new container such as `src/ui/app.ts`, or a `@step` decorator the project does not have.
