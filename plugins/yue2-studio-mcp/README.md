# YuE2 Studio 连接

把本机运行的 **YuE2 Studio** 接进 DeepSeek Harness：工作室里的每个按钮，智能体都能通过同名工具按一遍，效果和你在窗口里点是一样的，而且你在这边看得见它动了什么。

## 它连到哪里

- 端点：`http://127.0.0.1:8791/mcp`（YuE2 Studio 设置 → 智能体（MCP）里显示的那个地址）
- 传输：Streamable HTTP
- 工具前缀：`mcp__yue2__`

## 使用前

1. YuE2 Studio 已经启动。
2. 在「设置 → 智能体（MCP）」里确认连接开关是打开的，右侧显示「窗口已连接」。
3. 端口如果改了，要同步改这个包的 `cordis.patch.yml` 里的 `url`，然后重载插件。

## 怎么用

- 先问状态，再下指令。`studio_status` 一句话说清工作室现在在忙什么：歌曲任务、翻唱、分轨、MIDI 转录、音频处理、数据集准备到哪一步、训练的第几步和 loss。
- 等任务不要反复轮询，用 `studio_wait`，一次最多等 55 秒，没等到就再叫一次。
- 生成的成果会出现在 YuE2 Studio 的窗口和音乐库里，host 这边只拿到任务的文字结果和文件路径。

## 限制

- **Studio 必须开着。** 关掉之后连接断开，工具还留在列表里，但调用会失败；客户端会自动重连（0.5 秒起步，退避到 30 秒），连续 10 次失败后停止，直到重载配置或重启 Harness。
- 单次工具调用默认 60 秒超时，训练这类长任务要用 `studio_wait` 分段等。
- MCP 的资源是读的时候才取；MCP 的提示模板不支持。
- 这个包只做连接，不改 YuE2 Studio 自己的任何设置。

## 文件

- `cordis.patch.yml` — 插入的插件行与连接参数
- `locale/en.json`、`locale/zh.json` — 插件管理里的标题和说明
- `README.md` — 本页
- `icon.svg` — 图标

---

# YuE2 Studio connection

Bridges the locally running **YuE2 Studio** app into DeepSeek Harness over Streamable HTTP at `http://127.0.0.1:8791/mcp`. Tools arrive as `mcp__yue2__<name>` and run the same code as the studio's buttons, so the user sees every change in the studio window.

The studio must be running with its connection enabled in Settings → Agent (MCP). Call `studio_status` first, and use `studio_wait` instead of polling. If the app closes, the connection drops and reconnects with exponential backoff (0.5 s up to 30 s); after ten consecutive failures the client stops until the configuration is reloaded or the harness restarts. Each tool call has a 60-second timeout by default, so long training runs should be waited on in successive `studio_wait` calls.
