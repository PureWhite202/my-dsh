# 自用 DSH 插件与配置

本机（Windows）DSH 环境的存档，Mac 上照单取用。

约定：自制或改过的进 `plugins/`、`skills/` 打包；没改过的只建目录放 `SOURCE.md` 指向上游。

## 插件

| 目录 | 做什么 | 来源 |
| --- | --- | --- |
| [dsh-turn-chime](plugins/dsh-turn-chime/) | 一轮结束、模型反问时各响一声；Windows 上结束音同时闪任务栏并保持高亮 | 自制 |
| [dsh-auto-archive](plugins/dsh-auto-archive/) | 启动时归档闲置会话 | 自制 |
| [dsh-purewhite-toolkit](plugins/dsh-purewhite-toolkit/) | 自用工具集：machine_env、只读与智能体模式预设、技能懒加载、证据优先与写作规范注入 | 自制 |
| [dsh-mnemon](plugins/dsh-mnemon/SOURCE.md) | 可插拔的上下文与记忆层：source、strategy 组合，带分层记忆与自演化技能 | npm 0.5.68 |
| [dshmarket](plugins/dshmarket/SOURCE.md) | 插件市场：浏览、搜索、一键安装社区插件 | npm 1.88.2 |
| [ds-harness-remote](plugins/ds-harness-remote/SOURCE.md) | P2P 端到端加密远程访问 DSH 工作区 | npm 0.6.11 |
| [dsh-redo](plugins/dsh-redo/SOURCE.md) | 编辑或重试已发送的用户消息，原地重新生成 | npm 0.7.1 |
| [yue2-studio-mcp](plugins/yue2-studio-mcp/) | 把本机 YuE2 Studio 的按钮接成 MCP 工具（`mcp__yue2__*`） | 自制 |

`dsh-talk-map-local`（会话地图本地大改版 v0.1.23）于 2026-11-17 从仓库移除：本机现用源码在 `default-workspace\dsh-talk-map`，需要历史版本时从 git 历史取（移除前最后一个提交 `e817cef`）。

2026-11-24：移除 `plugins/dsh-genui`、`plugins/dsh-memory-evolve` 两个只含来源记录的目录（本机均未安装）；新增 `plugins/dsh-mnemon`（npm 来源记录）与 `plugins/yue2-studio-mcp`（自制 bundle，源码入库）。`dsh-balance-strip`（npm 0.1.5，上游 github.com/CPHWQ/dsh-balance-strip）按需暂不入库；2026-11-25 核对本机 desktop profile 的依赖与 `node_modules`，已无此包。

2026-11-28：`dsh-mnemon` 升到 0.5.56、`dshmarket` 升到 1.85.0、`ds-harness-remote` 升到 0.6.8；`dsh-purewhite-toolkit` 移除 `screenshot` 工具，`native/` 下的 C# helper 与 `scripts/build-helper.mjs`、`build/dshtool-capture.exe` 一并删除。

2026-12-03：`dsh-mnemon` 升到 0.5.59、`dshmarket` 升到 1.85.2、`ds-harness-remote` 升到 0.6.9；补记 `plugins/dsh-redo`（npm 0.4.4，本机早已安装，之前仓库里没有任何记录）；`dsh-purewhite-toolkit` 的 `client.js`、`README.md`、`test/client-module.test.mjs` 同步本机版，补上陪伴会话标签的修复——`sessions.retain` 必须带 `facets: { conversation: true }`，少了它标签体里是一个没有消息、也没有输入框的空对话区，同时新增「正在打开陪伴会话…／陪伴会话没能打开」两条文案与 `failureText()`。

2026-12-04：补记 `plugins/dsh-direct-human-style`（npm 0.2.1，本机 2026-12-04 04:17 装进 desktop profile，此前仓库里没有任何记录）；README 补 `music-studio` 懒加载技能说明；`config/AGENTS.md` 同步本机版，把「只提问时不要改代码」重写成「默认为提问，没有明确指令就不动手」，从 2 行扩到 7 行。

2026-12-04（续）：`dsh-turn-chime` 升到 0.2.0，结束音响的同一刻闪 Windows 任务栏并保持高亮到点回窗口，新增 `assets/flash-taskbar.cs`、`assets/build-flash-exe.ps1`、`assets/flash-taskbar.ps1`，配置项 `highlight`、`flashCount`、`flashProcess`、`flashCommand`，测试补三例（提问音不闪、结束音闪、`highlight=false` 不闪）；`dsh-purewhite-toolkit` 的陪伴会话标签体改用宿主 `conversation.content` 工厂直接渲染，不再借 `sidebar.chat.conversation` 插槽——2026-12-03 那台机器的运行态里这个插槽没有占用者，`renderSlot` 出来是空的，标签里一片空白；`client.js`、`README.md`、`test/client-module.test.mjs` 同步本机版。

2026-12-09：`dsh-mnemon` 升到 0.5.60、`dshmarket` 升到 1.86.0；两条记录此前停在 0.5.59、1.85.2，本次按本机 desktop profile 与 `node_modules` 的实装版本对齐。

2026-12-23：删除 `plugins/dsh-direct-human-style`、`plugins/superpowers-dsh` 两个本机未安装插件的记录；`config/AGENTS.md` 同步本机版（新增「前台键鼠红线」并重写「证据优先，减少幻觉」）；`dsh-mnemon` 升到 0.5.68、`dshmarket` 升到 1.88.2、`ds-harness-remote` 升到 0.6.11、`dsh-redo` 升到 0.7.1，按本机 desktop profile 与 `node_modules` 的实装版本对齐。

## 技能

| 目录 | 做什么 | 触发 |
| --- | --- | --- |
| [plugins/dsh-purewhite-toolkit/skills/sync-config](plugins/dsh-purewhite-toolkit/skills/sync-config/SKILL.md) | 对比本机实装环境与云端仓库的插件、技能、全局指令差异；拉取/推送方式写在正文里 | `/sync-config`，或说「对比本机和云端」「同步个人配置」 |
| [plugins/dsh-purewhite-toolkit/skills/blackboard](plugins/dsh-purewhite-toolkit/skills/blackboard/SKILL.md) | 南安普顿 Blackboard Ultra 课程资料：SSO 登录、公告与大纲取数、文件下载与 Panopto 配方 | `/blackboard`，或明确点名该站点要读 / 下载 / 核对课程资料 |
| [plugins/dsh-purewhite-toolkit/skills/create-in-purewhite](plugins/dsh-purewhite-toolkit/skills/create-in-purewhite/SKILL.md) | 收口规则：本轮要新建或改写的功能、技能、工具、提示词、Agent 预设，一律在本插件里实现并随插件打包 | `/create-in-purewhite`（`/` 后跟空格或行尾），不进模型技能目录 |

插件自带的技能随插件加载时注册（`ctx.skills.register`），不需要单独软链；`skills/` 下每个子目录一个技能，加目录就会被发现（`index.js` 自动扫描）。`create-in-purewhite` 的 frontmatter 写了 `disable-model-invocation: true`，只保留 `/` 手势入口。

`ppt-master`（v6.10.0）属于懒加载技能：放在本机 `~/.dsh/lazy-skills/` 下（`lazy-skills` 模块默认扫描 `$DSH_HOME/lazy-skills`，没有就是 `~/.dsh/lazy-skills`），由 `/ppt-master` 手势触发、现读现注入，不进模型技能目录。整包约 38.6 MB、13098 个文件，不入库；仓库只保留这条说明。

`music-studio`（v0.2.1，上游 github.com/jypjypjypjyp/dsh-music-studio）同样走懒加载：2026-11-27 19:25 手工放进 `~/.dsh/lazy-skills/music-studio`，只取了上游的 `SKILL.md`（18607 字节），旁边附一份 `INSTALL-NOTE.md` 记来源、git blob `2e17630a227c3b9fc36a50ee0a81aabbb16f83a2` 与落盘 sha256，`SKILL.md` 逐字未改。目录共 2 个文件、约 20 KB，不入库。它假设宿主注册了 `play_score`、`score_new`、`score_read`、`score_edit`、`score_export` 五个工具，本机只装了技能半边，所以乐谱结构、32 音色、拍号与律动规则可用，最后一交（播放卡、逐格体检、导出 WAV）会失败。更新时重下同一个 raw 地址覆盖 `SKILL.md`，懒加载每次触发重新读盘，不用重启。

2026-11-18：`dsh-purewhite-toolkit` 新增 `blackboard`（南安普顿 Blackboard Ultra 取数）与 `create-in-purewhite`（新建能力收口到本插件）两个内置技能；`index.js` 现在会读 frontmatter 的 `disable-model-invocation` / `user-invocable` 并传进 `skills.register`，同时带上 `resourceBase`（插件根目录）。

`humanizer-zh` 的历程：2026-11-09 从技能移到全局指令（正文并入 `config/AGENTS.md` 与 `~/.dsh/AGENTS.md`），2026-11-10 11:27 又从全局指令整段移除（本机备份 `~/.dsh/backups/AGENTS.md.before-remove-humanizer-20261110`）。需要原文时：`git show 28802bc:config/AGENTS.md` 取合并后的正文，`git checkout c8b7fa5 -- skills/humanizer-zh` 取最初的技能目录。

2026-11-17：`config/AGENTS.md` 里的「证据优先，减少幻觉」与「写作规范（Humanizer-zh 分类版）」两块移到 `dsh-purewhite-toolkit` 插件的 `prompts/`，由插件的 `policies` 模块经系统提示词注入；AGENTS.md 只保留前面几节，写作规范的「来源」小节不再保留。旧版全文：`git show 922268f:config/AGENTS.md`。

`codex`/`grok`/`hermes`/`kimi-cli-calling` 与 `memory-consolidate` 原本由 `dsh-memory-evolve` 启动时同步到 `~/.agents/skills`，不在仓库存储。该插件于 2026-11-24 从仓库移除，本机也确认未安装；`~/.agents/skills/memory-consolidate` 这份残留同日删除，备份在 `~/.dsh/backups/skills/memory-consolidate-20261124`。

## 配置

只存全局提示词。profile 的 `cordis.patch.yml` 与插件清单（原 `config/plugins.json`）不再入库：它们含本机路径与机器偏好，还会被插件管理器、设置页写回，各机各自维护。

| 文件 | 对应 |
| --- | --- |
| [config/AGENTS.md](config/AGENTS.md) | `~/.dsh/AGENTS.md` |
