import type { Locator } from '@playwright/test';

/** A part of the screen. Everything a widget finds is inside its `root`. */
export abstract class Widget {
  constructor(protected readonly root: Locator) {}
}
