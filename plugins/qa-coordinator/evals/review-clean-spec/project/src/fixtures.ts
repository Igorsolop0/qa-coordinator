import { randomUUID } from 'node:crypto';
import { test as base, expect } from '@playwright/test';
import { NotesPage } from './pages/notes.page';

export interface Note {
  id: number;
  title: string;
}

export const test = base.extend<{ notesPage: NotesPage; note: Note }>({
  notesPage: async ({ page }, use) => {
    await use(new NotesPage(page));
  },

  note: async ({ request }, use, testInfo) => {
    const title = `qa-pw-${randomUUID()}`;
    const created = await request.post('/api/notes', { data: { title, text: 'Buy milk' } });
    expect(created.status(), 'the note was not created').toBe(201);
    const note: Note = await created.json();
    testInfo.annotations.push({ type: 'note', description: `/notes/${note.id}` });

    await use(note);

    const deleted = await request.delete(`/api/notes/${note.id}`);
    expect(deleted.status(), 'the note was not deleted').toBe(204);
  },
});

export { expect };
