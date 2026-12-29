# JobNote

**English** · [简体中文](README.zh-CN.md) · [Quick start](#quick-start) · [Deadline timeline](docs/images/deadlines.svg) · [Import a spreadsheet](#import-an-existing-job-tracker)

**The test is due in 36 hours. Your offer expires in six.**

Applying to several companies at once? JobNote turns Tencent Exmail notices and spreadsheet rows into a local job application tracker. See which deadline comes first and open the original notice to check a change.

![Three fictional applications in JobNote. The offer expires in 6 hours, the written test is due in 36 hours and the interview starts in 68 hours.](docs/images/demo-pipeline.png)

<a id="set-up-jobnote"></a>

## Quick start

**Try three fictional deadlines first.** On Windows, paste this into QwenWork or another assistant with terminal access. The demo needs no mailbox or API key.

```text
Run the local demo from https://github.com/wind127/jobnote without reading my spreadsheet or mailbox, verify the three sample to-dos and return the demo URL and the task due first.
```

**Prefer your own data?** [Import a spreadsheet](#import-an-existing-job-tracker) without email, or [connect Tencent Exmail](#connect-your-mailbox-manually). Only authorize mailbox access if you want the assistant to read message bodies.

For a fresh install, use **Git and Node.js 22.13+** in PowerShell. If already installed, preserve `.env` and `data/` and run just the last command in the project folder.

```powershell
git clone https://github.com/wind127/jobnote.git
cd jobnote
npm ci
npm run demo
```

Open the [demo](http://127.0.0.1:3211) and select **待办事项** (To-dos). On first run, look for three tasks. **回复 Offer** (reply to the offer) is due first, in six hours. Stop with `Ctrl+C`. The demo builds the app and keeps its samples in `data/demo-v2/`, separate from your own tracker.

**Read the deadlines in Beijing time (UTC+8).** The dashboard uses Asia/Shanghai even if your computer is in another time zone. **仅日期** means the notice supplies a date without a clock time. Check the original notice before relying on a cutoff.

| To-do tab | Meaning |
| --- | --- |
| 待处理 | Pending, including tasks without a known deadline |
| 已逾期 | Overdue and still open |
| 已完成 | Marked as done. Undo to return the task to the appropriate open tab |

<details>
<summary>Set up an inbox and verify the first import</summary>

### Personal setup

1. Preserve existing `.env` and `data/` files. You can [import a spreadsheet](#import-an-existing-job-tracker) without setting up email or WeChat.
2. [Connect your mailbox](#connect-your-mailbox-manually). Run `doctor` to check dependencies and settings. Prompt the user to fill in missing values locally. Keep the authorization code out of chats, logs and the repository. Repeat the check after configuration.
3. After the user authorizes reading email, follow the [processing guide](docs/QWENWORK_TASK.md) for one manual run covering the last 30 days. Run `begin → batch / submit → ai-batch / ai-submit → finish`. **Verify locally first** that processing finished and the tracker shows jobs and to-dos. Report an empty inbox update accurately. If reading fails or someone must decide whether to skip a message, preserve the current state. Passing `doctor` alone doesn't verify a connection.
4. Return the project directory, URL, data location and restart command. Only enable [scheduled mail checks and private reminders via WeChat](#schedule-mail-checks-and-wechat-reminders) with the user's explicit permission. Report the verification status of each feature separately.

</details>

## Connect your mailbox manually

Stop the current service with `Ctrl+C`. If you skipped the demo, run the setup commands above through `npm ci`, then `npm run build`. In the project folder, create `.env` only if it is missing.

```powershell
if (-not (Test-Path -LiteralPath .env)) { Copy-Item -LiteralPath .env.example -Destination .env }
```

`npm ci` installs the mail dependencies. Enter `EXMAIL_ACCOUNT` (corporate email address) and `EXMAIL_AUTH_CODE` (client authorization code) only in the local `.env`. Run the commands below and confirm that `mail_dependencies_ready`, `mail_account_configured` and `mail_auth_configured` are all `true`. A default installation can show `skill_dir_configured: false`. Existing users can keep their [optional Skill directory](docs/QQEXMAIL_REFERENCE.md).

```powershell
node --env-file=.env dist/cli.js doctor
node --env-file=.env dist/cli.js serve
```

Open the [job tracker](http://127.0.0.1:3210). The web service itself never reads email. After authorizing access, use a separate terminal for the [first mailbox run](docs/QWENWORK_TASK.md) and verify the imported jobs and to-dos in the tracker before enabling reminders.

The default storage folder is `data/`. Use `JOBNOTE_DATA_DIR` and `JOBNOTE_PORT` to choose a persistent folder and port. Stop the service with Ctrl+C. To restart, run the last line again in the same directory.

## Import an existing job tracker

No mailbox, WeChat or `.env` file is required. With Git and Node.js 22.13+, run these commands in PowerShell. If you already ran the demo, stop it with `Ctrl+C` and run only the last command in the project folder. It honors an existing `.env` if present.

```powershell
git clone https://github.com/wind127/jobnote.git
cd jobnote
npm ci
npm run build
node --env-file-if-exists=.env dist/cli.js serve
```

1. If the terminal says `.env not found. Continuing without it.`, let it continue. Open [your tracker](http://127.0.0.1:3210) at the address printed in the terminal. A new tracker starts empty. Click **导入已有进度** (Import existing progress), paste tab-separated rows or upload a TXT or TSV file, then select **交给 AI 核对** (Queue for AI review).
2. This queues the rows locally. Before sharing any data with an assistant, authorize the review. The queue can include other pending records. In a second terminal in the project folder, have the assistant follow the [review format](docs/QWENWORK_TASK.md#ai-核对队列) for `ai-batch` and `ai-submit` only. Use `node --env-file-if-exists=.env dist/cli.js` as the command prefix for both.
3. Refresh to check roles, original notes and items waiting for more evidence. For a spreadsheet-only import, skip reading mail and sending reminders via WeChat.

![The three fictional demo deadlines. The offer from Qingyu expires in 6 hours, the Chengguang test is due in 36 hours and the first Muxu interview starts in 68 hours.](docs/images/deadlines.svg)

## What needs your attention?

- **Several emails about one role.** JobNote groups messages by company, role and application ID. An older acknowledgement leaves a newer appointment intact. Ambiguous matches stay on the AI review page.
- **Overlapping deadlines.** The to-do list separates pending, overdue and completed tasks. It flags deadlines within 24 or 48 hours. Search, mark a task complete or undo a change.
- **A spreadsheet you already use.** Paste the table or upload TXT or TSV files, then review the rows before adding them to your progress. On narrow screens, rows become cards. Each page keeps its own filters.

This is a **local, single-user prerelease**. It supports one Tencent Exmail inbox via [read-only IMAP](docs/QQEXMAIL_REFERENCE.md). QwenWork handles scheduling and can deliver summaries through a connected WeChat IM channel. Gmail, personal QQ Mail and education accounts are currently unsupported. **Unattended scheduling and delivery to a real chat in WeChat still need end-to-end verification.**

<a id="schedule-mail-checks-and-wechat-reminders"></a>

## Schedule mail checks and send reminders via WeChat

Enable this only after authorizing scheduled email access and WeChat sends, with the QwenWork desktop app connected to your own private WeChat chat. Keep the computer awake.

1. After the first successful run, follow the [task instructions](docs/QWENWORK_TASK.md) to [create or reuse a scheduled task](https://docs.qwenwork.cn/desktop/scheduled-tasks) in QwenWork named `求职记｜邮箱进展`. Set the working directory to the absolute project path and the interval to every 4 hours. Have each run read the task instructions first and use the actual paths.
2. Set delivery to the [connected private WeChat IM chat](https://docs.qwenwork.cn/desktop/im-channels). Reuse the same task. Run it once immediately and check the history and web data. Send a summary only when `should_send` is true and confirm receipt in the intended chat. If no summary was generated, mark delivery as unverified. Pause future runs if reading email fails.

For a [command-line import](docs/QWENWORK_TASK.md#ai-核对队列), use `node --env-file-if-exists=.env dist/cli.js ai-import <文件路径>` with your file path to add a spreadsheet to the same queue.

JobNote reconciles pending records when processing incoming submissions and when starting the web service. Preview the number it can resolve automatically with `node --env-file-if-exists=.env dist/cli.js reconcile --dry-run`. Run `node --env-file-if-exists=.env dist/cli.js reconcile` to apply the changes.

<details>
<summary>Duplicate applications, rescheduling and cancellations</summary>

If a written test or interview is already booked, a generic acknowledgement from that stage or an earlier one stays in the timeline without changing the current status or time. An explicit new stage or valid rescheduling notice can still update the appointment.

When a UID changes in the same mailbox, JobNote checks the Message-ID, content hash, sender, subject and classification. If all match, it retains the source, advances the cursor and reuses the previous result. The `reused` field reports how many results were reused. Messages with missing identifiers or changed content get separate processing even if their subjects look similar. The parser prefers nonempty plain text, falling back to readable HTML.

Application IDs distinguish repeated applications for the same role at one company. Late notices remain on the timeline without overwriting newer appointments or tasks. A duplicate receipt cannot send an interview back to the application stage. An explicit cancellation closes the one matching open task even without a replacement, preserving manual marks. Check ambiguous matches manually. A valid rescheduling notice can reopen an automatically managed task.

</details>

<details>
<summary>Body extraction and offline evaluation</summary>

The parser first looks for visible plain text. If it finds only whitespace or invisible formatting characters, it extracts readable HTML and filters common hidden previews, including Outlook's `mso-hide` and commented hidden styles. It preserves row and column spacing in tables. Only inline styles are considered, so the output can differ from what a mail client displays. Check the original before changing an application.

The [offline evaluation and replay guide](evals/QUALITY.md) uses synthetic recruiting emails to test extraction.

</details>

## Current status

Read-only access to a real mailbox and local views of application progress and to-dos have been verified. **Unattended runs every 4 hours and delivery of reminders via WeChat still need testing.** See the [validation record](docs/VALIDATION.md).

[Product and engineering specification](SPEC.md) · [Independent review](docs/INDEPENDENT_REVIEW.md) · [qqexmail setup](docs/QQEXMAIL_REFERENCE.md)

Run `npm run check` and `npm test` for development checks.

Git excludes `.env` and `data/`. Never upload personal email content or credentials. [MIT license](LICENSE)

![privacy](https://img.shields.io/badge/privacy-local--first-007f72?style=flat-square) ![stack](https://img.shields.io/badge/stack-TypeScript-3265bc?style=flat-square) [![release](https://img.shields.io/badge/release-v0.1.10-2b7a4b?style=flat-square)](https://github.com/wind127/jobnote/releases/tag/v0.1.10) [![license](https://img.shields.io/badge/license-MIT-536579?style=flat-square)](LICENSE) [![Tests](https://github.com/wind127/jobnote/actions/workflows/test.yml/badge.svg)](https://github.com/wind127/jobnote/actions/workflows/test.yml)
