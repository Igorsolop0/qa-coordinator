import { expect, type Locator, type Page } from '@playwright/test';

export class NotesPage {
  constructor(private readonly page: Page) {}

  get archivedList(): Locator {
    return this.page.getByRole('list', { name: 'Archived notes' });
  }

  get activeList(): Locator {
    return this.page.getByRole('list', { name: 'Notes', exact: true });
  }

  note(list: Locator, title: string): Locator {
    return list.getByRole('listitem').filter({ has: this.page.getByRole('heading', { name: title, exact: true }) });
  }

  async open(): Promise<void> {
    const response = await this.page.goto('/notes');
    expect(response?.status(), 'the notes page did not open').toBe(200);
    await expect(this.activeList).toBeVisible();
  }

  async archive(title: string): Promise<void> {
    await this.note(this.activeList, title).getByRole('button', { name: 'Archive' }).click();
    await expect(this.page.getByRole('status')).toHaveText('Note archived');
  }

  async showArchived(): Promise<void> {
    await this.page.getByRole('tab', { name: 'Archived' }).click();
    await expect(this.archivedList).toBeVisible();
  }
}
