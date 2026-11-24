# 陪伴终端（右侧边栏会话标签）设计

日期：2026-11-24（第 3 版定稿，按用户与独立审查意见修订）
状态：待用户确认后进入实施计划
范围：`dsh-purewhite-toolkit` 新增一个宿主模块 `companion.js`、一个右侧边栏标签类型及其面板、一个 `/companion` 宿主命令

## 修订记录

第 1 版留下六处需要作者回答的问题，本版的处置：

| 问题 | 处置 |
| --- | --- |
| 模式以地址还是日志为准、切模式后标题怎么变 | 收窄为「模式在创建时固定」，见 4.3 |
| 客户端能否对子会话发命令 | 不能：会话控制器对 `origin: 'subagent'` 有所有权围栏。所有命令改为对主会话执行，见 4.6 |
| `agentPresetFallback` 语义 | 删除该配置，改为失败即关闭，见 5.1 |
| 陪伴会话占子会话名额、可被主 Agent 看见 | 事实保留并写进 7.3；本版不规避 |
| 自动同步的触发点 | 同步机制整体换掉：改为每次请求前由运行时上下文提供当前窗口，见 4.4 |
| 只读预设的工具面大于「只输出文字」 | 新增精简预设 `companion`（去掉派子会话、工作流、定时任务、目标、插件管理），见 7.2 |

第三版按用户 2026-11-24 的追加要求改了三处：

1. 模式不支持中途切换（已按第二版的收窄执行）。
2. 陪伴会话改用新增的精简预设，不再直接用 `readonly`。
3. 思考不再是「关掉」而是「只隐藏已结束的」：思考强度跟随发送前选择的推理等级，生成过程中正常渲染，一轮结束后隐藏思考、只留最终输出；面板再加一个历史折叠栏，只放最终输出。

## 1. 背景与目标

需求原话（2026-11-24）：

> 我想在右边的侧边栏里再添加一个终端，这个本质其实就是一个新对话，下面是对话框上面是输出框。这个终端可以全程看到当前主会话的完整记录。这个终端会隐藏思考过程（代码层面实现就行）。有两个模式，一个是计划模式，一个是询问模式（不用做一个大模式，就多加一个选择栏就行）。会额外注入提示词，计划模式就是能根据我想要实现的功能询问具体细节，然后输出一个清单。询问模式就是我可以根据主对话的完整记录里面正在干的事情或者项目进行提问，然后大模型回答。

补充确认：会话先按「直接用现有只读模式」落实，随后按第三版要求改为基于 `readonly` 精简出的 `companion` 预设（见 7.2）。

要解决的问题：主会话正在干活时，用户常有「这句话什么意思」「你还记得之前定的方案吗」「帮我理一下接下来做哪几步」这类问题。直接问主会话会打断正题，回答还会混进主会话记录。需要一条**不污染主对话**的旁路。

目标：

1. 右侧边栏多一种标签，和终端、文件、浏览器并列；标签里是「上输出、下输入」的对话。
2. 这段对话是一个**真实的新会话**（独立日志、可续聊、流式输出、可停止），不是一次性问答接口。
3. 陪伴会话每次请求都能拿到主会话当前的记录窗口。
4. 面板顶部有模式选择：计划 / 询问，两者注入不同提示词。
5. 思考只在生成过程中显示；一轮结束后隐藏思考，只留最终输出。
6. 陪伴会话跑在只读模式下：能读整台电脑，不能改文件，不能跑写盘命令，不能提权。

非目标（本版不做）：

- 陪伴会话动手执行（改文件、跑命令、提交）。
- 把主会话记录做成分页 UI 供用户翻阅。记录只进模型上下文。
- 跨会话共享一个陪伴终端。陪伴终端绑定在主会话上。
- 中途切换模式（见 4.3 的取舍）。
- 用模型摘要主会话历史。本版只做「按条截断的原文窗口」。

## 2. 方案取舍

| 路线 | 做法 | 结论 |
| --- | --- | --- |
| A 借壳 | fork 子会话，直接用内置「子智能体对话」标签打开 | fork 会把继承的主会话历史一起渲染在面板里，且没有模式栏。不采用 |
| **B 自建标签** | spawn 子会话，主会话记录作为运行时上下文注入；客户端自建标签 | **采用** |
| C 混合 | fork 拿原生历史，面板过滤继承记录 | 要改内置对话渲染，风险最大。不采用 |

选 B 的理由：spawn 子会话不继承父会话历史，面板里只有问答本身；上下文以运行时上下文形式提供，天然增量、可去重、可追溯；标签与模式栏都归我们控制。

代价（如实记录）：新开一个陪伴终端会在主会话里留一行命令回执（4.6）；主会话记录每次变化会往陪伴会话里追加一条 `<system-reminder>` 形态的上下文消息（4.4）。

## 3. 已核实的宿主事实

以下都读过当前安装版本（`@deepseek-ai/dsh` 0.2.2-rc.5，Desktop 的 `app.asar` 内）的 README 与源码：

| 事实 | 出处 |
| --- | --- |
| 右栏标签类型的注册面：`ctx.sidebarRightTabs.register({ id, kind, patterns?, multiple?, priority?, canOpen?, title, guide? })`；`guide` 项渲染成开始页卡片 | `dsh-client-ui-sidebar-right/src/client/tab-registry.ts:94-139` |
| 标签体插槽 `sidebar.right.pane.tab` 按 `definition.id` 分派；标题插槽 `sidebar.right.pane.tab.title` 可选，未注册标题时用打开时抓取的 `title(address)` | 同包 `src/client/contract/slots.ts:52-77`、README「Titles are fixed at open time」 |
| 终端标签就是这个形状：`multiple: true` + 卡片（主按钮 + 下拉菜单）+ 体 + 标题座位 | `dsh-client-ui-sidebar-terminal/src/client/index.ts:72-102`、`TerminalGuide.tsx:32-83` |
| 在右栏标签里渲染一整段对话有先例：注册资源 + `SessionProvider` + `sidebar.chat.conversation` 插槽 | `dsh-client-ui-subagent/src/client/sidebar-chat/index.tsx:102-198` |
| 任何插槽条目都拿到 `renderFactorySlot`；注册时声明了 `children` 才额外拿到 `renderSlot` 与 `SessionProvider` | `dsh-client-ui-renderer/src/client/scoped-slots.tsx:591-641` |
| `renderSlot(key)` 只是按 key 全局取条目渲染，`children` 是「本条目拥有这个子插槽」的声明，不绑定具体注册者 | 同文件 `:72-92` |
| 宿主有 `dsh-subagent` 服务与 `spawn`/`fork` 提供方 | `dsh-base/cordis.patch.yml:363-382` |
| `ctx.subagents.startActivation({ provider, label, prompt, parent, signal, delivery, agentOptions? })` → `{ childId, name, messageId?, result, dispose }`；本地子会话可续聊、可冷恢复 | `dsh-subagent/src/types.ts:28-66`、README「Local and external children」 |
| spawn 接受独立 `agentPreset`，fork 不接受 | `dsh-subagent/README.md:74` |
| 子会话自己的日志里有 `subagent/descriptor` 事件，continuable 记录必带 `label`，在首轮首个请求之前写入 | `dsh-subagent/src/descriptor.ts:38-86`、`src/catalog.ts` 注释 |
| 父会话的 `subagentCatalog` 投影列出直接子会话：`{ id, createdAt, mode, label, name? }` | `dsh-subagent/src/catalog.ts:90-140` |
| 子会话 `header.parentSession` 记录直接父会话 | `dsh-session/README.md:32` |
| `ctx.sessions.get(id)` 取活会话；`session.deriveMessages()` 给出模型可见历史（带缓存）；`session.seq` 读日志长度 | `dsh-session/README.md:32-64` |
| `ctx.agents.get(sessionId)` 按会话 id 取活 Agent（id 即会话 id） | `dsh-agent/src/index.ts:155, 580` |
| 宿主命令 `ctx.commands.register({ name, description, input, handler })`，handler 收到 `{ agent, rawInput, attachments, signal }` | `dsh-commands/README.md:30-50` |
| `command/run` 带命令名与参数，`command/done` 只带 `{ commandId, kind, text? }`——两者要用 `commandId` 配对 | `dsh-commands/src/index.ts`（审查者核对） |
| 会话控制器对 `origin: 'subagent'` 应用所有权围栏，作用于「其它 Remote 命名空间用到的 Typert Agent / Session 查找」 | `dsh-api-session-controller/README.md:38` |
| `agent/pre-step` 里改写的 `messages` 只进本次请求，不落日志（step 只追加 `step/start`） | `dsh-agent-loop/src/agent.ts:289-323` |
| 动态上下文是官方机制：`systemPrompt.context({ text: (context) => string })`，每次组装重读；相同内容不重复追加；变化时以 `<system-reminder>` 快照追加一条 user 消息，并声明「替换更早的版本」 | `dsh-agent-loop/src/runtime-context.ts:120-181`、`dsh-system-prompt/README.md:54-70` |
| 本仓库 `readonly-guard.js:66-81` 已经用这个机制按会话动态返回文本（非只读返回空串），是现成先例 | 本仓库 |
| 投影服务：`const handle = await ctx.sessionProjections.register(def)`，之后 `handle.stateOf(session)` 同步读 | `dsh-session-projection/README.md:58` |
| 客户端执行宿主命令：`ctx.remote.commands.execute(sessionId, line, [])` | 本仓库 `client.js:222-250` |
| 客户端读投影：`ctx.sessions.refreshProjections(id)` + `ctx.sessions.list.getSnapshot().projectionsBySession[id].values...` | `dsh-client-ui-subagent/src/client/index.ts:65-81` |
| 「只读模式」预设 id 为 `readonly`，首轮由 `readonly-guard` 把沙箱钉成 `read-only`、审批钉成 `never` | 本仓库 `cordis.patch.yml:26-159`、`readonly-guard.js:84-93,157-174` |
| 思考块的 DOM 标记：根节点 `data-variant="think"`、`data-state="running" \| "ok"` | `dsh-client-ui-chat/src/client/chat/ReasoningRow.tsx:86-93` |
| 宿主的 Markdown 渲染（`MarkdownText`）在 `dsh-client-ui-primitives` 里，不对外暴露为插槽或 Factory | `dsh-client-ui-chat/src/client/chat/AssistantMarkdown.tsx:5` |

仍需实测、已在第 10 节留退路的点：自建标签能否复用内置对话渲染、内置输入框是否自动路由到 `subagents/prompt`、`subagent/descriptor` 在首个请求组装时是否已可读、思考块的语义属性在运行版本里是否如源码所示。

## 4. 行为规范

### 4.1 入口与标签

- 开始页一张卡片「陪伴终端」，卡片上并排两个按钮：「询问模式」与「计划模式」，各开一个对应模式的标签。不做下拉菜单：宿主的下拉/菜单组件没有对外暴露，自绘要自己处理焦点与外部点击，两个按钮更省也更好点。
- 标签地址：`dsh-resource://companion/session/<childSessionId>?mode=plan|ask`。地址在标签生命周期内**不变**。
- 标签类型 `multiple: true`：同一主会话可开多个互不相干的陪伴对话。
- 标签标题走 `sidebar.right.pane.tab.title` 座位，读会话投影而不是地址，显示 `陪伴·计划` / `陪伴·询问`（地址里的 `mode` 只用于投影还没就绪时的兜底）。
- 关闭标签**不结束**陪伴会话；重新打开地址即可接上（地址存在布局里，刷新页面也在）。

### 4.2 新建流程

1. 用户点卡片上的模式按钮。
2. 卡片原地进入「创建中…」，避免开出空标签。
3. 卡片在当前主会话上执行 `/companion new <mode>`。
4. 宿主：`startActivation({ provider: 'spawn', agentPreset: 'companion', label: 'companion-<mode>', parent: 主会话 Agent, prompt: [握手提示], delivery: 'caller' })`。不传 `agentOptions`，模型与推理等级沿用主会话当前的选择。
   握手提示是一段固定文本：说明它是刚接入的陪伴终端，要求先根据运行时会话上下文里的主会话记录用两三句话说明当前进展，然后等待提问。
5. 宿主返回 `{ kind: 'success', text: '已在右侧边栏打开陪伴终端（询问模式）。' }`（文本不承担机读职责）。
6. 卡片订阅 `ctx.sessions.list`，从主会话的 `subagentCatalog` 投影里找出新建且 `label` 匹配的子会话 id。8 秒内没出现则报错并允许重试。
7. 卡片 `openResource(地址, { replaceTab: true })` 打开标签。
8. 标签体保留该子会话引用，渲染对话；首轮的握手回答就是面板里的第一句话。

### 4.3 两种模式

模式是陪伴会话自己的属性，和 DSH 的 plan mode 无关，提示词里写清楚这一点。

模式在**创建时固定**，写在 spawn 的 `label` 里（`companion-plan` / `companion-ask`），之后由 `companionState` 投影从子会话日志的 `subagent/descriptor` 里读回来。

取舍理由：客户端对子会话发不了命令（第 3 节围栏），所以「切模式」这个动作没有可用的持久通道。做中途切换就需要额外造一条宿主↔客户端通道（自定义 HTTP 路由或轮询），而且模式会有「地址」「客户端 store」「宿主状态」三个来源，容易漂移。本版让模式只有一个来源——子会话日志里的 descriptor label——代价是切换模式要新开一个对话。

面板顶部因此是一个**只读的模式徽标**，没有切换控件——要换模式就回到开始页用另一个按钮新开一个。

计划模式注入（系统提示词分区）：

```
你是主对话右侧边栏里的「陪伴终端」，运行在只读模式。这里的「计划模式」是陪伴终端自己的模式，不是会话的 plan mode：你不会动手实现任何东西。

你读到的主会话记录来自用户的主对话，不是你自己的工作记录。

规则：
1. 先读主会话记录，弄清用户正在做的是什么。
2. 每轮只问最关键的 1–2 个细节，等用户回答后再问下一个。不要一次抛一串问题。
3. 需求够清楚后，输出一份 Markdown 清单：每行一项可执行的工作，带先后顺序和验收标准。
4. 不改文件、不执行命令、不申请升权。
5. 回答用中文，简短直接。
```

询问模式注入：

```
你是主对话右侧边栏里的「陪伴终端」，运行在只读模式。用户会就主会话里正在发生的事、已经做过的决定、项目本身向你提问。

规则：
1. 以运行时会话上下文里的主会话记录为依据回答。记录里没有的，直说「记录里没有」，不要猜。
2. 需要时可以读文件核对，但不改任何东西、不执行会写盘或提权的命令。
3. 回答简短，先给结论；引用主会话时点明对应原话。
4. 回答用中文。
```

注入方式：全局 `systemPrompt.section({ text: (context) => ... })`，只有当 `context.agent.session` 是陪伴会话时返回对应模式文本，否则返回空串（空分区被丢弃，不影响别的会话）。模式值来自 `companionState` 投影。

### 4.4 主会话记录的提供方式

用**动态运行时上下文**，不用注入消息、不用同步按钮。

注册一个全局 `systemPrompt.context({ name: 'companion:record', order, text: (context) => ... })`：

- 非陪伴会话返回空串。
- 陪伴会话返回 `<main_session_record>` 包裹的窗口文本。
- 官方投影会按内容去重：内容没变就不追加；变了才追加一条 `<system-reminder>` 快照，并在正文里声明「替换更早的版本」。所以主会话不动时零成本，动了才多一条，且永远是最新的一版。

窗口内容：主会话 `deriveMessages()` 的**最近 N 条**（默认 12 条，`digestWindow` 可调），不是全量。理由：

1. 全量会随主会话增长无限膨胀，每次请求都要带。
2. 主会话可能被 compaction 改写历史，按序号做真增量在压缩后会错位；固定窗口每次重算，不依赖任何游标。

渲染规则：

- 跳过思考块（reasoning）。主会话的思考对陪伴会话没有价值，只会白吃 token。
- 单条消息最多 600 字符，超出标 `…（已截断，原长 N 字符）`。
- 整段最多 8000 字符（`digestMaxChars`）；超了从最旧的消息开始丢，并在开头标 `truncated="true"`。
- 工具结果只留前 300 字符。
- 头部写明来源：`session="<主会话 id 前 8 位>" messages="12"`。

### 4.5 思考的显示

思考不关、也不改：派生时**不设置** `agentOptions.reasoningEffort`，陪伴会话沿用主会话当前的模型与推理等级（就是用户发送前选的那一档）。

显示规则只有一条：**这一轮还在跑，思考就显示；这一轮结束了，思考就隐藏。**

实现方式：内置聊天渲染里每个思考块的根节点带 `data-variant="think"` 与 `data-state="running" | "ok"`（`dsh-client-ui-chat/src/client/chat/ReasoningRow.tsx:86-93`）。标签体在自己子树里渲染一段作用域样式：

```css
[data-companion-transcript] [data-variant='think'][data-state='ok'] { display: none !important; }
```

- 流式过程中的思考是 `data-state="running"`，照常显示并跟随滚动。
- 一轮结束后该行变 `ok`，样式立刻把它隐藏，只留最终回答。
- 规则只作用于本标签的 DOM 子树，不影响主会话与其它会话。
- 依赖的是宿主的语义属性，不是哈希类名。宿主改了这个属性时规则静默失效——表现为「思考又显示出来了」，不崩、不污染别处。这个代价接受。

为什么不用替换 `conversation.chat.reasoning.body` 座位：那个座位只能换正文，思考行标题与折叠行仍在，达不到「只留最终输出」。换掉整个 assistant 节点渲染则要重写 Markdown 渲染，而宿主的 Markdown 组件没有对外暴露，做不到同等质量。

### 4.6 `/companion` 命令

只有一条命令，**只在主会话上执行**（子会话有所有权围栏，见第 3 节）：

| 输入 | 行为 | 返回文本 |
| --- | --- | --- |
| `new plan` / `new ask` | 派生陪伴子会话（见 4.2） | `已在右侧边栏打开陪伴终端（计划模式）。` |

参数非法返回 `kind: 'error'` 与用法说明。

主会话里因此会留下 `command/run` + `command/done` 两行，聊天区显示一条命令回执。这是本版接受的代价：它是用户主动操作的可追溯记录，和 `/plan`、`/compact` 同类。要彻底消除需要改用自定义 HTTP 路由，属于后续工作。

### 4.7 持久状态

`companionState` 投影（`sessionProjections.register`，`stateVersion: 1`）：

```js
init: () => ({ label: null })
apply(state, event) {
  if (event.type !== 'subagent/descriptor') return state
  return { label: typeof event.data.label === 'string' ? event.data.label : null }
}
```

用途：判断「这个会话是不是陪伴终端」以及它的模式。宿主重启、刷新页面、冷恢复都不需要额外内存状态。不新增事件类型。

### 4.8 历史折叠栏

标签体顶部工具条右侧一个「历史」入口，点开后在面板内展开一块可滚动的历史区（占标签体上半部分，聊天区同时缩下去，不覆盖）。

内容只放**最终输出**：

- 每一轮一条：`问题（用户原话，截到 120 字）` + `回答（最终 assistant 文本，截到 600 字，点开看全文）`。
- 按时间倒序，最新在上。
- 不含思考、不含工具调用与工具结果。

数据来源：客户端从陪伴会话里取 `user/message` 与 `assistant/message` 两类事件，跳过 reasoning 与 tool 块，只取文本。这些事件客户端本来就有（会话历史流），不新增宿主能力。

交互：点一条尽量把聊天区滚到对应轮。实现上用宿主聊天区已有的滚动容器与轮次锚点；找不到锚点时降级为「只展示、不滚动」，不报错。

## 5. 组件

### 5.1 宿主模块 `companion.js`（新增）

```
export const name = 'companion'
export const inject = ['agents', 'commands', 'sessions', 'systemPrompt']
// subagents / sessionProjections 用 ctx.inject 按需挂载
apply(ctx, config)
```

职责：

1. 注册 `companion` 命令（4.6）。
2. 注册 `companionState` 投影（4.7），持有 `handle.stateOf` 供两处回调使用。
3. 注册运行时上下文分区（4.4）。
4. 注册系统提示词分区（4.3）。
5. 导出纯函数供测试：`renderDigest(messages, options)`、`parseCommand(rawInput)`、`companionLabel(mode)`、`modeFromLabel(label)`、`modeSection(mode)`。

配置项（全部可省）：

```yaml
enabled: true            # 关掉后命令与两个分区都不注册
preset: companion        # 陪伴会话使用的 Agent 预设；缺失或派生失败则命令报错，不降级
digestWindow: 12         # 窗口消息条数
digestMaxChars: 8000     # 窗口文本总长上限
```

spawn label 前缀固定为 `companion`（`companion-plan` / `companion-ask`），不做配置项 —— 客户端有一份等价的解析，配置化只会让两边更容易漂移。

失败即关闭：`preset` 不可用时命令返回错误、卡片显示错误，绝不退回 `standard` 之类的可写预设。原因见 7.1。

### 5.2 客户端 `client.js`（扩展）

与现有「懒加载技能」代码并列，互不影响：

1. **资源协议** `companion`：`ctx.resources.register({ protocol: 'companion', open(address) })`，解析地址 → `ctx.sessions.retain(...)` → 产出 `{ childSessionId, mode, reference }`，标签关闭时释放。
2. **标签类型**：`ctx.sidebarRightTabs.register({ id, kind: 'companion', patterns: ['dsh-resource://companion/session/**'], canOpen, title, multiple: true, guide: [...] })`。
3. **三个座位**：
   - `sidebar.right.tab.guide.entry`（`key: id`）：卡片，主按钮开询问、下拉菜单选模式；内部负责发命令 + 等子会话 + 打开标签，失败显示可重试的错误。
   - `sidebar.right.pane.tab`（`key: id`）：标签体。根节点带 `data-companion-transcript`，内部渲染一段作用域样式（4.5）；声明 `children: { 'sidebar.chat.conversation': { kind: 'single', scope: 'session' } }`，用 `SessionProvider` 包住 `renderSlot('sidebar.chat.conversation', {})` 复用内置对话渲染；上方一行自绘工具条（模式徽标 + 状态 + 历史折叠入口）。
   - `sidebar.right.pane.tab.title`（`key: id`）：读投影显示 `陪伴·计划` / `陪伴·询问`。
4. 文案走 `ctx.locale.register('companion', { zh, en })`。

### 5.3 装配

`package.json`：

- `exports` 增加 `"./companion": "./companion.js"`。
- `files` 增加 `companion.js`。
- `dsh.client.inject` 增加 `@deepseek-ai/dsh-client-resources`、`@deepseek-ai/dsh-client-ui-sidebar-right`、`@deepseek-ai/dsh-client-ui-conversation`。

`cordis.patch.yml` 追加新预设与插件：

```yaml
# 陪伴终端的精简预设：只读能力保留，去掉一切「能派活 / 能排期 / 能改配置」的工具。
- insert:
    - id: preset-companion
      name: '@deepseek-ai/dsh-agent-preset'
      config:
        id: companion
        name: 陪伴终端
        description: 只读的旁路会话：能读整台电脑，不写文件，不派子会话，不排定时任务，不建目标。
        order: 9
        plugins:
          # 与 readonly 预设相同的读、查、问、技能、网页工具；
          # 去掉 tool-subagent*、tool-workflow、tool-schedule、tool-goal、
          # present、tool-plugin-manager、tool-jobs。
          …
- insert:
    - id: companion
      name: dsh-purewhite-toolkit/companion
      config:
        enabled: true
```

预设的完整插件清单在实现时从 `readonly` 预设照抄后删除上述几行，避免漏项；同时要保留 `readonly-guard` 的钉子（预设 id 换成 `companion` 时，守卫的 `preset` 配置也要带上）。

## 6. 数据流

新建：

```
卡片点击（模式 M）
  → client: remote.commands.execute(mainSessionId, '/companion new M', [])
  → host: startActivation({ provider:'spawn', agentPreset:'companion', label:'companion-M',
                           parent: 主会话 Agent, prompt:[握手], delivery:'caller' })
  → host: 返回 { kind:'success', text:'已在右侧边栏打开陪伴终端（…）。' }
  → client: 订阅 sessions.list，从主会话 subagentCatalog 里取新增子会话
  → client: sidebarRight.openResource('dsh-resource://companion/session/<id>?mode=M', { replaceTab:true })
```

一次提问：

```
面板输入框（宿主的 continuable 子会话输入路径）→ 陪伴会话新 turn
  → 系统提示词：companion 预设 + companionState 推出的模式分区
  → 运行时上下文：主会话最近 N 条记录（内容变化才追加）
  → 消息历史：握手 + 之前的问答
  → 模型回答，流式渲染在面板里
```

## 7. 安全与边界

### 7.1 只读

陪伴会话固定新增的 `companion` 预设（由 `readonly` 精简而来）：沙箱 `read-only`、审批 `never`。预设不可用时报错关闭，不降级到可写预设。

### 7.2 工具面

`readonly` 预设的工具不止文件读写：还带 `tool-subagent`、`tool-subagent-fork`、`tool-workflow`、`tool-schedule`、`tool-goal`、`present`、`tool-plugin-manager`（本仓库 `cordis.patch.yml:45-154`）。这些不受文件沙箱约束，陪伴会话理论上能派子会话、排定时任务、建目标。

因此新增一个 `companion` 预设：照抄 `readonly` 的读、查、问、技能、网页、todo 工具，去掉上面这些。这是能力层收紧，不靠提示词。

代价：Agent 预设选择器里会多一项「陪伴终端」（`order: 9`，排在标准/只读之后）。该预设只给陪伴终端用，用户在新任务页看到它属于预期行为。

### 7.3 作为子会话的副作用（事实，不规避）

- 陪伴会话**计入**每棵子会话树默认 8 个的并发名额（`maxActiveSubagents`）。同时开太多陪伴终端可能挤占主会话自己的派活名额。本版不做 `dispose` 优化。
- 本地子会话**无条件**进入父会话的用户可见 catalog，因此主 Agent 的 `list_agents` 能看到它（label 为 `companion-ask` / `companion-plan`），`send_message` 也能给它发消息。这是拿到内置输入框与 `subagents/prompt` 路由的前提，无法规避。

### 7.4 内容

- 注入的主会话记录是原文摘录，可能含路径、令牌等敏感内容；只进本机陪伴会话，不写外部系统。`digestWindow` / `digestMaxChars` 可调小。
- 记录用 `<main_session_record>` 包裹并声明来源，避免模型把它当成自己的记录或新指令。

## 8. 测试计划

沿用仓库现有做法（`node --test` 风格、零第三方依赖）：

1. `test/companion.test.mjs`
   - `parseCommand`：`new plan` / `new ask` / 缺参 / 未知子命令。
   - `companionLabel` / `modeFromLabel` 往返；前缀不符返回 null。
   - `renderDigest`：跳过思考块、单条截断、总量截断与 `truncated` 标记、工具结果截断、空消息列表。
   - `modeSection`：两种模式文本互不相同且都点到「只读」「不动手」。
   - 命令 handler：成功返回形状、`preset` 不可用时的错误返回。
2. `test/client-module.test.mjs` 扩展：`client.js` 仍能求值；新增的资源协议、标签类型、三个座位、locale 都在假 ctx 上被调用到；作用域样式文本里确实带 `data-variant='think'` 与 `data-state='ok'` 的组合选择器。
3. 回归：现有 `npm test` 全绿。

## 9. 验收步骤

1. 重启 DSH（宿主改动需重启；`client.js` 改动刷新页面即可）。
2. 右栏开始页出现「陪伴终端」卡片，主按钮与下拉菜单都在。
3. 点主按钮 → 数秒内开出标签，标题 `陪伴·询问`，首条回答复述了主会话当前进展。
4. 在主会话再推进两轮 → 回到陪伴标签提问「我们刚才改了什么？」→ 回答能引用新内容。
5. 从下拉菜单选计划 → 新标签、标题 `陪伴·计划`；问「我想加一个导出功能」→ 逐个追问细节，最后给出清单。
6. 提问时思考流式出现；回答结束后思考行消失，只剩最终输出（点开历史折叠栏仍能看到被隐藏的部分）。
7. 让陪伴会话尝试写文件 → 只读沙箱拒绝，不弹审批。
8. 关闭标签再重新打开 → 原对话还在。
9. 主会话记录里只多一行命令回执，没有陪伴会话的问答。

## 10. 待验证点与退路

| 编号 | 待验证 | 若不成立的退路 |
| --- | --- | --- |
| R1 | 自建标签能否用 `children` + `SessionProvider` + `renderSlot('sidebar.chat.conversation')` 复用内置对话 | 改为在本标签里直接 `renderFactorySlot('conversation.content', { variant:'embedded', phase }, { slots:{ views: FixedChatConversationView } })`，自己算 phase；仍不行则自绘只读消息列表 + 自建输入框走 `subagents/prompt` |
| R2 | 内置输入框对 spawn 子会话是否走 `subagents/prompt` | 自建输入框，显式调 `ctx.remote.subagents.prompt` |
| R3 | 思考块的 `data-variant` / `data-state` 在运行版本里是否如源码所示 | 规则静默失效，思考会重新显示；此时退回「换 reasoning.body 座位 + 保留折叠行」的折中，或者接受全局 `transcriptView: compact` |
| R4 | `subagent/descriptor` 在首轮请求组装时是否已可读（决定首轮有没有模式注入） | 首轮缺模式文本可接受；若影响握手文案，把握手提示写死成通用措辞 |
| R5 | 客户端能否稳定从 `subagentCatalog` 差值拿到新建子会话 | 让命令文本携带 `companion/<childId>`，客户端解析后仍显示用户友好文案 |

R1 与 R2 决定面板是否需要我们自写输入框，工作量差别最大，因此**先做一次最小验证再动主体代码**。

## 11. 后续（未做）

- 用自定义 HTTP 路由替掉 `/companion new`，消除主会话里的命令回执，并顺带解锁「中途切模式」。
- 陪伴会话按会话归档与清理。
- 把默认窗口换成「按轮摘要 + 窗口」的混合形式，降低长主会话的成本。
- 陪伴终端支持把回答一键「送回主会话」。
