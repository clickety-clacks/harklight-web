// Grouped questions, from a real agent's request to the answer that agent
// reads: each question with its own choices and Other, answered together.

import { expect, test } from './support/stack';

const title = 'Plan the offsite';

test('a grouped request is answered question by question and the agent gets one answer per question', { tag: ['@answer'] }, async ({ page, world }) => {
  const sent = await (await world.agent()).send({
    title,
    choiceGroups: [
      { id: 'day', question: 'Which day?', choices: [{ id: 'tue', label: 'Tuesday' }, { id: 'thu', label: 'Thursday' }] },
      { id: 'place', question: 'Where?', choices: [{ id: 'office', label: 'Office' }, { id: 'park', label: 'Park' }] },
    ],
  });
  await world.signIn(page);
  await page.getByTestId('row').filter({ hasText: title }).first().click();

  const group = (q: string) => page.getByRole('radiogroup', { name: q });
  const send = page.getByRole('button', { name: 'Send answer' });
  for (const q of ['Which day?', 'Where?']) await expect(group(q).getByRole('radio', { name: 'Other' })).toBeVisible();
  await expect(send).toBeDisabled();
  await group('Which day?').getByRole('radio', { name: 'Thursday' }).click();
  await expect(send).toBeDisabled();
  await group('Where?').getByRole('radio', { name: 'Other' }).click();
  await group('Where?').getByRole('textbox', { name: 'Other' }).fill('The library meeting room');
  await send.click();

  const answered = page.getByTestId('answered');
  await expect(answered).toContainText('Thursday');
  await expect(answered).toContainText('The library meeting room');
  await expect.poll(async () => (await sent.by.message(sent)).terminal?.outcome).toMatchObject({
    kind: 'groups',
    groups: [
      { id: 'day', answer: { kind: 'choice', id: 'thu', label: 'Thursday' } },
      { id: 'place', answer: { kind: 'reply', text: 'The library meeting room' } },
    ],
  });

  // After a reload the answered request still shows each question's answer.
  await page.reload();
  await page.getByRole('tab', { name: 'Replied', exact: true }).click();
  await page.getByTestId('row').filter({ hasText: title }).first().click();
  await expect(page.getByTestId('answered')).toContainText('Which day?');
  await expect(page.getByTestId('answered')).toContainText('The library meeting room');
});
