# 招聘邮件正文提取的离线评测

从允许读取的邮件正文中找到可见的预约短语，忽略纯附件、注释和不可见内容。 每次运行固定 5 个正例、5 个反例。使用合成 MIME 结构和正文，不登录邮箱。未计算外部样式表、媒体查询或复杂 CSS 规则。实际邮箱解析还取决于本机的 qqexmail 依赖。

## 复跑

在仓库根目录使用 Node.js 22.17 或更新版本。首次运行先用 `npm ci` 安装锁定依赖。

~~~sh
npm run build
node evals/quality.mjs
~~~

[评测脚本](quality.mjs)输出 JSON。每个用例的 `expected` 是预先指定的判断，`actual` 是实际结果。误报指预期为假却返回真，漏报相反。异常记录为空值并计失败。全部通过时退出码为 0，有失败时为 1。若没有得到完整 JSON，请先处理环境或构建错误。

## 本轮结果

相同评测在 [原始代码](https://github.com/wind127/jobnote/commit/423630e754fd67822ed3f2075fca974312d08117) 上通过 9/10，误报 1，漏报 0。修复后通过 10/10，无新增退步。优先使用非空纯文本。HTML 回退使用 parse5 遍历节点，略过隐藏属性和内联 display:none、visibility:hidden。解析器不执行脚本。

| 用例 | 预期 | 原始结果 | 修复后 |
|---|---|---|---|
| `plain` | 真 | 通过 | 通过 |
| `html-only` | 真 | 通过 | 通过 |
| `blank-plain` | 真 | 通过 | 通过 |
| `numeric-entity` | 真 | 通过 | 通过 |
| `visible-sibling` | 真 | 通过 | 通过 |
| `comment` | 假 | 通过 | 通过 |
| `script` | 假 | 通过 | 通过 |
| `hidden-attribute` | 假 | 误报 | 通过 |
| `plain-first` | 假 | 通过 | 通过 |
| `attachment-only` | 假 | 通过 | 通过 |

表格记录本轮固定样例的结果。更换样例或判定条件时应重新采集基线。
