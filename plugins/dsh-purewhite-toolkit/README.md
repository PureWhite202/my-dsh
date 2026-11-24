# dsh-purewhite-toolkit（纯白莱茵自用工具集）

自用 DSH 插件合集。现在有两个工具：`screenshot` 和 `machine_env`。后续加工具时直接往 `index.js` 里加定义，不用新建插件包（`machine_env` 的实现拆在 `machine-env.js`，由 `index.js` 再导出）。

## 工具：screenshot

截取当前桌面（Windows / macOS）并**直接把图片作为内容块返回给模型**，不需要再调用 `read_image`。Windows 走自编译的 C# helper，macOS 走系统 `screencapture` + `sips`，都不需要第三方依赖。

| 参数 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `target` | `screen` / `window` / `region` | `screen` | 截取目标 |
| `window` | string | — | `target=window` 时用：窗口标题子串，不区分大小写（macOS 标题不匹配时再匹配进程名） |
| `hwnd` | integer | — | 精确窗口编号：Windows 为 HWND，macOS 为 CGWindowID；优先级高于 `window` |
| `restore` | boolean | `false` | 目标窗口最小化时是否临时恢复后截图（仅 Windows；macOS 不支持，会尝试直接捕获并给警告） |
| `bringToFront` | boolean | `false` | `target=window` 时把窗口切到前台再截（最小化的先恢复），截完把前台还给原来的窗口；必要时会模拟一次 Alt 按键解开前台锁。会短暂抢焦点（约 0.2–1 秒），不支持 macOS |
| `region` | `{x,y,width,height}` | — | `target=region` 时用；Windows 为虚拟桌面物理像素，macOS 为点（原点在主屏左上角） |
| `monitor` | integer | `0` | 显示器序号（1 起）；0 = 所有屏幕合成 |
| `scale` | number | — | 0.1–1 缩放，省 token |
| `format` | `png` / `jpeg` | `png` | — |
| `cursor` | boolean | `false` | 是否把鼠标指针画进图里 |
| `outDir` | string | 会话工作目录根 | 保存目录，相对路径按会话工作目录解析 |
| `fileName` | string | 自动生成 | 保存文件名 |
| `save` | boolean | `true` | `false` 时只返回图片不落盘 |

返回结构：

```json
{ "ok": true, "path": "...", "width": 1600, "height": 1000, "bytes": 223841,
  "capture": { "kind": "screen", "bounds": {...} },
  "image": { "attachmentId": "...", "mediaType": "image/png", "bytes": 223841,
             "width": 1600, "height": 1000, "name": "screen-20261109-045917.png" },
  "warnings": [] }
```

失败时返回 `{ ok: false, code, message }`，`code` 取值：

| code | 含义 |
|---|---|
| `WindowNotFound` | 标题/进程名/编号没匹配到窗口，`message` 里附可见窗口列表 |
| `WindowMinimized` | 目标窗口最小化且 `restore=false` / `bringToFront=false`（macOS 不支持自动恢复） |
| `WindowNotVisible` | 窗口存在但不可见（Windows） |
| `BLANK_CAPTURE` | 截到纯色画面（锁屏、UAC 弹窗、GPU 合成空表面、没给屏幕录制权限） |
| `RegionOutsideScreen` | 区域与屏幕不相交 |
| `RegionMissing` / `WindowSelectorMissing` | region 尺寸缺失 / window 与 hwnd 都没传 |
| `SCREEN_RECORDING_DENIED` | macOS 没给「屏幕录制」权限（`error.message` 里有授权步骤） |
| `HELPER_BUILD_FAILED` / `HELPER_COMPILER_MISSING` | Windows helper 编译失败且无法回退 |
| `CAPTURE_TIMEOUT` | 截图进程超时（20 秒） |
| `CAPTURE_SPAWN_FAILED` / `CAPTURE_FAILED` / `CONVERT_FAILED` | 子进程起不来 / 截图失败 / 转码失败 |

## 工具：machine_env（2026-11-25 新增）

返回本机「常用开发环境」：运行时、包管理器、工具链的版本与安装路径，以及 **PATH 上找不到的常用工具**。解决的是模型默认假设 `rg` / `jq` / `docker` 一定存在、结果写出跑不通命令的问题。只读，不写文件，不改配置。

| 参数 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `scope` | `summary` / `tool` / `path` | `summary` | 总览 / 查单个工具 / 看 PATH 与环境变量 |
| `name` | string | — | `scope=tool` 时必填：命令名，不限于常用清单 |
| `refresh` | boolean | `false` | 跳过缓存重新采集 |

`summary` 渲染出来的样子（数值是本机占位）：

```text
# 本机环境
PUREWHITE · Microsoft Windows 11 专业版 (10.0.28000) · x64 · 31.2 GB
生成于 2026/11/25 12:20:00

## 运行时
  node        v22.11.0                  C:\Program Files\nodejs\node.exe
  python      Python 3.13.1             C:\Program Files\Python313\python.exe
  ...

## 包管理器
  winget      v1.11.430                 C:\Windows\System32\winget.exe

## 常用但缺失（PATH 上找不到）
docker pnpm yarn rg jq gh go cargo kubectl wsl cursor
```

采集范围（`COMMON_TOOLS`）：node / npm / pnpm / yarn / bun / deno / python / pip / uv / poetry / conda / go / rustc / cargo / java / dotnet / ruby / php，winget / scoop / choco / brew，git / gh / docker / podman / kubectl / terraform / code / cursor / rg / fd / jq / yq / curl / wget / ffmpeg / 7z / nvidia-smi / wsl，pwsh / bash / zsh。清单外的工具用 `scope=tool` 现查。故意不采集注册表里那几百条已安装应用：对模型判断「命令能不能跑」没有帮助，只会挤占上下文。

实现要点：

- **一次子进程批量探测**：Windows 走 `powershell.exe -Command`，macOS 走 `/bin/sh -c`，所有工具在一个进程里跑完，不是每个工具 spawn 一次。
- **`Get-Command -CommandType Application`**：只认真正的可执行文件，避免把 `curl` 这类 PowerShell 别名当成真命令。
- **版本探测顺序**：`--version` → `-version` → `-v`；`go` 用 `go version`，`nvidia-smi` 用 `--query-gpu=driver_version`。
- **缓存**：进程内 120 秒，`refresh: true` 强制重采。
- **环境变量白名单**：只收 `JAVA_HOME`、`GOROOT`、`CARGO_HOME`、`PNPM_HOME` 等开发路径变量；名字带 `TOKEN` / `SECRET` / `PASSWORD` / `KEY` / `AUTH` 的一律跳过。
- **失败降级**：探针整体失败时返回「全部未找到 + 一条 warning」，工具照常可用，不影响截图。


## 技能：sync-config / blackboard / create-in-purewhite（2026-11-10、2026-11-18 新增）

插件自带的技能随插件加载注册进宿主技能表（`ctx.skills.register`），不需要软链到 `~/.agents/skills`。
`skills/` 下每个子目录是一个技能，加技能只需加目录，`index.js` 会自动扫描。

### sync-config

- 文件：`skills/sync-config/SKILL.md`
- 触发：输入 `/sync-config`（技能和命令共用 `/` 菜单），或说「对比本机和云端」「同步个人配置」
- 内容：全自然语言。仓库与 SSH 连接信息、本机/云端各指什么、对比步骤、报告格式、只读与确认规矩、拉取/推送命令，都写在正文里

### blackboard（2026-11-18 新增）

- 文件：`skills/blackboard/SKILL.md`，配套脚本在 `skills/blackboard/scripts/`（`bb.py`、`open-blackboard.cmd`）
- 触发：只在用户输入 `/blackboard`，或明确点名南安普顿 Blackboard Ultra 站点、要求读取 / 下载 / 核对课程资料时使用；普通笔记、复习、写报告这类不点名网站的任务不加载
- 内容：课程 URL 与 courseId 对照、SSO 登录规矩（密码与验证码只由用户在浏览器窗口输入，遇到登录跳转或验证码就停手告知）、持久化 Chromium profile + CDP 9222 的取数流程、下载与 Panopto 配方、`D:\Document\马来南安学习` 目录约定与证据规范
- 依赖：本机 Playwright 自带 Chromium、`~/.dsh/browser-profiles/blackboard`、`websocket-client`（`close` 用）；换机后第一次要用户自己走一次 SSO
- 关掉：配置项 `skills: false`（同时关掉所有内置技能）

### create-in-purewhite（2026-11-18 新增）

- 文件：`skills/create-in-purewhite/SKILL.md`
- 触发：只在用户输入 `/create-in-purewhite` 时注入（`/` 后面要跟空格或行尾）。frontmatter 的 `disable-model-invocation: true` 让它不进模型技能目录，`skill` 工具也加载不到；`user-invocable` 缺省为 true，保留手势入口。
- 内容：注入一条收口规则——本轮对话里要求新建或改写的功能、技能、工具、提示词、Agent 预设，一律作为本插件的一部分实现并随插件打包；另附各类能力的落点表、手动触发技能的写法、验证命令和验收清单。
- 实现：`index.js` 的 `readBundledSkill()` 解析 `disable-model-invocation` / `user-invocable`，映射成 DSH `skills.register` 的 `invocation`；内置技能同时带 `resourceBase`（插件根目录），模型加载时能看到 `Base directory for this skill: <插件根>`。
- 测试：`node test/skills.test.mjs`（6 个场景：手动触发、默认策略、布尔写法、坏写法抛错、注册透传、`skills: false`）。
- 关掉：配置项 `skills: false`（同时关掉所有内置技能）。

## 懒加载技能（hidden 模式，2026-11-23 新增）

给「装了一堆技能但不想让模型看见」这件事一个出口：目录里的技能**不注册**进 `ctx.skills`，模型技能目录、`/` 菜单、`skills/list` 全都没有它们；只有你在输入框里打出 `/名字` 并发送，插件才会当场读盘、把正文注入本轮。

### 目录约定

默认 `$DSH_HOME/lazy-skills`（没有 `DSH_HOME` 时 `~/.dsh/lazy-skills`）：

```
~/.dsh/lazy-skills/
  weekly-plan/
    SKILL.md
  blackboard/
    SKILL.md
    scripts/...
```

- 只认一级子目录里的 `SKILL.md`（平铺的 `.md` 不认）；
- 名字取 frontmatter 的 `name`，没写就用目录名；必须是 kebab-case（`^[a-z0-9]+(?:-[a-z0-9]+)*$`）；
- `description` 可选，只用于面板显示；正文照常写 Markdown。

### 触发

在输入框里输入 `/weekly-plan` 并发送即可。规则与 DSH 原生技能手势一致：

- `/名字` 要在行首或空格之后，**后面跟空格或行尾**；`/weekly-plan。`（紧跟中文标点）不会触发；
- 路径 `/usr/bin`、分数 `5/8` 不会误触发；
- 名字撞上宿主命令（`plan`、`goal`、`compact` 这类）时，客户端先按命令处理，插件不介入——技能名避开它们。

注入体与原生技能完全同形（`<skill_content>` + `<skill_resources>` 里的 `Base directory for this skill: …`），模型按普通技能正文对待；相对路径按技能目录解析，脚本和资源照常可用。

### 热加载

每次触发都重新读 `SKILL.md`：改完文件，下一条 `/名字` 就是新内容，不需要重载插件、不需要刷新页面、不需要重新注册。

### 命令 `/lazy-skill`

| 子命令 | 说明 |
|---|---|
| `/lazy-skill list` | 列目录内容（首行 `lazy-skills/1 <目录>`，其后 `- 名字 :: 描述 :: 文件`；坏条目是 `- !目录名 :: 原因 :: 文件`） |
| `/lazy-skill open` | 用系统文件管理器打开目录（不存在就先创建） |

### 侧边栏入口

左侧栏「懒加载技能」打开面板：目录路径、技能列表、`/名字` 复制、打开目录、刷新。面板数据走 `/lazy-skill list`，动作走宿主命令通道（`ctx.remote.commands.execute`），没有另造 RPC 命名空间；没打开会话时面板只显示提示，因为命令要借当前会话执行。

### 配置（`cordis.patch.yml` 里 `lazy-skills` 行的 `config`）

| 键 | 默认 | 说明 |
|---|---|---|
| `enabled` | `true` | 关掉后不挂监听、不注册命令，目录里的技能完全不起作用 |
| `dir` | `$DSH_HOME/lazy-skills` | 懒加载目录；支持 `~/` 前缀，相对路径按插件目录解析 |

### 限制

- 与同名宿主技能冲突时插件让路（宿主会自己注入），同一个名字不会注入两次；
- 面板每次刷新会在会话日志里留一条 `command/run` + `command/done`（log-only，不进模型上下文、不在对话里显示）；
- 子代理的消息也会被扫描（和宿主原生手势一致）：父代理把 `/名字` 原样带进子任务时，子代理同样会注入；
- frontmatter 只解析简单子集：顶格 `key: value`、引号标量、`|` / `>` 块标量。不支持行尾 `#` 注释，闭合的 `---` 必须顶格、不能带尾随空格；不满足的文件会在面板里显示成坏条目并给出原因（`名字不合法` / `无法解析 frontmatter`），输入 `/名字` 时静默跳过。

## 提示词注入：写作规范（2026-11-17 新增；证据优先已于 2026-11-20 移回 AGENTS.md）

「写作规范」由 `policies.js` 在组装系统提示词时注入。「证据优先，减少幻觉」原本也在本插件里，2026-11-20 按用户要求移回全局指令 `~/.dsh/AGENTS.md`；插件里的正文仍保留，只有把 `evidence` 改成 `true` 才会再次注入。

| 节名 | 正文文件 | 默认 order | 开关 |
|---|---|---|---|
| `policy:evidence-first` | `prompts/evidence-first.md` | 100 | `evidence`（默认 `false`，已移回 AGENTS.md） |
| `policy:writing-style` | `prompts/writing-style.md` | 200 | `writing` |

- 用 `ctx.systemPrompt.section()`（系统提示词正文），不是 `.context()`（每轮运行时上下文快照）。这两块是不变指令，进正文才吃前缀缓存，也不会每轮多一条消息。
- 注册时带 `interpolate: false`：散文里的 `{{...}}` 不会被当成提示词变量（否则缺变量会让整个组装抛错）。
- 写作规范里的「来源」小节（blader/humanizer、Humanizer-zh PR 39、stop-slop、Wikipedia）按要求删除，不随注入带出去。
- 正文是普通 Markdown，直接改 `prompts/*.md` 就行，不用碰 JS。
- 顺序落在 persona 前缀（0）之后、plan 策略（500）之前，与 genui 的 `genui:cards`（80）同一区间。

配置（`cordis.patch.yml` 里 `policies` 行的 `config`）：

| 键 | 默认 | 说明 |
|---|---|---|
| `evidence` | `false` | 是否注入「证据优先，减少幻觉」（已移回 `~/.dsh/AGENTS.md`，默认关闭） |
| `writing` | `true` | 是否注入「写作规范（Humanizer-zh 分类版）」 |
| `evidenceOrder` / `writingOrder` | `100` / `200` | 两节在系统提示词里的排序值 |
| `dir` | 插件目录下 `prompts` | 正文目录，相对路径按插件目录解析 |

改完要让宿主重新组合才生效：在插件管理器里把 `dsh-purewhite-toolkit` 关一次再开，或者重启 DSH。

单测：`node test/policies.test.mjs`（11 个场景：节名与顺序、正文核心规则、来源已删、两个开关、order 覆盖、目录缺失时降级告警、宿主没有 `systemPrompt` 时不抛错、注册走 `ctx.effect`）。

## 只读模式（Agent 预设 + 权限预设，2026-11-11 新增）

bundle 里声明了一个 `readonly` Agent 预设（模式下拉里的「只读模式」），外加它的执行守卫 `readonly-guard.js`：

- 预设的插件清单与「标准模式」逐项一致（persona、文件工具、bash/pwsh、搜索、子代理、压缩、技能都保留），只是执行时被钉成只读，不是阉割版；
- 守卫在会话**第一轮**的 `agent/pre-step` 里追加 `sandbox/mode = read-only` 与 `approval/policy = never`：fs-sandbox 和 Windows ACL 沙箱拒绝一切写、删、移，模型申请升权会被直接拒绝，不弹审批；
- 只读会话每轮额外收到一句运行时上下文（`readonly:mode`）：可读整台电脑、禁止改动文件、不要申请升权。它排在内置 sandbox 策略行之后，用来抵消那句「先试试、被拒再申请」的措辞；
- 只在首轮钉一次，后续轮次和恢复会话都不再改写，所以手动切权限不会被覆盖；子代理默认继承预设，也会被同样钉住；
- **受控出口**：模型可以调用 `request_standard_mode` 申请解除只读，但走 `ctx.userQuestions` 的阻塞式人工确认，只有用户选「允许切换到标准模式」才写入解除只读的事件；拒绝、跳过或确认通道不可用都保持只读。这个工具只在只读会话里出现在工具目录（`tools.register(..., { when })`）；
- 解除只读后写入的旋钮默认是 `danger-full-access` / `never`（和这台机器 profile 的默认权限预设一致），可用下面三个配置键改；Agent 预设不能中途切换，所以顶部模式标签仍显示「只读模式」；
- **会话头部徽标**：Host 侧注册了一个客户端可见投影 `readonlyGuard`（`{ released }`，从 `sandbox/mode` 事件折叠：钉成 read-only 后再出现非只读模式即为 released）；客户端 `client.js` 在 `conversation.session.header.actions` 上挂 `readonly-switched`（order -9），只在「Agent 预设是 readonly 且 released」时渲染「已切换」小徽标。首次新增客户端模块后需要刷新页面；
- 左下角权限下拉里的「只读模式」（键 `read-only-mode`）来自 profile 的 `cordis.patch.yml`，不是本插件；它和 Agent 预设共用同一个名字，让权限芯片显示「只读模式」而不是 `Custom`。
- `preset` 配置接受单个字符串或字符串数组：当前是 `[readonly, companion]`，陪伴终端用的精简预设也会被同样钉成只读。
- **profile 重置恢复**：profile 层的权限预设存档在 `profile-snippet.yml`（整行 `- id: permission`，4 个 preset + defaultPreset）。profile 被重置或换机器时，把这一行替换进 `~/.dsh/profiles/<profile>/cordis.patch.yml` 即可恢复下拉项；Agent 预设、守卫和徽标在插件里，不需要这份存档。

配置（`cordis.patch.yml` 里 `readonly-guard` 行的 `config`）：

| 键 | 默认 | 说明 |
|---|---|---|
| `preset` | `readonly` | 要钉成只读的 Agent 预设 id，可写一个字符串或一个数组 |
| `permissionPreset` | `read-only-mode` | 写进会话日志的权限预设名，影响权限芯片的推导显示 |
| `writablePreset` | `danger-full-access` | 用户批准后写入的权限预设名 |
| `writableMode` | `danger-full-access` | 用户批准后写入的沙箱模式 |
| `writableApproval` | `never` | 用户批准后写入的审批策略 |

改动后如果模式下拉里没有「只读模式」，在插件管理器里把 `dsh-purewhite-toolkit` 关一次再开（触发重新组合），或者重启 DSH。

## 智能体模式（Agent 预设 + 执行守卫，2026-11-17 新增）

bundle 里声明了一个 `agent-mode` Agent 预设（模式下拉里的「智能体模式」），外加执行守卫 `agent-mode-guard.js`。目标：主对话只负责听需求、核对事实、拆任务、派活，真正改文件和跑命令由子智能体做；用户可以想到一条发一条，主智能体在子智能体干活时继续接新问题。

- 主智能体保留的工具：`read` / `read_image`、`glob` / `grep`、`web_search` / `web_fetch`、`skill`、`ask_user_question`、`todo_write`、`subagent`、`send_message` / `list_agents` / `wait_agent`，以及任务板 `team_task_*`（Team 打开后可见）；
- 主智能体拿不到的能力：`write` / `edit` / `apply_patch`（`tool-fs` 里关掉），以及 bash / pwsh、jobs、terminal、schedule、plugin_manager、workflow、fork 子智能体——这些工具在预设里根本没有挂；
- 子智能体固定用 `standard` 预设（`agentPreset: standard`，`maxDepth: 1`）：能写文件、跑命令、跑测试，但不能再往下派；
- 守卫在**首轮**的 `agent/pre-step` 里写一次 `team/mode { enabled: true }`，把 Agent Teams 任务板自动打开；之后用户手动关掉不会被抢回来；
- 守卫每步注入一段协调者规则（`agent-mode:coordinator`）：一条用户消息一个工单、先回执再派活、派完结束本轮不空等、补充信息用 `send_message` 发给正在做的人、同一文件不并发派两单、完成后先验收再汇报；
- 汇报时机也写在同一段规则里：**一项完成就汇报**（说清改了什么、哪些文件、怎么验证的），不等整个计划做完；两项完成时间接近就合并成一条，不发两条几乎一样的消息；唯一的例外是「一个工作点拆给了多个子智能、必须都齐才能验证」——这时用 `wait_agent` 等齐、一起验证、只汇报一次；其它情况子智能做完一个点就汇报，让剩下的各自落在自己的汇报里；
- **兜底拦截**：`tools.guard` 会在智能体模式的会话里拒绝 `write` / `edit` / `apply_patch` / `bash` / `pwsh` 等工具调用，防止以后装的宿主级工具（例如 MCP 文件工具）绕过预设清单；
- 会话开始后不能切换预设，要用就新开对话；子智能体完成时会给主智能体发通知，主智能体空闲就自动开一轮汇报，不需要用户催。

配置（`cordis.patch.yml` 里 `agent-mode-guard` 行的 `config`）：

| 键 | 默认 | 说明 |
|---|---|---|
| `preset` | `agent-mode` | 要生效的 Agent 预设 id |
| `teamMode` | `true` | 首轮自动打开 Agent Teams 任务板 |
| `guardWriteTools` | `true` | 是否启用写类工具的兜底拦截 |
| `denyTools` | 内置名单 | 覆盖兜底拦截的工具名列表 |

内置名单：`write`、`edit`、`apply_patch`、`str_replace_editor`、`bash`、`pwsh`、`terminal_open`、`terminal_send`、`job_output`。

改动后如果模式下拉里没有「智能体模式」，把 `dsh-purewhite-toolkit` 关一次再开，或者重启 DSH。

## 陪伴终端（右侧边栏旁路会话，2026-11-24 新增）

右侧边栏开始页多一张「陪伴终端」卡片，点一下就在当前主会话里派生一个子会话，标签里是「上输出、下输入」的对话。它回答「主会话现在在干什么」「刚才那个决定是什么」这类问题，不打断主对话，回答也不写进主对话记录。

- **两种模式**：卡片上「询问模式」「计划模式」两个按钮。询问模式就主会话正在做的事回答；计划模式先逐个追问细节，最后给一份可执行清单。模式在创建时固定（写在子会话的 spawn label 里），标签顶部只显示模式徽标——要换模式就新开一个。
- **能看见主会话**：每次请求前，宿主把主会话最近 12 条模型可见消息拼成 `<main_session_record>` 放进运行时上下文。内容没变就不重复追加，变了才追加一条声明「替换更早版本」的快照。思考块、工具参数、系统消息不进摘要，工具结果截到 300 字符。
- **思考只显示在生成过程中**：标签体里渲染一段作用域样式，把 `[data-variant='think'][data-state='ok']`（已结束的思考行）藏起来；生成中的 `data-state='running'` 照常显示。依赖的是宿主的语义属性，宿主哪天改名，规则会静默失效（思考重新显示），不会崩、不影响别处。
- **历史折叠栏**：工具条右侧「历史」，展开后只列每轮的问题与最终回答（倒序），长回答可展开全文。
- **只读**：陪伴会话固定用新增的 `companion` Agent 预设——由只读预设精简而来，去掉派子会话、工作流、定时任务、目标、present、插件管理；`readonly-guard` 的 `preset` 列表里也加上了它，首轮照样钉成 `read-only` + `never`。

数据流：卡片 → 在主会话里执行 `/companion new <mode>` → 宿主 `startActivation({ provider: 'spawn', agentPreset: 'companion', label: 'companion-<mode>', delivery: 'caller' })` → 客户端从 `subagentCatalog` 的差值里拿到子会话 id → 打开 `dsh-resource://companion/session/<child>?parent=<main>&mode=<mode>`。对话本身复用宿主的 `sidebar.chat.conversation` 插槽，输入框、流式输出、停止都是现成的。

**限制**：

- 新开一个陪伴终端会在主会话里留一行命令回执（和 `/plan`、`/compact` 同类）；要彻底消除需要改用自定义 HTTP 路由，本版没做。
- 陪伴会话是主会话的子会话：计入每棵树默认 8 个的并发名额，主 Agent 的 `list_agents` 能看到它（label 是 `companion-plan` / `companion-ask`），也能给它发消息。
- 窗口固定 12 条，所以它看到的是主会话的最近进展，不是整段历史；`digestWindow` 可调大。
- 模式不支持中途切换；刷新页面后标签标题读的是子会话日志里的 label，不依赖内存状态。

配置（`cordis.patch.yml` 里 `companion` 行的 `config`）：

| 键 | 默认 | 说明 |
|---|---|---|
| `enabled` | `true` | 关掉后不注册命令、投影与两段提示词 |
| `preset` | `companion` | 陪伴会话使用的 Agent 预设；不可用时命令直接报错，不降级到可写预设 |
| `digestWindow` | `12` | 注入的主会话消息条数 |
| `digestMaxChars` | `8000` | 注入文本的总长上限（只剩一条超长消息时可能略超，不会为了凑数把它丢掉） |

改完要重启 DSH（宿主侧改动）；客户端改动刷新页面即可。

## 配置

`cordis.patch.yml` 里 `config`，全部可省略：

| 键 | 默认 | 说明 |
|---|---|---|
| `enabled` | `true` | 关掉后不注册工具 |
| `toolName` | `screenshot` | 工具名，避开同名冲突时可改 |
| `maxLongEdge` | `1600` | 图片长边上限，0 = 不缩放 |
| `format` | `png` | 默认格式 |
| `saveDir` | `''` | 默认保存目录，空 = 会话工作目录根 |
| `backend` | `auto` | `auto` / `helper` / `powershell`（Windows）；macOS 恒走 `screencapture`，该键只做兼容 |
| `cursor` | `false` | 默认是否画鼠标指针 |
| `blankUniformity` | `0.995` | 判定纯色画面的阈值 |
| `env` | `true` | 是否注册 `machine_env` 工具 |
| `envToolName` | `machine_env` | `machine_env` 的工具名 |
| `envTtlMs` | `120000` | 环境采集结果的缓存时长（毫秒），0 = 每次都重采 |
| `skills` | `true` | 是否注册插件自带的技能（`skills/` 目录） |

## 构建与测试

```bash
node scripts/build-helper.mjs      # Windows：编译 build/dshtool-capture.exe（csc，约 0.2 秒）
node test/smoke.mjs                # 冒烟测试：纯函数单测 + 真截一张屏 + 区域 + 窗口错误路径
node test/readonly-guard.test.mjs  # 只读守卫单测：钉住/幂等/非首轮/提示词/申请工具/多预设（16 个场景）
node test/agent-mode-guard.test.mjs # 智能体模式守卫单测：任务板首轮开启/幂等/子代理/提示词/工具拦截（11 个场景）
node test/skills-register.test.mjs  # 技能注册：skills/ 自动发现、source=bundled、每个技能都能解析
node test/skills.test.mjs           # 技能调用策略：手动触发、默认值、布尔写法、注册透传（6 个场景）
node test/lazy-skills.test.mjs      # 懒加载技能：frontmatter、目录扫描、手势、注入、命令协议（28 个场景）
node test/companion.test.mjs        # 陪伴终端：命令解析、主会话摘要、投影、提示词分区、派生（19 个场景）
node test/companion-config.test.mjs # 陪伴终端装配：精简预设、守卫预设列表、package.json 入口
node test/client-module.test.mjs    # 客户端模块：__ModuleLoader__ 注册、侧边栏行/面板/右栏标签、命令通道分支（16 个场景）
node test/machine-env.test.mjs      # machine_env：清单分类、探针失败降级、环境变量脱敏、渲染、缓存、scope 分发（9 个场景）
```

macOS 不需要构建步骤（系统自带 `screencapture` / `sips` / `osascript`），直接 `node test/smoke.mjs`。

`build/` 是产物目录，不入库（`.gitignore` 已忽略）。首次执行工具时若 exe 不存在或比 `.cs` 旧，会自动重编译。

## 实现说明

- **为什么自己编译 exe**：本机实测 PowerShell 子进程截图 1.35–1.59 秒/次（裸启动就 0.95 秒），csc 编译的 C# helper 只要 0.19–0.22 秒，且天然 DPI 感知。工具层端到端实测：整屏 284–302 毫秒（含落盘与附件），窗口截图约 382 毫秒。helper 由 `native/Capture.cs` 单文件编译，编译耗时约 0.2 秒，不引入任何打包链。
- **为什么截图先写 `build/.scratch` 再复制**：该 exe 位于工作区内时，Windows 侧只允许它写工作区内的路径（实测 D:\tmp、%TEMP% 都会返回 GDI+ 一般性错误）。所以 helper 只写自己目录下的临时文件，最终落盘由宿主机进程用 Node `fs` 完成。这样即使保存失败，图片仍能通过附件返回。
- **图片通路**：`ctx.attachments.saveImage()` 落成附件引用，`render` 返回 `[{type:'text'},{type:'image',attachment}]`，与官方 `read_image` 一致（`@deepseek-ai/dsh-tool-fs` 的 `imageReadContent`）。附件服务不可用时自动降级为只给路径。
- **窗口截图**：`PrintWindow` + `PW_RENDERFULLCONTENT`。被遮挡、非前台、比屏幕还大的窗口都能截；最小化窗口拿不到内容（DWM 不渲染），`restore=true` 时用 `SW_SHOWNOACTIVATE` 临时显示 → 截图 → 再最小化，全程不抢焦点，窗口会可见约 0.4 秒。
- **`bringToFront`（2026-11-18 新增）**：先把目标窗口切到前台（最小化的先 `SW_RESTORE`），用 `AttachThreadInput` 绕过前台锁、必要时 `SwitchToThisWindow` / topmost 抖动兜底；截完按原样交还——先把焦点还给原前台窗口（这一步失败时最后会模拟一次 Alt 按键解开前台锁，实测是唯一稳定生效的办法），再把原来最小化的窗口重新最小化。这样 GPU 合成窗口（`PrintWindow` 拿不到内容的）也能靠屏幕拷贝拿到正确画面，因为窗口此刻确实在最上层。会短暂抢焦点（实测约 0.4 秒），`ForegroundDenied` / `ForegroundRestoreFailed` 分别表示“切前台被拒”和“焦点还不回去”。
- **屏幕兜底加遮挡校验**：只有当目标窗口真的盖住截图区域（中心 + 四条边中点用 `WindowFromPoint`/`GetAncestor(GA_ROOT)` 过半命中）时才用屏幕拷贝，否则记 `ScreenFallbackSkippedOccluded`，不再静默截到压在上面的别的窗口。
- **DPI**：目标窗口是 DPI 不感知的老程序时，按它的 DPI 缩放级别修正位图尺寸，避免右下角出现大片留白。

## macOS 实现（2026-11-10 新增）

- **截屏**：`/usr/sbin/screencapture -x -t png`。整屏按 `NSScreen` 的 frame 算所有显示器的联合矩形，用 `-R` 一次截出（多显示器按桌面布局排布，显示器之间的空隙是黑的）；`monitor=N` 走 `-D N`（1 = 主显示器）。
- **区域**：`-R x,y,w,h`，坐标单位是**点**（Retina 上输出 2 倍像素），原点在主显示器左上角。
- **窗口**：JXA（`osascript -l JavaScript`）调 `CGWindowListCopyWindowInfo` 列出窗口，按「进程名精确 > 标题精确 > 标题前缀 > 标题包含 > 进程名包含」打分挑选，然后 `screencapture -o -l <CGWindowID>`（不带阴影）。`hwnd` 直接当 CGWindowID。
- **缩放/转档/统计**：`sips -Z` 缩长边，`sips -s format jpeg` 转档（质量 88），再把图缩到 24px 的 BMP 上采样算亮度和颜色集中度，纯色判定口径与 Windows helper 一致。
- **权限**：首次使用需要在「系统设置 → 隐私与安全性 → 屏幕录制」里勾选宿主 App（DeepSeek Harness）并重启。没授权时 `screencapture` 可能只截到壁纸、或返回退出码 1；后者会被归类成 `SCREEN_RECORDING_DENIED`，前者会被 `BLANK_CAPTURE` 拦住。

## 已知限制

- Windows 依赖 user32 / GDI+ / .NET Framework 4.x；macOS 依赖系统自带的 `screencapture` / `sips` / `osascript`。
- macOS 上最小化窗口**不能**自动恢复；而且系统 API 区分不了“最小化”和“在其它桌面/Space”，两者都会先返回 `WindowMinimized`，传 `restore=true` 才会尝试直接捕获（截到空白就归为 `BLANK_CAPTURE`）；窗口截图不带阴影。
- macOS 的窗口标题需要「屏幕录制」权限才读得到；没权限时只能按进程名匹配。
- 没有 `csc.exe` 时 Windows 退到 PowerShell 兜底：只有整屏能力，每次约 1.5 秒。
- 硬件加速视频、全屏独占游戏、DRM 保护内容、部分 UWP 应用可能截到黑图。
- 锁屏、UAC 提权弹窗期间截不到真实桌面。
- 跨虚拟桌面（Windows 多桌面）的窗口行为未验证。
- `bringToFront` 依赖系统前台锁规则，可能被拒绝（`ForegroundDenied`）；目标窗口是 always-on-top 时会留在最上层（`TopmostWindowStaysOnTop`），没法真正“退回后台”。
- `bringToFront` 会短暂抢焦点，别在用户打字、全屏游戏或演示时调用；它只保证“截完把前台还给原来的窗口”，不保证窗口的 z-order 完全复原。
- 屏幕兜底只在目标窗口确实盖在截图区域最上层时生效；被别的窗口遮住时给纯色图并带 `ScreenFallbackSkippedOccluded` 警告（宿主侧可能归类成 `BLANK_CAPTURE`）。
- 恢复/切前台后如果应用自己不重绘（例如部分 WinForms 程序用缓存位图恢复），等首帧轮询也等不到内容，仍可能截到白屏。

## 安装

profile 里按普通 bundle 安装（`link:` 指向本目录），宿主会读 `package.json` 的 `dsh.bundle.patch`：

```bash
# 方式一：插件管理器（推荐，热应用）
#   在 DSH 里执行 plugin_manager install_bundle target=link:<本目录绝对路径>

# 方式二：写进 profile 依赖后装
#   "dsh-purewhite-toolkit": "link:D:/Document/deepseek-harness/default-workspace/my-dsh/plugins/dsh-purewhite-toolkit"
#   pnpm install
```

安装后新开会话，模型工具列表里应出现 `screenshot`。

## 验证记录（2026-11-23，懒加载技能 hidden 模式）

- `node test/lazy-skills.test.mjs`：28/28 通过 —— frontmatter 解析、目录不存在返回空、坏条目分类（缺 SKILL.md / 无法解析 / 名字不合法 / 正文为空）、按 frontmatter name 反查、渲染格式逐字对齐宿主、`& " < >` 转义、手势（去重与顺序、`/usr/bin`、`5/8`、紧跟标点不匹配）、注入消息形状、pre-step（命中 / 未命中 / reject / 注册表让路 / 坏技能隔离 / 服务抛错时照常注入 / 热加载 / 大正文告警 / `enabled:false`）、命令协议、`open` 走注入的 spawn。
- `node test/client-module.test.mjs`：8/8 通过 —— 用假的 `window.__ModuleLoader__` 加载浏览器模块，`apply` 注册会话头部徽标、`sidebar.panellist` 行（id `lazy-skills`、order 40）与 `main` 面板（key `lazy-skills`），图标与面板在加载态能渲染；`runHostCommand` 的四个分支（无通道 / 无会话 / 先拿会话引用再发 / 引用拉不起来退回直发 / 引用超时直接报错）与 `parseListing` 的空描述、含 ` :: ` 描述、坏条目。
- `node --check lazy-skills.js`、`node --check client.js`：通过。
- 包导出：`createRequire(profile 目录).resolve('dsh-purewhite-toolkit/lazy-skills')` 命中 `lazy-skills.js`；导入后 `apply` 挂上 1 个 `agent/pre-step` 监听、注册 1 个 `lazy-skill` 命令，空目录 `list` 返回协议首行。
- `cordis.patch.yml`：用宿主自带的 js-yaml（补 `!!js` 自定义标签）解析通过，3 个 insert 块，第一个含 `purewhite-toolkit` 与 `lazy-skills` 两行。
- 源码核对：`dsh-client-ui-input-trigger` 的 `adjudicate()` 对没有 source 认领的行返回 `undefined`（走默认提交），`dsh-client-ui-commands` 的 `matchEnter()` 对未知命令名返回 `undefined` —— 所以未知 `/名字` 会作为普通 prompt 发给模型，这是方案成立的前提。
- 回归：`skills-register`、`skills`(6)、`lazy-skills`(28)、`client-module`(8)、`policies`(11)、`readonly-guard`(13)、`agent-mode-guard`(11)、`smoke` 全部 exit 0（`smoke` 的文件名是 `test/smoke.mjs`，不是 `.test.mjs`）。
- 2026-11-23 追加：面板改成 `sessions.using` 先拿会话引用再发命令（面板不是会话视图，切过来之后对话视图已卸载），并加 12s / 6s 超时与 `remote= / session= / using=` 诊断；`boot`（还没发起）与 `loading`（已发起在等）分开显示。宿主侧确认 `include:lazy-skills` 已挂载且 `fiberPhase=active`。
- 2026-11-23 追加：`ctx.remote.commands` 是 cordis 的嵌套服务，不声明 `inject: ['remote.commands']` 直接点属性会被拒绝（`cannot get property "remote.commands" without inject`）。客户端模块的 inject 已补上，取通道时优先 `ctx.get('remote.commands')`，退一步才走 `ctx.remote.commands`。
- 未验证：重载插件并刷新页面之后的实机行为（侧边栏入口是否出现、面板能否取到目录、输入 `/名字` 是否真的注入）。

## 验证记录（2026-11-09，本机 Windows 11 / DSH 0.2.2-rc.1）

- 新开会话（独立 agent）验证：工具列表出现 `screenshot`；调用 `target=screen, save=false, scale=0.4` 后模型收到的是 image 内容块（1024x640、223715 字节、image/png），不是只有文字和路径。这条同时证明第三方 bundle 里 `ctx.get('attachments')` 可用。
- 整屏、指定窗口（Chrome / VS Code / 资源管理器 / 微信）、最小化窗口 `restore=true` 均截到真实内容。
- 最小化窗口不加 `restore` 返回 `WindowMinimized`，错误信息里带可见窗口候选标题。
- 默认落盘位置：不传 `outDir` 时写到会话工作目录根，文件名 `screen-YYYYMMDD-HHmmss.png`。
- PowerShell 兜底路径可用（仅整屏，800x500 验证通过）。
- 端到端耗时：整屏 284–302 毫秒，窗口 382 毫秒。

## 验证记录（2026-11-10，本机 macOS 26.6 / DSH 0.2.2-rc.1）

- `node test/smoke.mjs` 全部通过：整屏 1176x764（scale=0.4）、区域 200x120（200x120 点 × 2 倍 ÷ 2）、相对目录、窗口不存在、`save=false`、BMP 统计单测、窗口匹配优先级单测、错误归类单测。
- 手动验证：`target=window, window="DeepSeek Harness"` 命中宿主窗口（CGWindowID 181，1280x820 点）；`hwnd=181` 同样命中；`target=screen, monitor=1` 可用；`format=jpeg` 正常（sips 质量 88）；越界 region 返回 `RegionOutsideScreen`。
- 宿主热加载后 `screenshot` 工具可直接调用（截图内容块正常返回）。

## 验证记录（2026-11-18，插件自带技能：blackboard）

- `node test/skills-register.test.mjs`：假 ctx 走 `apply()`，`skills.register` 收到 `blackboard` 与 `sync-config`，`source=bundled`，路径都指向 `skills/<名字>/SKILL.md`——新增 `skills/blackboard` 目录不用改 `index.js` 就会被发现。
- 从 `skills/blackboard/scripts/bb.py` 实跑（持久化 profile + CDP 9222）：启动后端口监听；`status` 返回 `logged_in`（页面标题 `Courses`）；`goto` 打开 COMP1312 `outline` 与 `announcements` 均返回正文，公告 3 条、最新 `10/11/2026`；`close` 后 9222 释放。
- Playwright 截图在 Ultra 首页偶发 30 秒字体等待超时，已给 `bb.py --shot` 加 CDP `Page.captureScreenshot` 回退，复测 3.7 秒出图（119,864 字节）。
- 注册发生在插件加载时：当前宿主进程还没重载，把 `dsh-purewhite-toolkit` 关一次再开（或重启 DSH）之后，`/blackboard` 才会出现在技能与命令菜单里。

## 验证记录（2026-11-18，插件自带技能：create-in-purewhite）

- `node --check index.js`、`node --check test/skills.test.mjs`：通过。
- `node test/skills.test.mjs`：6/6 passed——create-in-purewhite 解析为 `modelInvocable=false`、`userInvocable=true`；sync-config 保持默认双开；布尔写法 `yes/no`、引号、行尾注释、`1/0` 都能识别；非法值与旧驼峰键抛错；`apply` 把 `invocation` 与 `resourceBase=<插件根>` 传给 `skills.register`；`skills: false` 不注册任何技能。
- `node test/skills-register.test.mjs`：`skills.register` 收到 `blackboard`、`create-in-purewhite`、`sync-config`，`source=bundled`，路径都在 `skills/<名字>/SKILL.md`。
- `node test/policies.test.mjs` 11/11、`node test/readonly-guard.test.mjs` 13/13、`node test/agent-mode-guard.test.mjs` 11/11、`node test/smoke.mjs` 全部通过。
- `npm test`：构建 helper（已最新）+ 注册 + 6 个技能用例 + 冒烟全部通过。
- `npm pack --dry-run`：28 个文件，包含 `skills/create-in-purewhite/SKILL.md`，新技能随包发布。
- 基线对照：在普通项目里不调用本技能、直接要 `weekly-plan` 技能时，子代理把文件写进了该项目 `.dsh/skills/`；带 `/create-in-purewhite` 注入后，子代理把同类技能写进了工具集 `skills/`，普通项目目录保持不变。
- 未验证：当前宿主进程尚未重载插件，`/create-in-purewhite` 还没出现在 `/` 菜单与真实注入流程里。需要在插件管理器里把 `dsh-purewhite-toolkit` 关一次再开（或重启 DSH）后，在新会话里确认：模型技能目录不出现该技能、输入 `/create-in-purewhite` 能注入、`skill` 工具加载它报 `not available for model invocation`。

## 验证记录（2026-11-18，bringToFront）

- 探针：`.scratch/front-feature/FrontProbe.exe`（原生 Win32 窗口，自绘渐变色块，启动后不抢焦点显示、900ms 自己最小化）+ `StateProbe.exe`（读 `GetForegroundWindow` / `IsIconic`）+ `FgDebug.exe`（8 种前台切换策略对照）。
- 前台切换策略对照（Win11 26H1 / build 28000）：`AttachThreadInput` + `SetForegroundWindow`、`SwitchToThisWindow`、topmost 抖动、`AttachThreadInput` + `SwitchToThisWindow`、先抬 z 序再 `SetForegroundWindow` 全部失败；只有「模拟一次 Alt 键解开前台锁 + `SetForegroundWindow`」能把焦点还回去（`FgDebug.cs` 的 A–H 输出，F 成功）。
- 最小化窗口：`--front 1` 439ms 完成；`foregrounded=true`、`focusRestored=true`，截图 840×630、101 色（有内容），窗口截完回到最小化，`GetForegroundWindow` 前后一致。
- 可见但被压在后面的窗口：461ms；`foregrounded=true`、`focusRestored=true`，窗口保持打开，前台回到原来的窗口。
- 工具层 `createScreenshotTool().execute({ target:'window', hwnd, bringToFront:true, save:false })`：`capture.foregrounded/focusRestored` 都为 true，渲染文本含 `restored-from-minimized, brought-to-front`，warnings 里没有 `ForegroundDenied` / `ForegroundRestoreFailed`。
- `node scripts/build-helper.mjs --force`、`node test/smoke.mjs`（含新增的参数拼装断言）、其余 5 个测试文件全部通过。
- 实现过程中修掉的问题：① 只做 `AttachThreadInput` 时可见窗口场景 `ForegroundRestoreFailed`（焦点留在目标窗口），对照实验后补了 Alt 解锁兜底；② 「先最小化、再还焦点」会让 Alt 解锁事件落到别的程序上，已改成「先还焦点、再最小化」。
- 未验证：没有在真实第三方 GPU 应用（Chromium / UWP）上跑 `bringToFront`，测试窗口是原生 GDI 程序；这些应用的前台重绘时序可能更慢。

## 验证记录（2026-11-25，machine_env）

- 单测 `node test/machine-env.test.mjs`：10 个场景通过——常用清单分类、采集有/无、探针整体失败降级、环境变量白名单与脱敏（名字含 TOKEN / PASSWORD 的变量被丢弃）、summary / tool / path 三种渲染、缓存命中与 `refresh` 强制重采、scope 分发与 `MISSING_NAME` / `ToolNotFound`、配置默认值、Windows 探针脚本防回归断言。
- 真机实测（Win11 build 28000）：43 个常用工具里 18 个在 PATH 上，版本全部采到；node v24.18.0、npm 11.16.0、git 2.55.0.windows.3、code 1.129.1、winget v1.29.290、dotnet 10.0.302、nvidia-smi 驱动 591.86，与直接跑命令得到的结果逐项一致。
- 耗时：首次采集 3665 ms，缓存命中 0.00 ms，`refresh: true` 3732 ms。
- 实现过程中修掉的问题（都是真机才暴露、假探针测不到）：
  1. 用 `| Select-Object -First 1` 截断版本输出会把 `$LASTEXITCODE` 污染成 -1，git 的版本因此一直判定失败；
  2. 同一个原因让 `$raw` 保留上一轮的值，npm 报出了 git 的版本号（版本串台）；
  3. `$ErrorActionPreference = "SilentlyContinue"` 下 `2>&1` 的 stderr 记录会被吞，java、npm 走 stderr 的版本输出拿到 0 行。
  以上统一改成 `@(& cmd /c "...")` 收集全部输出、每轮重置 `$ver`，并加了防回归断言锁住这三条。
- `npm test`：构建 helper + 前面 7 个测试文件 + machine_env 10 个场景 + 冒烟测试全部通过，退出码 0。
- 未验证：当前宿主进程尚未重载插件，`machine_env` 还没出现在真实会话的工具列表里。把 `dsh-purewhite-toolkit` 关一次再开（或重启 DSH）后，需要在会话里确认：工具列表出现 `machine_env`，`scope=summary` 的返回与本记录一致，`scope=tool name=python` 能查到清单外的工具。

## 修复记录（2026-11-25，工具 schema 被宿主拒收导致整插件加载失败）

- 现象：插件管理器里 `include:purewhite-toolkit` 是 `enabled=true` 但 `fiberPhase=failed`，`diagnostic` 指向 `machine_env` 的返回 schema。主插件没加载，`screenshot`、`machine_env` 与三个内置技能（`sync-config`、`blackboard`、`create-in-purewhite`）一起消失；同 bundle 的 `lazy-skills`、`policies`、`companion`、`readonly-guard`、`agent-mode-guard` 是独立插件行，不受影响，所以写作规范、陪伴终端和懒加载技能还在。
- 根因：宿主 `@deepseek-ai/dsh-tools` 的 JSON Schema 子集只接受单一 `type` 字符串、布尔 `additionalProperties`，可空字段要用 `oneOf`。`machine-env.js` 里 `ENV_TOOL_VALUE_SCHEMA` 的 `path` / `version` 写成 `type: ['string', 'null']`，`OUTPUT_SCHEMA.report.vars` 写成对象式 `additionalProperties: { type: 'string' }`，三处都在子集外，校验器拒收整条插件。
- 修法：`path` / `version` 改成 `oneOf: [{ type: 'string' }, { type: 'null' }]`；`vars` 改成 `additionalProperties: true`。
- 验证：
  - 从 `app.asar` 提取宿主真实的 `@deepseek-ai/dsh-tools` 校验器（`lib/types/json-schema.js`），对 `machine_env` 与 `screenshot` 的 `parameters` / `output.schema` 四组对象跑 `assertSupportedJsonSchema` 与 `assertObjectJsonSchema`，全部通过。
  - 插件管理器把 `include:purewhite-toolkit` 关一次再开：`fiberPhase` 从 `failed` 变为 `active`。
  - 当前会话技能目录重新出现 `blackboard`、`sync-config`；`create-in-purewhite` 仍是 `disable-model-invocation`，按设计不进模型目录，只保留 `/create-in-purewhite` 手势。
  - 假 ctx 跑 `apply()`：`tools.register` 收到 `screenshot` 与 `machine_env` 两条定义，均带 `parameters` 与 `output.schema`。
  - 回归：`node --check index.js`、`node --check machine-env.js` 通过；`machine-env` 单测全过；`skills-register`（blackboard、create-in-purewhite、sync-config）、`skills` 6/6、`lazy-skills` 28/28、`policies` 11/11 通过。
- 未验证：重载是在当前会话内做的，`machine_env` 的真实调用还没跑。下次新开会话确认工具列表出现 `screenshot` 与 `machine_env`，并跑一次 `scope=summary` 对照上面的真机实测数据。
