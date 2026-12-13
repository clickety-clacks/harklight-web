# The web client against a real Server

`tests/e2e/` drives the built web client in Chromium against a real Harklight
Server, with a real `harklight-agent` doing the sending. `tests/fake/` holds the
cases that need conditions a real Server does not produce on demand (held or
failed sends, refusals, deployment settings, clocks); `npm run test:e2e` runs
those against `dev/fake-server.mjs`.

```
e2e/run --stack <stack.json> --select <areas|all> --out <dir>
```

The stack comes from the e2e stack fixture (`scripts/e2e-stack/` in
harklight-server). Start it with the bundle under test laid over the Server's:

```
npm ci && npm run build
stack up --root R --server-package <package> --web "$PWD/dist"
HARKLIGHT_E2E_STACK_TOOL=<path to stack> HARKLIGHT_E2E_AGENT=<path to harklight-agent> \
  e2e/run --stack R/stack.json --select all --out out
stack down --root R
```

| Variable | Meaning |
|---|---|
| `HARKLIGHT_E2E_STACK_TOOL` | The fixture's `stack` script |
| `HARKLIGHT_E2E_AGENT` | The `harklight-agent` the tests act with (default: one the stack already names) |
| `HARKLIGHT_E2E_WEB_VERSION` | The tag or commit of the bundle under test, for the report |
| `HARKLIGHT_E2E_SERVER` | Which Server in `stack.json` to test (default `main`) |
| `HARKLIGHT_E2E_SKIP_BROWSER_INSTALL` | Set it to skip installing Chromium, for a run by hand |
| `HARKLIGHT_E2E_FOCUS_URL_SHOW` | Set to `1` to include the real URL Show journey. Use a URL Show-capable Web bundle and Agent CLI, and enable URL Shows on the Server fixture. |

`e2e/run` installs Chromium and its system libraries, which needs root.

`tests/e2e/upgrade.spec.ts` holds the upgrade journeys of a release run's
version cells C (contract C2 in clickety-clacks/harklight-e2e). They run only
when the runner names the build to upgrade to: `HARKLIGHT_E2E_UPGRADE_WEB_DIST`
(the bundled Web replaced by the candidate in one browser profile) or
`HARKLIGHT_E2E_UPGRADE_SERVER_PACKAGE` (the previous Server upgraded to the
candidate). `e2e/run` leaves them out otherwise.

Each test enrols its own person, so it starts with an empty inbox. Enrolling a
person restarts the Server, so the suite runs one test at a time.

## On a Hosted stack

When `stack.json` has a `hosted` object (Hosted's layer over the fixture),
`e2e/run --select hosted-onboarding` runs `tests/e2e/first-agent.spec.ts`, and
only that; on a Server stack it is left out. `HARKLIGHT_E2E_HOSTED_DIR` names
the Hosted checkout that started the stack, for its `invite` and
`connect-agent` verbs, and `HARKLIGHT_E2E_AGENT` the agent to connect.
