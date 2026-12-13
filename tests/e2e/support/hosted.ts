// A Hosted stack: stack.json carries a `hosted` object, written by Hosted's
// layer over the shared fixture, and accounts are made the way a person makes
// one: an invitation, the signup page and the emailed code.

import type { Page } from '@playwright/test';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { expect, readStack } from './stack';

const exec = promisify(execFile);

async function hostedStack(verb: string, ...args: string[]): Promise<string> {
  const dir = process.env.HARKLIGHT_E2E_HOSTED_DIR;
  if (!dir) throw new Error('HARKLIGHT_E2E_HOSTED_DIR must name the Hosted checkout whose stack is running');
  const { stdout } = await exec(join(dir, 'e2e/stack/hosted-stack'), [verb, '--root', readStack().root, ...args]);
  return stdout.trim();
}

async function emailedCode(page: Page, email: string): Promise<string> {
  const { mail_url } = readStack().hosted!;
  let code: string | undefined;
  await expect
    .poll(async () => {
      const listing = await (await page.request.get(`${mail_url}/messages`)).json();
      const mail = (listing.messages ?? listing)
        .find((m: any) => String(m.to).includes(email) && m.subject === 'Your Harklight sign-in code');
      code = mail && (mail.text || mail.html.replace(/<[^>]+>/g, ' ')).match(/\b\d{8}\b/)?.[0];
      return code;
    }, { timeout: 30_000 })
    .toBeTruthy();
  return code!;
}

/** A new personal account, signed in on this page. Returns its address. */
export async function signUp(page: Page): Promise<string> {
  const email = `web-${randomBytes(5).toString('hex')}@e2e.example`;
  await page.goto(`/account/signup/?invite=${encodeURIComponent(await hostedStack('invite'))}`);
  await expect(page.getByRole('heading', { name: 'Create your account' })).toBeVisible();
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Your name').fill('Web Tester');
  // Newer Hosted signup forms also ask who the account is for, the country and
  // acceptance of the Terms; older ones do not.
  const justMe = page.getByLabel('Just me');
  if (await justMe.count()) await justMe.check();
  const country = page.getByLabel('Country');
  if (await country.count()) await country.selectOption('US');
  const terms = page.getByLabel('I accept the Terms');
  if (await terms.count()) await terms.check();
  await page.getByRole('button', { name: 'Email me a code' }).click();
  await page.getByLabel('Sign-in code').fill(await emailedCode(page, email));
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).not.toHaveURL(/signup|sign-in/);
  return email;
}

/** Connect a real agent to that account. */
export async function connectAgent(email: string): Promise<void> {
  await hostedStack('connect-agent', '--email', email, '--name', `web-${randomBytes(4).toString('hex')}`,
    '--agent', process.env.HARKLIGHT_E2E_AGENT!);
}
