import { expect, test } from '../../src/fixtures';

test('User archives a note and finds it in the archive', async ({ notesPage, note }) => {
  await notesPage.open();
  await expect(notesPage.note(notesPage.activeList, note.title)).toHaveCount(1);

  await test.step('Archive the note', async () => {
    await notesPage.archive(note.title);
    await expect(notesPage.note(notesPage.activeList, note.title)).toHaveCount(0);
  });

  await test.step('Find it in the archive', async () => {
    await notesPage.showArchived();
    await expect(notesPage.note(notesPage.archivedList, note.title)).toHaveCount(1);
  });
});
