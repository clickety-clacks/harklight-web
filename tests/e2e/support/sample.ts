// The sample inbox the browser tests read, sent through a real agent: the same
// messages the fake Server starts with (dev/fixture.mjs), as far as an agent
// can send them. The Server stamps the times, so everything is from today.

import { formFixture } from '../../../dev/fixture.mjs';
import type { Sent, World } from './stack';

export interface Sample {
  repair: Sent;
  cover: Sent;
  card: Sent;
  survey: Sent;
  quarterly: Sent;
  week: Sent;
  lisbon: Sent;
  deploy: Sent;
}

export const LISBON = 'Which hotel should I book for Lisbon?';

export async function sampleInbox(world: World): Promise<Sample> {
  const agent = await world.agent('Office laptop');
  const phone = await world.device();
  const form = async (m: ReturnType<typeof formFixture>[number]) =>
    agent.send({
      from: m.message.display_name,
      title: m.message.title,
      body: m.message.body,
      answerUi: m.message.answer_ui,
      files: m.files?.map((f) => ({ name: f.name, bytes: Buffer.from(f.fixtureBytesBase64, 'base64') })),
    });
  const [repairForm, coverForm] = formFixture(Date.now());

  // Sent oldest first: arrival order is what the inbox sorts by within a level.
  const repair = await form(repairForm);
  const cover = await form(coverForm);
  const card = await (await world.agent('Build server')).send({
    from: 'Finance agent', type: 'fyi', kind: 'blocker',
    title: 'The hosting card expires next month',
    body: 'Renewals after December 1 will fail unless the card is replaced.',
  });
  const survey = await agent.send({
    from: 'Research agent', title: 'Approve the survey questions?',
    body: 'Fourteen questions, about six minutes to complete.',
    choices: [{ id: 'approve', label: 'Approve' }, { id: 'revise', label: 'Ask for changes' }],
  });
  const quarterly = await agent.send({
    from: 'Build agent', type: 'fyi', kind: 'success',
    title: 'Quarterly report is ready',
    body: 'All twelve sections are written and the figures match the ledger.',
  });
  const week = await agent.send({
    from: 'Calendar agent', type: 'fyi',
    title: 'Your week ahead',
    body: 'Nine meetings, two of them moved. Thursday afternoon is free.',
  });
  await phone.answer(week, { choice: 'seen' });
  const lisbon = await agent.send({
    from: 'Research agent', title: LISBON,
    body: 'Two rooms are still free for the conference dates. Both can be cancelled until Friday.',
    choices: [{ id: 'avenida', label: 'Hotel Avenida' }, { id: 'plaza', label: 'Lisboa Plaza' }],
    defaultChoice: 'avenida',
  });
  await agent.reply(lisbon, 'I can hold either room until 6 PM today.');
  await phone.chat(lisbon, 'Does the Avenida have a desk in the room?');
  await agent.take(lisbon);
  await agent.reply(lisbon, 'Yes. Every room has a desk and wired internet.');
  // The agent named itself after its connection: the label shows once.
  const deploy = await (await world.agent('deploy agent ')).send({
    from: 'Deploy agent', kind: 'blocker', importance: 'now',
    title: 'Production deploy failed',
    body: 'The 9:30 release stopped at the database step. Nothing was changed. I need a decision before I retry.',
    choices: [{ id: 'retry', label: 'Retry the release' }, { id: 'hold', label: 'Hold until tomorrow' }],
  });
  return { repair, cover, card, survey, quarterly, week, lisbon, deploy };
}
