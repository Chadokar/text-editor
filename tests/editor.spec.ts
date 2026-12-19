import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { Asset, DocumentRecord } from '@editor/shared';

const imagePath = resolve(
  'fixtures/samples/01-sso-onboarding-guide/images/workspace-security-settings.png',
);
async function create(page: Page, markdown = '') {
  const response = await page.request.post('/api/documents', {
    data: { title: 'Browser test document', markdown },
  });
  const doc = (await response.json()) as DocumentRecord;
  await page.goto('/');
  await page.evaluate((id) => localStorage.setItem('studio-active-document', id), doc.id);
  await page.reload();
  await expect(page.getByRole('textbox', { name: 'Document title' })).toHaveValue(doc.title);
  await expect(page.getByRole('textbox', { name: 'Document content', exact: true })).toBeVisible();
  return doc;
}
async function drag(page: Page, selector: string, from: [number, number], to: [number, number]) {
  const element = page.locator(selector);
  await element.scrollIntoViewIfNeeded();
  const box = (await element.boundingBox())!;
  await page.mouse.move(box.x + box.width * from[0], box.y + box.height * from[1]);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * to[0], box.y + box.height * to[1], { steps: 12 });
  await page.mouse.up();
}
test('markdown input rules, tables, links, lists and autosave survive reload', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await create(page);
  const content = page.getByRole('textbox', { name: 'Document content', exact: true });
  await content.click();
  await page.keyboard.type('# Welcome');
  await page.keyboard.press('Enter');
  await page.keyboard.type('**bold** and *italic* and `inline`');
  await page.keyboard.press('Enter');
  await page.keyboard.type('- first');
  await page.keyboard.press('Enter');
  await page.keyboard.type('second');
  await expect(content.locator('h1')).toHaveText('Welcome');
  await expect(content.locator('strong')).toHaveText('bold');
  await expect(content.locator('em')).toHaveText('italic');
  await expect(content.locator('code')).toHaveText('inline');
  await expect(content.locator('ul li')).toHaveCount(2);
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Insert table', exact: true }).click();
  await expect(content.locator('table')).toHaveCount(1);
  await page.getByRole('textbox', { name: 'Document title' }).fill('Renamed browser document');
  await expect(page.getByText('All changes saved', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('textbox', { name: 'Document title' })).toHaveValue(
    'Renamed browser document',
  );
  await expect(page.locator('.document-content h1')).toHaveText('Welcome');
  await expect(page.locator('.document-content table')).toHaveCount(1);
  expect(errors).toEqual([]);
});
test('paste image, annotate, crop, undo, reopen, move and export while typing', async ({
  page,
}) => {
  const doc = await create(page, '# Screenshot guide\n\nText stays editable.');
  const bytes = [...(await readFile(imagePath))];
  await page.getByRole('textbox', { name: 'Document content', exact: true }).click();
  await page.keyboard.press('Control+End');
  await page.evaluate((data) => {
    const file = new File([new Uint8Array(data)], 'settings.png', { type: 'image/png' });
    const transfer = new DataTransfer();
    transfer.items.add(file);
    document
      .querySelector('.document-content')!
      .dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }),
      );
  }, bytes);
  const image = page.getByRole('button', { name: 'Edit image:', exact: false });
  await expect(image).toBeVisible();
  await image.click();
  await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
  await drag(page, '.image-overlay', [0.15, 0.18], [0.45, 0.4]);
  await expect(page.locator('[data-annotation]')).toHaveCount(1);
  await page.getByRole('button', { name: 'Undo image edit', exact: true }).click();
  await expect(page.locator('[data-annotation]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Redo image edit', exact: true }).click();
  await expect(page.locator('[data-annotation]')).toHaveCount(1);
  await page.getByRole('button', { name: 'Crop', exact: true }).click();
  await drag(page, '.image-overlay', [0.08, 0.08], [0.85, 0.8]);
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByRole('toolbar', { name: 'Image tools' })).toHaveCount(0);
  await page.reload();
  await expect(page.locator('[data-annotation]')).toHaveCount(1);
  await image.click();
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await drag(page, '.image-overlay', [0.3, 0.3], [0.4, 0.4]);
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await page.getByRole('button', { name: 'Export PDF', exact: true }).click();
  const content = page.getByRole('textbox', { name: 'Document content', exact: true });
  await content.locator('p').first().click();
  await page.keyboard.press('Control+End');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Editing continues during export.');
  await expect(content).toContainText('Editing continues during export.');
  const downloadEvent = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download', exact: true }).click({ timeout: 60_000 });
  const download = await downloadEvent;
  expect(download.suggestedFilename()).toMatch(/\.pdf$/);
  const saved = (await (
    await page.request.get(`/api/documents/${doc.id}`)
  ).json()) as DocumentRecord;
  const id = saved.markdown.match(/\/assets\/([\w-]+)/)![1],
    asset = (await (await page.request.get(`/api/assets/${id}`)).json()) as Asset;
  expect(asset.edits.crop).not.toBeNull();
  expect(asset.edits.annotations).toHaveLength(1);
});
test('versions restore text and annotations while preserving a pre-restore version', async ({
  page,
}) => {
  await create(page, '# Original text');
  await page.getByRole('button', { name: 'Version history', exact: true }).click();
  await page.getByRole('textbox', { name: 'Version label' }).fill('First draft');
  await page.getByRole('button', { name: 'Save version', exact: true }).click();
  await expect(page.getByRole('button', { name: /First draft/ })).toBeVisible();
  await page.getByRole('button', { name: 'Close version history' }).click();
  await page.getByRole('textbox', { name: 'Document content', exact: true }).fill('Changed text');
  await expect(page.getByText('All changes saved', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Version history', exact: true }).click();
  await page.getByRole('button', { name: /First draft/ }).click();
  await expect(page.getByRole('textbox', { name: 'Version preview', exact: true })).toContainText(
    'Original text',
  );
  await page.getByRole('button', { name: 'Restore this version' }).click();
  await page.getByRole('button', { name: 'Close version history' }).click();
  await expect(page.getByRole('textbox', { name: 'Document content', exact: true })).toContainText(
    'Original text',
  );
  await page.getByRole('button', { name: 'Version history', exact: true }).click();
  await expect(page.getByRole('button', { name: /Before restore/ })).toBeVisible();
});
test('another tab causes a non-destructive conflict and can be recovered as a copy', async ({
  page,
}) => {
  const doc = await create(page, 'Initial text');
  await page.request.put(`/api/documents/${doc.id}`, {
    data: { rev: 0, markdown: 'Other tab text' },
  });
  await page
    .getByRole('textbox', { name: 'Document content', exact: true })
    .fill('Local text to preserve');
  await expect(page.getByRole('button', { name: 'Save as a copy', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Save as a copy', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Document content', exact: true })).toContainText(
    'Local text to preserve',
  );
  await expect(page.getByRole('textbox', { name: 'Document title' })).toHaveValue(/recovered/);
  expect((await (await page.request.get(`/api/documents/${doc.id}`)).json()).markdown).toBe(
    'Other tab text',
  );
});
