# JobNote

**Three recruiting emails just landed. Should you answer the offer or take the written test first?**

**English** · [简体中文](README.zh-CN.md) · **[Set up JobNote](#set-up-jobnote)** · [Job tracker](docs/images/demo-pipeline.png) · [To-do list](docs/images/module-todos-demo.png) · [Connect Tencent Exmail](#connect-your-mailbox-manually)

![privacy](https://img.shields.io/badge/privacy-local--first-007f72?style=flat-square) ![stack](https://img.shields.io/badge/stack-TypeScript-3265bc?style=flat-square) [![release](https://img.shields.io/badge/release-v0.1.4-2b7a4b?style=flat-square)](https://github.com/wind127/jobnote/releases/tag/v0.1.4) [![license](https://img.shields.io/badge/license-MIT-536579?style=flat-square)](LICENSE) [![Tests](https://github.com/wind127/jobnote/actions/workflows/test.yml/badge.svg)](https://github.com/wind127/jobnote/actions/workflows/test.yml)

When you're applying to a dozen companies, a single rescheduling email is easy to miss. JobNote puts roles, application stages and deadlines in one table. Unsure of a time? Click **查看进展** (View progress) to check the original notice.

[![A timeline from three fictional emails. The offer from Qingyu expires in 6 hours, the Chengguang test is due in 36 hours and the first Muxu interview starts in 68 hours.](docs/images/deadlines.svg)](docs/images/demo-pipeline.png)

## Set up JobNote

Give this prompt to QwenWork with local command access on Windows. The default setup organizes one Tencent Exmail inbox. WeChat reminders are optional. **The assistant that processes your inbox will receive email bodies.** Confirm you have permission to use this mailbox first.

```text
Follow “Personal setup” in the README at https://github.com/wind127/jobnote. Connect my corporate mailbox and complete the first processing run. Prompt me to fill in missing settings locally.
```

### Personal setup

1. Install or reuse the local service below, preserving existing `.env` and `data/` files. You can build and open the tracker without a key. If you're using a spreadsheet alone, go straight to [importing your tracker](#import-an-existing-job-tracker). You can skip email and WeChat.
2. [Connect your mailbox](#connect-your-mailbox-manually). Run `doctor` to check dependencies and settings. Prompt the user to fill in missing values locally. Keep the authorization code out of chats, logs and the repository. Repeat the check after configuration.
3. After the user authorizes reading email, follow the [processing guide](docs/QWENWORK_TASK.md) for one manual run covering the last 30 days. Run `begin → batch / submit → ai-batch / ai-submit → finish`. **Verify locally first** that processing finished and the tracker shows jobs and to-dos. Report an empty inbox update accurately. If reading fails or someone must decide whether to skip a message, preserve the current state. Passing `doctor` alone doesn't verify a connection.
4. Return the project directory, URL, data location and restart command. Set up [scheduled processing and private WeChat messages](#schedule-mail-checks-and-wechat-reminders) only when the user selects and authorizes them. Report the verification status of each feature separately.

## Connect your mailbox manually

You'll need Git and Node.js 22.13+. For an existing installation, start in the original directory.

```powershell
git clone https://github.com/wind127/jobnote.git
cd jobnote
npm ci
npm run build
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
```

`npm ci` installs the mail dependencies. Enter `EXMAIL_ACCOUNT` (corporate email address) and `EXMAIL_AUTH_CODE` (client authorization code) only in the local `.env`. Run the commands below and confirm that `mail_dependencies_ready`, `mail_account_configured` and `mail_auth_configured` are all `true`. A default installation can show `skill_dir_configured: false`. Existing users can keep their [optional Skill directory](docs/QQEXMAIL_REFERENCE.md). The web service itself never reads email. Run the processing steps above in a separate terminal.

```powershell
node --env-file=.env dist/cli.js doctor
node --env-file=.env dist/cli.js serve
```

Open the [job tracker](http://127.0.0.1:3210). The default storage folder is `data/`. Use `JOBNOTE_DATA_DIR` and `JOBNOTE_PORT` to choose a persistent folder and port. Stop the service with Ctrl+C. To restart, run the last line again in the same directory.

### Import an existing job tracker

Clone, install and build the project as above, then run `node --env-file=.env dist/cli.js serve`. Click **导入已有进度** (Import existing progress), paste tab-separated rows or upload a TXT or TSV file, then select **交给 AI 核对** (Send for AI review). Ask your assistant to run `ai-batch` and `ai-submit` from the project directory following the [review queue instructions](docs/QWENWORK_TASK.md#ai-核对队列). Refresh after processing the batches to check roles, original notes and missing evidence. For spreadsheet-only use, skip email processing and WeChat delivery.

![A sample application tracker with an offer due within 24 hours and a written test due within 48 hours](docs/images/demo-pipeline.png)

<details>
<summary>Preview the tracker with fictional messages</summary>

After installing dependencies, run `npm run demo` and search for `青屿智能` on [port 3211](http://127.0.0.1:3211). The demo keeps its records separate from your tracker. Press Ctrl+C to stop.

</details>

## What needs your attention?

- **Several emails about one role.** JobNote groups messages by company, role and application ID. An older acknowledgement leaves a newer appointment intact. Ambiguous matches stay on the AI review page.
- **Overlapping deadlines.** The to-do list separates pending, overdue and completed tasks. It flags deadlines within 24 or 48 hours. Search, mark a task complete or undo a change.
- **A spreadsheet you already use.** Paste the table or upload TXT or TSV files, then review the rows before adding them to your progress. On narrow screens, rows become cards. Each page keeps its own filters.

This is a **local, single-user prerelease**. It supports one Tencent Exmail inbox via [read-only IMAP](docs/QQEXMAIL_REFERENCE.md). QwenWork handles scheduling and can deliver summaries through a connected WeChat IM channel. Gmail, personal QQ Mail and education accounts are currently unsupported. **Unattended scheduling and actual WeChat delivery still need end-to-end verification.**

## Schedule mail checks and WeChat reminders

Enable this only after authorizing scheduled email access and WeChat sends, with the QwenWork desktop app connected to your own private WeChat chat. Keep the computer awake.

1. After the first successful run, follow the [task instructions](docs/QWENWORK_TASK.md) to [create or reuse a scheduled task](https://docs.qwenwork.cn/desktop/scheduled-tasks) in QwenWork named `求职记｜邮箱进展`. Set the working directory to the absolute project path and the interval to every 4 hours. Have each run read the task instructions first and use the actual paths.
2. Set delivery to the [connected private WeChat IM chat](https://docs.qwenwork.cn/desktop/im-channels). Reuse the same task. Run it once immediately and check the history and web data. Send a summary only when `should_send` is true and confirm receipt in the intended chat. If no summary was generated, mark delivery as unverified. Pause future runs if reading email fails.

For a [command-line import](docs/QWENWORK_TASK.md#ai-核对队列), use `node --env-file=.env dist/cli.js ai-import <文件路径>` with your file path to add a spreadsheet to the same queue.

JobNote reconciles pending records when processing incoming submissions and when starting the web service. Preview the number it can resolve automatically with `node --env-file=.env dist/cli.js reconcile --dry-run`. Run `node --env-file=.env dist/cli.js reconcile` to apply the changes.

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

Read-only access to a real mailbox and local views of application progress and to-dos have been verified. **Unattended runs every 4 hours and real WeChat delivery still need testing.** See the [validation record](docs/VALIDATION.md).

[Product and engineering specification](SPEC.md) · [Independent review](docs/INDEPENDENT_REVIEW.md) · [qqexmail setup](docs/QQEXMAIL_REFERENCE.md)

Run `npm run check` and `npm test` for development checks.

Git excludes `.env` and `data/`. Never upload personal email content or credentials. [MIT license](LICENSE)
