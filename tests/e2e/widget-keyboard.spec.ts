// Keyboard use of the Inbox tabs and the answer choices.

import { sampleInbox } from './support/sample';
import { expect, test } from './support/stack';

for (const width of [390, 1280]) {
  test(`tabs have one stop, wrap with arrows, and label panels at ${width}`, { tag: ['@inbox'] }, async ({ page, world }) => {
    await page.setViewportSize({ width, height: 844 });
    await sampleInbox(world);
    await world.signIn(page);
    const inbox = page.getByRole('tab', { name: 'Inbox', exact: true });
    const replied = page.getByRole('tab', { name: 'Replied', exact: true });
    await expect(inbox).toHaveAttribute('tabindex', '0');
    await expect(replied).toHaveAttribute('tabindex', '-1');
    await inbox.focus();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('tabpanel')).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(inbox).toBeFocused();
    for (const [key, selected] of [['ArrowRight', replied], ['ArrowRight', inbox], ['ArrowLeft', replied], ['Home', inbox], ['End', replied]] as const) {
      await page.keyboard.press(key);
      await expect(selected).toBeFocused();
      await expect(selected).toHaveAttribute('aria-selected', 'true');
      const panel = page.getByRole('tabpanel');
      await expect(panel).toHaveAttribute('id', (await selected.getAttribute('aria-controls'))!);
      await expect(panel).toHaveAttribute('aria-labelledby', (await selected.getAttribute('id'))!);
      // Inactive tabs also reference a real, hidden panel.
      expect(await page.locator('[role=tab]').evaluateAll((tabs) => tabs.every((tab) => document.getElementById(tab.getAttribute('aria-controls')!) !== null))).toBe(true);
    }
    await page.keyboard.press('Tab');
    await expect(page.getByRole('tabpanel')).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(replied).toBeFocused();
    if (width === 390) {
      const panel = await page.getByRole('tabpanel').boundingBox();
      const tabs = await page.getByRole('tablist').boundingBox();
      expect(tabs!.y).toBeGreaterThanOrEqual(panel!.y + panel!.height - 1);
    }
  });

  test(`answer arrows select drafts, wrap and leave editors usable at ${width}`, { tag: ['@answer'] }, async ({ page, world }) => {
    await page.setViewportSize({ width, height: 844 });
    const sent = await (await world.agent()).send({ title: 'Keyboard choice', choices: [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' }] });
    await world.signIn(page);
    const answers: string[] = [];
    page.on('request', (r) => { if (r.method() === 'POST' && r.url().endsWith('/answer')) answers.push(r.url()); });
    await page.getByTestId('row').filter({ hasText: 'Keyboard choice' }).click();
    const group = page.getByRole('radiogroup', { name: 'Answer', exact: true });
    const radios = group.getByRole('radio');
    await expect(radios).toHaveText(['Yes', 'No', 'Other', 'No comment']);
    const count = await radios.count();
    await expect(radios.first()).toHaveAttribute('tabindex', '0');
    await radios.first().focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await expect(radios.first()).toBeFocused();
    for (const key of ['ArrowRight', 'ArrowDown', 'ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowLeft']) {
      const prior = await radios.evaluateAll((nodes) => nodes.indexOf(document.activeElement as HTMLElement));
      const next = (prior + (key === 'ArrowLeft' || key === 'ArrowUp' ? -1 : 1) + count) % count;
      await page.keyboard.press(key);
      await expect(radios.nth(next)).toBeFocused();
      await expect(radios.nth(next)).toHaveAttribute('aria-checked', 'true');
      await expect(group.locator('[role=radio][tabindex="0"]')).toHaveCount(1);
    }
    const textChoice = group.getByRole('radio', { name: 'Other', exact: true });
    await textChoice.focus();
    await page.keyboard.press('Space');
    await expect(textChoice).toBeFocused();
    await expect(textChoice).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('Tab');
    const editor = page.getByRole('textbox', { name: 'Other', exact: true });
    await expect(editor).toBeFocused();
    await editor.fill('Draft');
    await page.keyboard.press('ArrowLeft');
    await expect(textChoice).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('Shift+Tab');
    await expect(textChoice).toBeFocused();
    await radios.first().focus();
    await page.keyboard.press('ArrowLeft');
    await expect(radios.last()).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(radios.first()).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('textbox', { name: 'Add a note', exact: true })).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(radios.first()).toBeFocused();
    await page.keyboard.press('Space');
    // Choosing with the keyboard drafts; only the send button answers.
    expect(answers).toEqual([]);
    await expect(page.getByRole('button', { name: 'Send answer' })).toBeEnabled();
    await page.getByRole('button', { name: 'Send answer' }).click();
    await expect(page.getByTestId('answered')).toContainText('Yes');
    await expect.poll(async () => (await sent.by.message(sent)).terminal?.outcome).toMatchObject({ kind: 'choice', id: 'yes' });
    expect(answers).toHaveLength(1);
  });
}
