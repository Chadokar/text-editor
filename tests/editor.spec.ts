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
  await page.goto(`/?document=${doc.id}`);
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
  await page.getByRole('button', { name: '3 columns, 3 rows', exact: true }).click();
  await expect(content.locator('table')).toHaveCount(1);
  await content.locator('th').first().click();
  await page.getByRole('button', { name: 'Add row', exact: true }).click();
  await page.getByRole('button', { name: 'Add column', exact: true }).click();
  await expect(content.locator('tr')).toHaveCount(4);
  await expect(content.locator('tr').first().locator('th,td')).toHaveCount(4);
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
test('ellipse, arrow, blur, text and cropped image versions stay editable after restore', async ({
  page,
}) => {
  const response = await page.request.post('/api/assets', {
    headers: { 'Content-Type': 'application/octet-stream' },
    data: await readFile(imagePath),
  });
  const asset = (await response.json()) as Asset;
  const doc = await create(page, `# Image history\n\n![settings](/assets/${asset.id})`);
  await page.getByRole('button', { name: 'Edit image:', exact: false }).click();
  for (const [index, tool] of ['Ellipse', 'Arrow', 'Blur'].entries()) {
    await page.getByRole('button', { name: tool, exact: true }).click();
    await drag(
      page,
      '.image-overlay',
      [0.12 + index * 0.2, 0.15],
      [0.25 + index * 0.2, tool === 'Arrow' ? 0.15 : 0.35],
    );
    await expect(page.getByRole('button', { name: 'Select', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  }
  await page.getByRole('button', { name: 'Text', exact: true }).click();
  const box = (await page.locator('.image-overlay').boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.2, box.y + box.height * 0.5);
  await page.getByRole('textbox', { name: 'Annotation text', exact: true }).fill('Editable label');
  await page.getByRole('textbox', { name: 'Annotation text', exact: true }).press('Control+Enter');
  await page.getByRole('button', { name: 'Crop', exact: true }).click();
  await drag(page, '.image-overlay', [0.05, 0.05], [0.9, 0.9]);
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect
    .poll(
      async () =>
        (await (await page.request.get(`/api/assets/${asset.id}`)).json()).edits.annotations.length,
    )
    .toBe(4);
  await page.getByRole('button', { name: 'Version history', exact: true }).click();
  await page.getByRole('textbox', { name: 'Version label' }).fill('All image tools');
  await page.getByRole('button', { name: 'Save version', exact: true }).click();
  await expect(page.getByRole('button', { name: /All image tools/ })).toBeVisible();
  await page.getByRole('button', { name: 'Close version history' }).click();
  const current = (await (await page.request.get(`/api/assets/${asset.id}`)).json()) as Asset;
  await page.request.put(`/api/assets/${asset.id}/edits`, {
    data: { edits_rev: current.edits_rev, edits: { version: 1, crop: null, annotations: [] } },
  });
  await page.reload();
  await expect(page.locator('[data-annotation]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Version history', exact: true }).click();
  await page.getByRole('button', { name: /All image tools/ }).click();
  await expect(page.locator('.version-preview [data-annotation]')).toHaveCount(4);
  await page.getByRole('button', { name: 'Restore this version' }).click();
  await page
    .getByRole('dialog', { name: 'Restore this version?' })
    .getByRole('button', { name: 'Restore version', exact: true })
    .click();
  await expect(page.getByRole('textbox', { name: 'Version preview', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Close version history' }).click();
  await expect(page.locator('.editor-host [data-annotation]')).toHaveCount(4);
  const restored = (await (await page.request.get(`/api/assets/${asset.id}`)).json()) as Asset;
  expect(restored.edits.crop).not.toBeNull();
  expect(restored.edits.annotations.find((a) => a.type === 'text')?.lines).toEqual([
    'Editable label',
  ]);
  expect(
    (await (await page.request.get(`/api/documents/${doc.id}/versions`)).json()).some(
      (v: { label: string }) => v.label === 'Before restore',
    ),
  ).toBe(true);
  await page.getByRole('button', { name: 'Edit image:', exact: false }).click();
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await drag(page, '.image-overlay', [0.15, 0.2], [0.2, 0.25]);
  await page.getByRole('button', { name: 'Delete selection', exact: true }).click();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect
    .poll(
      async () =>
        (await (await page.request.get(`/api/assets/${asset.id}`)).json()).edits.annotations.length,
    )
    .toBe(3);
});
test('pasted image nodes clone their assets so edits stay independent', async ({ page }) => {
  const response = await page.request.post('/api/assets', {
    headers: { 'Content-Type': 'application/octet-stream' },
    data: await readFile(imagePath),
  });
  const asset = (await response.json()) as Asset;
  const doc = await create(page, `![settings](/assets/${asset.id})\n\nPaste below.`);
  await page
    .getByRole('textbox', { name: 'Document content', exact: true })
    .locator('p')
    .last()
    .click();
  await page.keyboard.press('Control+End');
  await page.evaluate((id) => {
    const data = new DataTransfer();
    data.setData('text/html', `<img src="/assets/${id}" alt="copy">`);
    document
      .querySelector('.document-content')!
      .dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
      );
  }, asset.id);
  await expect(page.locator('.document-image')).toHaveCount(2);
  await expect(page.getByText('All changes saved', { exact: true })).toBeVisible();
  const saved = (await (
    await page.request.get(`/api/documents/${doc.id}`)
  ).json()) as DocumentRecord;
  const ids = [...saved.markdown.matchAll(/\/assets\/([\w-]+)/g)].map((match) => match[1]);
  expect(ids).toHaveLength(2);
  expect(ids[0]).not.toBe(ids[1]);
  await page.request.put(`/api/assets/${ids[1]}/edits`, {
    data: {
      edits_rev: 0,
      edits: { version: 1, crop: { x: 0, y: 0, w: 0.5, h: 0.5 }, annotations: [] },
    },
  });
  expect((await (await page.request.get(`/api/assets/${ids[0]}`)).json()).edits.crop).toBeNull();
});
test('imports a document folder with its images and handles missing images', async ({ page }) => {
  await create(page);
  await page.getByRole('button', { name: 'Import document', exact: true }).click();
  await page
    .getByLabel('Import document folder', { exact: true })
    .setInputFiles(resolve('fixtures/samples/01-sso-onboarding-guide'));
  const dialog = page.getByRole('dialog', { name: 'Import a Markdown document' });
  await expect(dialog.getByText('3 of 3 images found')).toBeVisible();
  await dialog.getByRole('button', { name: 'Import document', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Document title' })).toHaveValue(
    'Setting Up SAML 2.0 SSO & Role Permissions',
  );
  await expect(page.locator('.document-image')).toHaveCount(3);
  await create(page, '![Unavailable](/assets/does-not-exist)');
  await expect(page.locator('.image-placeholder')).toContainText('Unavailable');
  await page.getByRole('button', { name: 'Remove image', exact: true }).click();
  await expect(page.locator('.document-image')).toHaveCount(0);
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
  await expect(page.getByRole('button', { name: 'Select', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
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
  await expect(page.getByText('Creating PDF. You can keep writing.')).toBeVisible();
  const panel = page.getByRole('region', { name: 'PDF exports' });
  await expect(panel).toHaveCount(0);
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
  await expect(page.getByText('All changes saved', { exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Show exports', exact: true }).click();
  await expect(
    panel.getByRole('link', { name: /^Download "Browser test document"/ }),
  ).toBeVisible();
  await content.locator('p').first().click();
  await expect(panel).toHaveCount(0);
  const saved = (await (
    await page.request.get(`/api/documents/${doc.id}`)
  ).json()) as DocumentRecord;
  const id = saved.markdown.match(/\/assets\/([\w-]+)/)![1],
    asset = (await (await page.request.get(`/api/assets/${id}`)).json()) as Asset;
  expect(asset.edits.crop).not.toBeNull();
  expect(asset.edits.annotations).toHaveLength(1);
});
test('edits an existing link label and URL and removes its mark', async ({ page }) => {
  await create(page, 'Read the [original guide](https://example.com/old) today.');
  await page.locator('.document-content a').click();
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('textbox', { name: 'Display text', exact: true })).toHaveValue(
    'original guide',
  );
  await page.getByRole('textbox', { name: 'Display text', exact: true }).fill('updated guide');
  await page
    .getByRole('textbox', { name: 'Link URL', exact: true })
    .fill('https://example.com/new');
  await page.getByRole('button', { name: 'Apply link', exact: true }).click();
  await expect(page.locator('.document-content a')).toHaveText('updated guide');
  await expect(page.locator('.document-content a')).toHaveAttribute(
    'href',
    'https://example.com/new',
  );
  await page.locator('.document-content a').click();
  await page.keyboard.press('Control+k');
  await page.getByRole('button', { name: 'Remove link', exact: true }).click();
  await expect(page.locator('.document-content a')).toHaveCount(0);
  await expect(page.locator('.document-content')).toContainText('updated guide');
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
  await page
    .getByRole('dialog', { name: 'Restore this version?' })
    .getByRole('button', { name: 'Restore version', exact: true })
    .click();
  await expect(page.getByRole('textbox', { name: 'Version preview', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Close version history' }).click();
  await expect(page.getByRole('textbox', { name: 'Document content', exact: true })).toContainText(
    'Original text',
  );
  await page.getByRole('button', { name: 'Version history', exact: true }).click();
  await expect(page.getByRole('button', { name: /Before restore/ })).toBeVisible();
});

test('the original is kept automatically and its preview opens at the first difference', async ({
  page,
}) => {
  const doc = await create(
    page,
    Array.from({ length: 60 }, (_, index) => `Paragraph ${index + 1}`).join('\n\n'),
  );
  await page.getByText('Paragraph 55', { exact: true }).click();
  await page.keyboard.type(' edited');
  await expect
    .poll(async () => (await (await page.request.get(`/api/documents/${doc.id}`)).json()).markdown)
    .toContain('Paragraph 55 edited');
  await page.getByRole('button', { name: 'Version history', exact: true }).click();
  await page.getByRole('button', { name: /Original document/ }).click();
  await expect(page.locator('.version-preview .version-changed')).toHaveText('Paragraph 55');
  await expect(page.locator('.version-preview .version-changed')).toBeInViewport();
});
test('a new heading names the document until it is renamed', async ({ page }) => {
  await create(page);
  await page.getByRole('button', { name: 'New document', exact: true }).click();
  const content = page.getByRole('textbox', { name: 'Document content', exact: true });
  const title = page.getByRole('textbox', { name: 'Document title', exact: true });
  await expect(title).toHaveValue('Untitled document');
  await expect(content).toBeFocused();
  await expect(content.locator('h1')).toHaveAttribute('data-placeholder', 'Untitled');
  await page.keyboard.type('A linked heading');
  await expect(title).toHaveValue('A linked heading');
  await title.fill('Independent name');
  await title.press('Enter');
  await expect(content).toBeFocused();
  await expect(content.locator('h1')).toHaveText('A linked heading');
  await page.keyboard.type(' updated');
  await expect(content.locator('h1')).toHaveText('A linked heading updated');
  await expect(title).toHaveValue('Independent name');
  await expect(page.getByText('All changes saved', { exact: true })).toBeVisible();
  const id = new URL(page.url()).searchParams.get('document');
  const saved = (await (await page.request.get(`/api/documents/${id}`)).json()) as DocumentRecord;
  expect(saved.markdown.trim()).toBe('# A linked heading updated');
});

test('offline edits sync automatically when the server can be reached', async ({ page }) => {
  const doc = await create(page, 'Initial text');
  const url = `**/api/documents/${doc.id}`;
  await page.route(url, (route) =>
    route.request().method() === 'PUT' ? route.abort() : route.continue(),
  );
  const content = page.getByRole('textbox', { name: 'Document content', exact: true });
  await content.fill('Text written offline');
  await expect(page.getByRole('status').filter({ hasText: /^Offline$/ })).toBeVisible();
  await content.press('End');
  await page.keyboard.type(' and kept locally');
  await page.unroute(url);
  await expect(page.getByText('All changes saved', { exact: true })).toBeVisible();
  await page.reload();
  await expect(content).toHaveText('Text written offline and kept locally');
});

test('format toolbar reflects marks and toggles list types', async ({ page }) => {
  await create(page, 'List text');
  const content = page.getByRole('textbox', { name: 'Document content', exact: true });
  const bold = page.getByRole('button', { name: 'Bold', exact: true });
  const bullets = page.getByRole('button', { name: 'Bullet list', exact: true });
  const numbers = page.getByRole('button', { name: 'Numbered list', exact: true });
  await content.click();
  await content.press('Home');
  await bold.click();
  await expect(bold).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.type('Bold ');
  await expect(content.locator('strong')).toHaveText('Bold ');
  await bullets.click();
  await expect(bullets).toHaveAttribute('aria-pressed', 'true');
  await expect(content.locator('ul')).toHaveCount(1);
  await numbers.click();
  await expect(bullets).toHaveAttribute('aria-pressed', 'false');
  await expect(numbers).toHaveAttribute('aria-pressed', 'true');
  await expect(content.locator('ol')).toHaveCount(1);
  await numbers.click();
  await expect(numbers).toHaveAttribute('aria-pressed', 'false');
  await expect(content.locator('ol, ul')).toHaveCount(0);
  await expect(content).toContainText('Bold List text');
});

test('use the other version replaces a conflicting draft after confirmation', async ({ page }) => {
  const doc = await create(page, 'Initial text');
  await page.request.put(`/api/documents/${doc.id}`, {
    data: { rev: doc.rev, markdown: 'Server version' },
  });
  const content = page.getByRole('textbox', { name: 'Document content', exact: true });
  await content.fill('Unsaved local text');
  await page.getByRole('button', { name: 'Use the other version', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Use the other version?' });
  await expect(dialog).toContainText('Your unsaved edits will be discarded');
  await dialog.getByRole('button', { name: 'Use the other version', exact: true }).click();
  await expect(content).toHaveText('Server version');
  await page.reload();
  await expect(content).toHaveText('Server version');
});

test('opening and closing an image keeps the window scroll and document selection', async ({
  page,
}) => {
  const uploaded = await page.request.post('/api/assets', {
    headers: { 'Content-Type': 'application/octet-stream' },
    data: await readFile(imagePath),
  });
  const asset = (await uploaded.json()) as Asset;
  const paragraphs = Array.from({ length: 35 }, (_, index) => `Paragraph ${index + 1}`).join(
    '\n\n',
  );
  await create(page, `${paragraphs}\n\n![settings](/assets/${asset.id})\n\n${paragraphs}`);
  const image = page.getByRole('button', { name: 'Edit image: settings', exact: true });
  await image.evaluate((element) => {
    window.scrollTo(0, window.scrollY + element.getBoundingClientRect().top - 240);
  });
  const paragraph = page.locator('.editor-host p').nth(34);
  await paragraph.click();
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+ArrowRight');
  const before = await page.evaluate(() => ({
    scroll: window.scrollY,
    selection: window.getSelection()?.toString(),
  }));
  expect(before.scroll).toBeGreaterThan(0);
  expect(before.selection).toBe('P');
  await image.click({ position: { x: 40, y: 40 } });
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(() => ({
        scroll: window.scrollY,
        selection: window.getSelection()?.toString(),
      })),
    )
    .toEqual(before);
});

test('a failed upload stays in place and retries in the chosen file order', async ({ page }) => {
  const doc = await create(page, 'Image goes below');
  let uploads = 0;
  await page.route('**/api/assets', (route) =>
    ++uploads === 1
      ? route.fulfill({ status: 503, json: { error: 'Image service unavailable.' } })
      : route.continue(),
  );
  const content = page.getByRole('textbox', { name: 'Document content', exact: true });
  await content.press('Control+End');
  const buffer = await readFile(imagePath);
  await page.getByLabel('Upload images', { exact: true }).setInputFiles([
    { name: 'workspace-security-settings.png', mimeType: 'image/png', buffer },
    { name: 'second-image.png', mimeType: 'image/png', buffer },
  ]);
  const card = page.locator('.upload-card').filter({ hasText: 'workspace-security-settings.png' });
  await expect(card).toContainText('Image service unavailable.');
  await expect(card).toContainText('workspace-security-settings.png');
  await expect(
    page.getByRole('button', { name: 'Edit image: second image', exact: true }),
  ).toBeVisible();
  await page.unroute('**/api/assets');
  await card.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Edit image: workspace security settings' }),
  ).toBeVisible();
  await expect(page.locator('.upload-card')).toHaveCount(0);
  await expect(page.getByText('All changes saved', { exact: true })).toBeVisible();
  const saved = (await (
    await page.request.get(`/api/documents/${doc.id}`)
  ).json()) as DocumentRecord;
  expect(saved.markdown).toMatch(/^Image goes below\s+!\[/);
  expect([...saved.markdown.matchAll(/!\[([^\]]+)\]/g)].map((match) => match[1])).toEqual([
    'workspace security settings',
    'second image',
  ]);
});

test('library search, inline rename and keyboard menu', async ({ page }) => {
  await create(page);
  const title = page.getByRole('textbox', { name: 'Document title', exact: true });
  const uniqueName = `Browser test document ${Date.now()}`;
  await title.fill(uniqueName);
  await expect(page.getByText('All changes saved', { exact: true })).toBeVisible();
  const library = page.getByRole('complementary', { name: 'Document library' });
  const search = library.getByRole('textbox', { name: 'Search documents' });
  await page.locator('.library-brand').focus();
  await page.keyboard.press('/');
  await expect(search).toBeFocused();
  await search.fill(`document browser ${uniqueName.split(' ').at(-1)}`);
  const selected = library.locator('[aria-current="page"]');
  await expect(selected.locator('mark')).toHaveText([
    'Browser',
    'document',
    uniqueName.split(' ').at(-1)!,
  ]);
  await search.press('ArrowDown');
  await expect(
    library.getByRole('button', { name: /Browser test document/ }).first(),
  ).toBeFocused();
  await page.keyboard.press('F2');
  const rename = library.getByRole('textbox', { name: 'Document name' });
  await rename.fill('Library keyboard test');
  await rename.press('Enter');
  await expect(page.getByRole('textbox', { name: 'Document title' })).toHaveValue(
    'Library keyboard test',
  );
  await search.press('Escape');
  const actions = library.getByRole('button', { name: 'Actions for Library keyboard test' });
  await actions.press('ArrowDown');
  await expect(library.getByRole('menuitem', { name: /Rename/ })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(library.getByRole('menuitem', { name: 'Duplicate' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(actions).toBeFocused();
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

test('a crop handle dragged onto the opposite corner cannot hide the image', async ({ page }) => {
  const response = await page.request.post('/api/assets', {
    headers: { 'Content-Type': 'application/octet-stream' },
    data: await readFile(imagePath),
  });
  const asset = (await response.json()) as Asset;
  await create(page, `![settings](/assets/${asset.id})`);
  await page.getByRole('button', { name: 'Edit image:', exact: false }).click();
  await page.getByRole('button', { name: 'Crop', exact: true }).click();
  await drag(page, '.image-overlay', [0.1, 0.1], [0.8, 0.8]);
  await drag(page, '.image-overlay', [0.1, 0.1], [0.8, 0.8]);
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect
    .poll(async () => {
      const { edits } = (await (await page.request.get(`/api/assets/${asset.id}`)).json()) as Asset;
      return edits.crop && Math.min(edits.crop.w, edits.crop.h) > 0.02;
    })
    .toBe(true);
});

test('annotation colors are chosen in the page without losing text being typed', async ({
  page,
}) => {
  const response = await page.request.post('/api/assets', {
    headers: { 'Content-Type': 'application/octet-stream' },
    data: await readFile(imagePath),
  });
  const asset = (await response.json()) as Asset;
  await create(page, `# Colors\n\n![settings](/assets/${asset.id})`);
  await page.getByRole('button', { name: 'Edit image:', exact: false }).click();
  await page.getByRole('button', { name: 'Text', exact: true }).click();
  const canvas = (await page.locator('.image-overlay').boundingBox())!;
  await page.mouse.click(canvas.x + canvas.width * 0.3, canvas.y + canvas.height * 0.3);
  const input = page.getByRole('textbox', { name: 'Annotation text' });
  await expect(input).toBeFocused();
  await page.getByRole('radio', { name: 'Blue', exact: true }).click();
  await page.getByRole('button', { name: 'Large text', exact: true }).click();
  await expect(input).toBeFocused();
  await expect(input).toHaveCSS('color', 'rgb(29, 95, 209)');

  const picker = page.getByRole('button', { name: 'Custom color', exact: true });
  await picker.click();
  const hex = page.getByRole('textbox', { name: 'Hex' });
  await hex.fill('#0a7');
  await hex.press('Enter');
  await expect(input).toHaveCSS('color', 'rgb(0, 170, 119)');
  await page.keyboard.press('Escape');
  await expect(hex).toBeHidden();
  await expect(input).toBeFocused();
  await page.keyboard.type('Note');
  await page.keyboard.press('Control+Enter');
  const label = page.locator('[data-annotation]');
  await expect(label).toHaveAttribute('fill', '#00aa77');
  // The drawn text must fill the width it was measured with, whatever the zoom.
  const widths = await label.evaluate((node: SVGTextElement) => {
    const context = document.createElement('canvas').getContext('2d')!;
    context.font = `${node.getAttribute('font-size')}px Studio`;
    return [node.getComputedTextLength(), context.measureText(node.textContent!).width];
  });
  expect(Math.abs(widths[0] / widths[1] - 1)).toBeLessThan(0.01);

  // A drag previews every step and is undone as one change.
  await picker.click();
  await drag(page, '.color-area', [0.2, 0.2], [0.9, 0.1]);
  await expect(label).not.toHaveAttribute('fill', '#00aa77');
  await page.keyboard.press('Escape');
  await expect(label).not.toHaveAttribute('fill', '#00aa77');
  await page.getByRole('button', { name: 'Undo image edit' }).click();
  await expect(label).toHaveAttribute('fill', '#00aa77');
  const placed = (await label.boundingBox())!;
  await page.mouse.click(placed.x + placed.width / 2, placed.y + placed.height / 2);
  await picker.click();
  await expect(page.getByRole('button', { name: 'Recent color #00AA77' })).toBeVisible();
});

async function uploadImage(page: Page): Promise<Asset> {
  const response = await page.request.post('/api/assets', {
    headers: { 'Content-Type': 'application/octet-stream' },
    data: await readFile(imagePath),
  });
  return response.json();
}
const savedMarkdown = async (page: Page, id: string) =>
  ((await (await page.request.get(`/api/documents/${id}`)).json()) as DocumentRecord).markdown;

test('annotation text being typed survives a reload and undoes as one step', async ({ page }) => {
  const asset = await uploadImage(page);
  await create(page, `![settings](/assets/${asset.id})`);
  const image = page.getByRole('button', { name: 'Edit image: settings', exact: true });
  const input = page.getByRole('textbox', { name: 'Annotation text', exact: true });
  await image.click();
  await page.getByRole('button', { name: 'Text', exact: true }).click();
  await page.locator('.image-overlay').click({ position: { x: 200, y: 120 } });
  await input.pressSequentially('Still typing');
  await page.reload();
  await expect(page.locator('[data-annotation]')).toHaveText('Still typing');
  await image.click();
  await page.locator('.image-overlay').dblclick({ position: { x: 210, y: 125 } });
  await expect(input).toHaveValue('Still typing');
  await input.pressSequentially(' more');
  await input.press('Control+Enter');
  await expect(page.locator('[data-annotation]').first()).toHaveText('Still typing more');
  await page.getByRole('button', { name: 'Undo image edit', exact: true }).click();
  await expect(page.locator('[data-annotation]').first()).toHaveText('Still typing');
  await expect(page.getByRole('button', { name: 'Undo image edit', exact: true })).toBeDisabled();
});

test('reopening a document shows image edits saved elsewhere', async ({ page }) => {
  const asset = await uploadImage(page);
  const other = (await (
    await page.request.post('/api/documents', {
      data: { title: 'Another open document', markdown: 'Elsewhere' },
    })
  ).json()) as DocumentRecord;
  await create(page, `![settings](/assets/${asset.id})`);
  const image = page.locator('.document-content .screenshot-render svg');
  const full = await image.getAttribute('viewBox');
  await page.request.put(`/api/assets/${asset.id}/edits`, {
    data: {
      edits_rev: 0,
      edits: { version: 1, crop: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 }, annotations: [] },
    },
  });
  const link = (title: string) => page.locator('.document-link').filter({ hasText: title }).first();
  await link(other.title).click();
  await expect(page.locator('.document-content')).toHaveText('Elsewhere');
  await link('Browser test document').click();
  await expect(image).toBeVisible();
  await expect(image).not.toHaveAttribute('viewBox', full!);
});

const documentContent = (page: Page) =>
  page.getByRole('textbox', { name: 'Document content', exact: true });
/** Waits for the single inserted image and returns the saved Markdown with it shown as IMAGE. */
async function withImage(page: Page, id: string) {
  await expect(documentContent(page).locator('figure')).toHaveCount(1);
  await expect.poll(() => savedMarkdown(page, id)).toContain('![');
  return (await savedMarkdown(page, id)).trim().replace(/!\[[^\]]*\]\([^)]*\)/, 'IMAGE');
}

test('uploaded images go in at the cursor', async ({ page }) => {
  const content = documentContent(page);
  const upload = () => page.getByLabel('Upload images', { exact: true }).setInputFiles(imagePath);

  let doc = await create(page, 'Before after');
  await content.press('Control+Home');
  for (let i = 0; i < 7; i++) await content.press('ArrowRight');
  await upload();
  expect(await withImage(page, doc.id)).toMatch(/^Before\s+IMAGE\s+after$/);

  doc = await create(page, 'Start here');
  await content.press('Control+Home');
  await upload();
  expect(await withImage(page, doc.id)).toMatch(/^IMAGE\s+Start here$/);

  doc = await create(page, '| A | B |\n| --- | --- |\n| one | two |');
  await content.getByText('one', { exact: true }).click();
  await upload();
  expect(await withImage(page, doc.id)).toMatch(/\| one \| two \|\s+IMAGE$/);
});

test('pasting images replaces the selected text', async ({ page }) => {
  const asset = await uploadImage(page);
  const content = documentContent(page);
  const bytes = [...(await readFile(imagePath))];
  const paste = (html?: string) =>
    content.evaluate(
      (element, { html, bytes }) => {
        const clipboardData = new DataTransfer();
        if (html) clipboardData.setData('text/html', html);
        else
          clipboardData.items.add(
            new File([new Uint8Array(bytes)], 'shot.png', { type: 'image/png' }),
          );
        element.dispatchEvent(
          new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
        );
      },
      { html, bytes },
    );

  let doc = await create(page, 'REPLACE ME');
  await content.press('Control+a');
  await paste();
  expect(await withImage(page, doc.id)).toBe('IMAGE');

  doc = await create(page, 'Keep REPLACE\n\nME end');
  await content.press('Control+Home');
  for (let i = 0; i < 5; i++) await content.press('ArrowRight');
  for (let i = 0; i < 10; i++) await content.press('Shift+ArrowRight');
  await paste(`<p>PASTED</p><img src="/assets/${asset.id}" alt="copy">`);
  expect(await withImage(page, doc.id)).toMatch(/^Keep PASTED\s+IMAGE\s+end$/);
});

test('Shift+Enter starts a new line in the same paragraph', async ({ page }) => {
  const doc = await create(page, 'First\n\n- Item');
  const content = documentContent(page);
  await content.getByText('First', { exact: true }).click();
  await page.keyboard.press('End');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('second');
  await content.getByText('Item', { exact: true }).click();
  await page.keyboard.press('End');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('more');
  await expect.poll(() => savedMarkdown(page, doc.id)).toContain('more');
  await page.reload();
  await expect(content.locator('p').first()).toHaveText(/^First\s*second$/);
  await expect(content.locator('li')).toHaveText(/^Item\s*more$/);
  await expect(content.locator('p br:not(.ProseMirror-trailingBreak)')).toHaveCount(2);
});

test('splitting a sentence and typing keeps the space between words', async ({ page }) => {
  const content = documentContent(page);
  for (const [key, expected] of [
    ['Enter', 'One\n\ntyped two'],
    ['Shift+Enter', 'One\\\ntyped two'],
  ]) {
    const doc = await create(page, 'One two');
    await content.getByText('One two', { exact: true }).click();
    // ProseMirror restores its selection 20 ms after focus, which can undo instant key presses.
    await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 50)));
    await page.keyboard.press('Home');
    for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
    await page.keyboard.press(key);
    await page.keyboard.type('typed');
    await expect.poll(async () => (await savedMarkdown(page, doc.id)).trim()).toBe(expected);
  }
});

test('inserted blocks never split text and code language is picked from a menu', async ({
  page,
}) => {
  await create(page, 'See the [full guide](https://example.com) first.\n\n```js\nrun()\n```');
  const content = page.getByRole('textbox', { name: 'Document content', exact: true });
  await content.locator('a').click();
  await page.getByRole('button', { name: 'Insert table', exact: true }).click();
  await page.getByRole('button', { name: '2 columns, 4 rows', exact: true }).click();
  await expect(content.locator('p').first()).toHaveText('See the full guide first.');
  await expect(content.locator('a')).toHaveCount(1);
  await expect(content.locator('tr')).toHaveCount(4);
  await page.keyboard.type('Owner');
  await expect(content.locator('th').first()).toHaveText('Owner');

  await content.locator('a').click();
  await page.getByRole('button', { name: 'Divider', exact: true }).click();
  await expect(content.locator('p').first()).toHaveText('See the full guide first.');
  await expect(content.locator('hr')).toHaveCount(1);

  await content.locator('pre code').click();
  const language = page.getByRole('button', { name: 'Code language' });
  await expect(language).toHaveText('js');
  await language.click();
  await page.getByRole('menuitemradio', { name: 'TypeScript', exact: true }).click();
  await expect(language).toHaveText('TypeScript');
  await expect(page.getByText('All changes saved', { exact: true })).toBeVisible();
  await page.reload();
  await content.locator('pre code').click();
  await expect(language).toHaveText('TypeScript');
});

test('reloading right after typing keeps the text without a false conflict', async ({ page }) => {
  await create(page, 'Start');
  const content = page.getByRole('textbox', { name: 'Document content', exact: true });
  await content.click();
  await page.keyboard.press('End');
  await page.keyboard.type(' and more');
  await page.reload();
  await expect(content).toHaveText('Start and more');
  await expect(page.getByText('All changes saved', { exact: true })).toBeVisible();
});
