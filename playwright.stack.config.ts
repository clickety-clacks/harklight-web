import { defineConfig, devices } from '@playwright/test';
import { readStack, webOrigin } from './tests/e2e/support/stack';

// The suite against a real Server, started by the stack fixture. Run it with
// e2e/run, which names the stack, the fixture and the agent. One worker: the
// tests share one Server, and enrolling a person restarts it.
export default defineConfig({
  testDir: 'tests/e2e',
  // A Hosted stack runs the first-agent journeys; a Server stack runs the rest.
  ...(readStack().hosted ? { testMatch: 'first-agent.spec.ts' } : { testIgnore: 'first-agent.spec.ts' }),
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  timeout: 90_000,
  // The Server's certificate is signed by the stack's own authority.
  use: { baseURL: webOrigin(), ignoreHTTPSErrors: true, trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
