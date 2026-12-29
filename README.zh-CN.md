# 求职记 · JobNote

[English](README.md) · **简体中文** · [快速开始](#快速开始) · [截止时间线](docs/images/deadlines.svg) · [只导入求职表](#用自己的求职表)

**笔试还剩 36 小时，Offer 却要在 6 小时内回复。**

同时投了十几家公司，改期邮件很容易漏看。求职记把腾讯企业邮箱里的招聘通知和已有求职表整理成本机岗位表，按截止时间排出待办，点「查看进展」就能核对原通知。

![三封虚构邮件生成的岗位表。Offer 还剩 6 小时，笔试还剩 36 小时，一面在 68 小时后。](docs/images/demo-pipeline.png)

<a id="一键部署"></a>

## 快速开始

**先用三条虚构待办试跑。** 在 Windows 上复制给千问办公或其他能使用终端的助手。演示无需邮箱或 API 密钥。

```text
请在本机运行 https://github.com/wind127/jobnote 的演示，不读取我的求职表或邮箱，核对三条示例待办后返回演示地址和最早到期的事项。
```

**想直接整理自己的记录？** 可以[只导入求职表](#用自己的求职表)，也可以[接入腾讯企业邮箱](#手动接入自己的邮箱)。仅在同意助手读取邮件正文时授权读信。

准备 **Git 和 Node.js 22.13+**，首次在 PowerShell 执行以下命令。已有安装请保留 `.env` 和 `data/`，在原目录只执行最后一行。

```powershell
git clone https://github.com/wind127/jobnote.git
cd jobnote
npm ci
npm run demo
```

打开[独立演示](http://127.0.0.1:3211)，点击「待办事项」。首次运行应有三条待办，最早到期的是 **回复 Offer**，还剩 6 小时。按 `Ctrl+C` 停止。演示命令会自动构建应用，样例保存在 `data/demo-v2/`，与个人岗位表分开。

**截止时间按北京时间（UTC+8）显示**，不随设备时区变化。「仅日期」表示通知中没有明确的几点几分，请回看原通知核实具体时限。

| 待办分类 | 含义 |
| --- | --- |
| 待处理（Pending） | 尚未到期或没有明确截止时间的事项 |
| 已逾期（Overdue） | 已经过期但尚未完成的事项 |
| 已完成（Done） | 已标记完成的事项。撤销后按是否逾期回到对应分类 |

<details>
<summary>接入企业邮箱并核实首次整理结果</summary>

### 正式部署

1. 保留已有 `.env` 和 `data/`。只用自己的求职表时直接走[表格导入](#用自己的求职表)，无需邮箱或微信。
2. [接入邮箱](#手动接入自己的邮箱)。用 `doctor` 检查收信依赖和配置，仅提示用户在本机补缺失项。授权码不要发到聊天、日志或仓库。配置后重新检查，继续部署。
3. 获得读信授权后，按[整理流程](docs/QWENWORK_TASK.md)手动执行一轮 `begin → batch / submit → ai-batch / ai-submit → finish`，首次覆盖近 30 天。**先只在本机核实**轮次完成、网页可查岗位和待办。没有新邮件时如实报告。读信失败或需决定是否跳过时保留现场，不能只凭 `doctor` 通过就算接通。
4. 给出项目目录、网址、数据位置和重启命令。只在用户选用并授权时配置[定时整理和微信私聊](#接入真实邮箱与微信提醒)，分别说明哪些功能已验证。

</details>

## 手动接入自己的邮箱

按 `Ctrl+C` 停止当前服务。若跳过演示，先将上方安装命令执行到 `npm ci`，再运行 `npm run build`。在项目目录执行下面的命令，仅当 `.env` 不存在时才创建。

```powershell
if (-not (Test-Path -LiteralPath .env)) { Copy-Item -LiteralPath .env.example -Destination .env }
```

`npm ci` 已安装收信依赖。只在本机 `.env` 填写 `EXMAIL_ACCOUNT`（企业邮箱地址）和 `EXMAIL_AUTH_CODE`（客户端授权码）。运行下列命令，确认 `mail_dependencies_ready`、`mail_account_configured` 和 `mail_auth_configured` 均为 `true`。默认安装时 `skill_dir_configured: false` 正常，已有用户可保留[可选的技能目录](docs/QQEXMAIL_REFERENCE.md)。

```powershell
node --env-file=.env dist/cli.js doctor
node --env-file=.env dist/cli.js serve
```

打开[岗位表](http://127.0.0.1:3210)。网页服务本身不会读信。获得授权后另开终端，按[整理流程](docs/QWENWORK_TASK.md)手动完成首次导入，先在岗位表核对岗位和待办，再考虑启用提醒。

默认数据目录是 `data/`，可用 `JOBNOTE_DATA_DIR` 和 `JOBNOTE_PORT` 指定持久目录与端口。按 Ctrl+C 停止。以后在同一目录运行最后一行即可。

## 用自己的求职表

无需邮箱、微信或 `.env` 文件。准备 Git 和 Node.js 22.13+，在 PowerShell 执行以下命令。已经跑过演示时，按 `Ctrl+C` 停止，在项目目录只执行最后一行。已有 `.env` 时会沿用其中的设置。

```powershell
git clone https://github.com/wind127/jobnote.git
cd jobnote
npm ci
npm run build
node --env-file-if-exists=.env dist/cli.js serve
```

1. 若看到 `.env not found. Continuing without it.`，等待启动即可。按终端显示的地址打开[个人岗位表](http://127.0.0.1:3210)。首次使用时空表正常。点「导入已有进度」，粘贴制表符分隔的记录，或上传 TXT / TSV，再点「交给 AI 核对」。
2. 这一步只加入本机队列。队列可能包含其他待核对记录，先确认允许助手读取哪些数据。获准后，在项目目录另开终端，请助手按[核对队列格式](docs/QWENWORK_TASK.md#ai-核对队列)只执行 `ai-batch` 和 `ai-submit`，两条命令都用 `node --env-file-if-exists=.env dist/cli.js` 作为前缀。
3. 刷新页面，核对岗位、原始备注和等待更多证据的记录。跳过邮件轮次和微信推送。

![演示中的三条虚构待办。青屿智能的 Offer 还剩 6 小时，澄光科技的笔试还剩 36 小时，木序网络的一面在 68 小时后。](docs/images/deadlines.svg)

## 哪些通知值得马上处理

- **同一岗位收到多封邮件。** 按公司、岗位和申请编号归并，旧回执不覆盖新预约。无法唯一匹配的记录留在「AI 核对」页。
- **安排太多，怕错过截止时间。** 待办区分待处理、逾期和已完成，标出 24 / 48 小时内到期的事项，可搜索、完成和撤销。
- **已经有一张秋招表。** 粘贴表格或上传 TXT、TSV 文件，经核对后补充已有进度。窄屏会切换为卡片，各页保留自己的筛选。

目前是**本机单用户预发布版**：支持一个腾讯企业邮箱收件箱，[使用只读 IMAP](docs/QQEXMAIL_REFERENCE.md)。千问办公负责定时整理，并可通过已连接的微信 IM 频道发送摘要。Gmail、普通 QQ 邮箱和教育邮箱尚未接入。**无人值守定时运行和真实微信送达仍待联调。**

## 接入真实邮箱与微信提醒

仅在已授权定时读信和微信发送、且千问办公桌面端已连接本人微信私聊时启用。电脑要保持唤醒。

1. 首轮整理成功后，按[任务说明](docs/QWENWORK_TASK.md)在千问办公[创建或复用定时任务](https://docs.qwenwork.cn/desktop/scheduled-tasks)「求职记｜邮箱进展」。工作目录用项目绝对路径，每 4 小时执行一次，要求每次先读取任务说明，并使用实际路径。
2. 将结果指定到[已连接的微信 IM 私聊](https://docs.qwenwork.cn/desktop/im-channels)，不重复建任务。立即执行一次，核对任务记录和网页数据。仅当 `should_send` 为真时发送摘要，并在目标会话确认送达。无摘要时如实标记未验证，读信失败时暂停后续调度。

[命令行导入](docs/QWENWORK_TASK.md#ai-核对队列)也可用 `node --env-file-if-exists=.env dist/cli.js ai-import <文件路径>` 将表格加入同一队列。

每次提交邮件和启动网页时，项目会自动核对已有待确认记录。也可运行 `node --env-file-if-exists=.env dist/cli.js reconcile --dry-run` 预览可自动处理的数量，再运行 `node --env-file-if-exists=.env dist/cli.js reconcile` 立即处理。

<details>
<summary>重复投递、改期和取消怎样处理</summary>

已经预约的笔试或面试收到同阶段的普通收件确认，或收到前序阶段的一般回执时，时间线会保留来信，当前状态和预约时间保持不变。明确的新阶段或有效改期仍可更新。

同一邮箱的 UID 变化时，如果 Message-ID、内容哈希、发件人、主题和分类都相同，保留来源并推进游标，复用已有处理结果。返回值中的 `reused` 表示这次复用的数量。缺少可靠标识或内容变化的邮件会另行处理，不靠标题相似就丢弃。正文会优先采用非空纯文本，空白时再提取 HTML 中可读的文字。

同公司同岗位按申请编号区分。迟到的旧通知保留在时间线，不覆盖新的预约和待办。再次收到投递回执不会把已进入面试的申请退回投递阶段。明确的取消通知即使不带新待办，也会关闭对应的唯一开放事项，保留人工标记。多个事项无法唯一定位时请手动核对。新的有效改期可重新开启自动管理的待办。

</details>

<details>
<summary>正文提取规则和离线评测</summary>

先取有可见内容的纯文本。纯文本只有空白或不可见格式字符时，改用 HTML 正文，并排除常见的隐藏预览行，包括 Outlook 的 mso-hide 和带注释的隐藏样式。表格保留行列间隔。此处只处理内联样式，无法还原全部邮件客户端的显示效果，请在变更求职进展前核对原邮件。

[离线评测与复跑方法](evals/QUALITY.md)覆盖招聘邮件正文提取，使用合成样例。

</details>

## 当前进度

真实邮箱只读读取、本机岗位进展与待办展示已验证；**每 4 小时无人值守运行及真实微信送达尚待联调**。详见[验证记录](docs/VALIDATION.md)。

更多资料：[产品与工程规格](SPEC.md) · [独立评审](docs/INDEPENDENT_REVIEW.md) · [qqexmail 接入](docs/QQEXMAIL_REFERENCE.md)。开发检查：`npm run check`、`npm test`。

`.env` 和 `data/` 不会提交到 GitHub；请勿上传自己的邮件内容或密钥。项目采用 [MIT 许可](LICENSE)。

![privacy](https://img.shields.io/badge/privacy-local--first-007f72?style=flat-square) ![stack](https://img.shields.io/badge/stack-TypeScript-3265bc?style=flat-square) [![release](https://img.shields.io/badge/release-v0.1.10-2b7a4b?style=flat-square)](https://github.com/wind127/jobnote/releases/tag/v0.1.10) [![license](https://img.shields.io/badge/license-MIT-536579?style=flat-square)](LICENSE) [![Tests](https://github.com/wind127/jobnote/actions/workflows/test.yml/badge.svg)](https://github.com/wind127/jobnote/actions/workflows/test.yml)
