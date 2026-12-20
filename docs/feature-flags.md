# Feature flags

Flags that hide unfinished features. See the feature-flag rules in
[AGENTS.md](../AGENTS.md). Add a row when you add a flag, update it when its
default or its production state changes, and delete the row in the pull request
that removes the flag.

Flags live in `src/config.ts`. The deployment overrides them with
`/app/config.json` (`docs/deploy.md`).

The owner of every flag below is the web client delivery owner, accountable to
the Web product owner.

| Flag | Purpose | Owner | Work item | Default | In production | Remove when |
| --- | --- | --- | --- | --- | --- | --- |
| `webClient` | Customers can use web messaging. Off shows the "coming soon" page, and no connection to the Server opens. | Web client delivery owner | `wi_cf6ed278` | off | on | Customers are switched on and the full live message checks pass on hosted. Delete the flag and the "coming soon" page. |
| `answerForms` | Draws custom answer forms. Off offers the plain Reply and No comment, and says the custom screen is not shown. | Web client delivery owner | `wi_cf6ed278` | off | on | Custom forms pass their live check on hosted with customers on. Delete the flag and the off path. |
| `attachments` | Chat files: attaching and uploading, and downloading files. Off sends text only and lists files without a download link. | Web client delivery owner | `wi_cf6ed278` | off | on | A live upload above 256 KB passes on hosted and files are on for customers. Delete the flag and the off path. |
| `inlineFiles` | Images and document cards placed in message and Chat text by `attachment:N` (N counts from one in that revision's or Chat entry's files), and Place in the chat composer. Needs `features.message_files` from the Server; placing also needs `attachments`. Off shows the text and file rows as before. | Web client delivery owner | `wi_e7494df5-8aaf-4c87-b57b-aad1edad963f` | off | off | The Server's part is live, the browser checks pass with the flag on, and the rollout is accepted. Delete the flag and off path. |
| `fyiInbox` | Groups FYIs into an Inbox summary and full list. | Web client delivery owner | `wi_ed1f7278` | on | on | The paired FYI rollout and browser verification pass. |
| `progressSeen` | The Progress page and its main-list entry, and Seen (the person viewed it; eye) kept apart from Acknowledged (the checkmark action agents are told about). Off keeps Progress in the FYI lists and today's single Seen. | Web client delivery owner | `wi_8e4984df` | off | on | The Server's Seen contract is live on hosted and self-hosted, and the browser checks pass with the flag on. Delete the flag and the off path. |
| `browserPush` | Lets signed-in people opt in to browser notifications for questions. | Web client delivery owner | `wi_2553af73-5bd1-49c2-b1b1-29f34b977907` | off | on | Server support and browser delivery are verified, and the rollout is accepted. |
| `waitingQuestions` | One page of ranked waiting questions with one Send for entered answers. | Web client delivery owner | `wi_22073c92-ac96-45c9-bba4-706d986852c3` | off | off | Mixed-agent browser and real isolated Server proof passes and the coordinated public launch enables it. Delete the flag and off path after acceptance. |
| `severalAccounts` | Several Hosted accounts signed in at once: the Accounts section in Settings, each tab on its own account, one notification switch for all. Off shows one account and names none. | Web client delivery owner | `wi_63476ce7-bb5a-433c-a8b8-196391b2ec42` | off | on | The Server's and Hosted's parts are live, the live checks pass with two accounts, and the rollout is accepted. Never turn it on before the Server keeps one notification registration per person and address, or on a self-hosted site. Delete the flag and off path. |

## The `#preview` tester switch

Opening the site with `#preview` enables the web client, custom answer forms,
attachments and the FYI Inbox in that browser. `#preview-off` restores the
deployment configuration. The `browserPush`, `waitingQuestions`, `severalAccounts` and `inlineFiles` flags are set by deployment
configuration, independently of preview.

- Owner: the web client delivery owner (`wi_cf6ed278`).
- Remove when: all flags above are removed, so there is nothing left to
  preview.
