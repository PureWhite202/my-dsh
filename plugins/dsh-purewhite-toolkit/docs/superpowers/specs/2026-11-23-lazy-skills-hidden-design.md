# 懒加载技能（hidden 模式）设计

日期：2026-11-23
状态：待确认
范围：`dsh-purewhite-toolkit` 插件新增一个宿主模块、一个侧边栏入口和一个面板

## 1. 背景与目标

需求原话：把技能装到一个单独目录，DSH 读不到也不会调用，只有在输入框里输入指令指定时才热加载。

选定方案：**完全黑盒（B）**。技能不注册进 `ctx.skills`，不出现进模型技能目录、`/` 菜单和 `skills/list`；插件自己在 `agent/pre-step` 上识别用户打出的 `/名字`，当场读文件、当场注入。

目标：

1. 懒加载目录里的技能对 DSH 的其它部分不可见，模型不会被提示、也调不到。
2. 用户在输入框打 `/名字` 并发送，正文在同一轮进入模型上下文。
3. 每次触发都重新读盘，改 SKILL.md 立即生效，不需要重启、不需要刷新页面、不需要重新注册。
4. 侧边栏加一个入口，能看到目录里装了什么、怎么用、打开目录。

非目标（本版不做）：

- 安装来源（文件夹 / zip / Git）。用户明确说后面找我装，先不做 UI 和命令。
- 删除、禁用/启用、编辑 SKILL.md。
- 对模型暴露任何工具。这些技能对模型不可发现是需求本身。
- 多目录、按项目/按预设区分。

## 2. 已核实的宿主事实

以下都读过当前安装版本（`@deepseek-ai/dsh` 0.2.2-rc.5，app.asar 内）的源码，实现直接依赖它们：

| 事实 | 出处 |
| --- | --- |
| 用户手势在 `agent/pre-step` 上处理：只扫 `source.kind === 'user'` 的消息文本，正则 `/(^|\s)\/([a-z0-9]+(?:-[a-z0-9]+)*)(?=\s|$)/g`，命中后注入 | `dsh-tool-skill/src/index.ts` 的 `invokedSkillNames()` / `SKILL_GESTURE` |
| 注入体是 `createUserMessage({ content: [{type:'text',text: renderSkillContent(skill)}], source: { kind:'skill-invocation', name, form:'instructions' } })`，追加在 `decision.messages` 末尾 | 同上 |
| `<skill_content>` 渲染格式：`<skill_content name="…">` / `<skill_resources>` 里的 `Base directory for this skill: …` / `<skill_instructions>正文</skill_instructions>`；name 转义 `& " <`，路径转义 `& < >` | `dsh-skill/src/index.ts` 的 `renderSkillContent()` / `renderResourceHint()` / `escapeAttr()` / `escapeText()` |
| 消息对象的必要字段只有 `id`、`role`、`content`、`source`；`createMessage` 就是 `deepFreeze(structuredClone({...input, id: randomUUID()}))` | `dsh-llm/src/message.ts` 的 `MessageBase` / `createMessage()` |
| 侧边栏行用 `sidebar.panellist`（list 槽，注册带 `{id, order, label, locale}`，图标收 `{size, active}`），面板本体用 keyed 的 `main` 槽，切换用 `ctx.layout.selectPanel(id)` | `dsh-client-ui-sidebar/src/client/contract/slots.ts`、`dsh-client-ui-layout/src/client/index.ts` |
| 第三方插件可以这么加行，现成先例：`dsh-mnemon` 的「记忆系统 / 技能管理」 | `dsh-mnemon/lib/client.js` 约 20612 行 |
| 客户端调宿主命令：`ctx.remote.commands.execute(sessionId, line, [])`；命令定义 `ctx.commands.register({name, description, input, handler})`，名字须匹配 `^[a-z][a-z0-9_-]*$` | `dsh-commands/src/index.ts`、`dsh-client-ui-commands` |
| 客户端拿当前会话：`ctx.uiSession.adapter.current` | `dsh-mnemon/lib/client.js` 约 21931 行 |
| 宿主默认技能扫描根不含这个目录，所以原生 provider 读不到 | `dsh-skill-filesystem/src/index.ts` 的 `roots()` |

一个已知的不确定点，实现后要用实跑确认：未知的 `/名字` 必须作为普通文本发给模型（而不是被客户端吞掉或报错）。依据是 `dsh-tool-skill` 的注释（"a token naming no user-invocable skill stays ordinary prose"）和 `dsh-client-ui-skill` 的 `onPick` 只插入纯文本；但我没有实跑验证过。

## 3. 行为规范

### 3.1 目录约定

默认 `~/.dsh/lazy-skills`（`DSH_HOME` 存在时用 `$DSH_HOME/lazy-skills`），配置键 `dir` 可改。

```
~/.dsh/lazy-skills/
  blackboard/
    SKILL.md
    scripts/...
  weekly-plan/
    SKILL.md
```

- 只认子目录里的 `SKILL.md`；不做平铺 `.md` 文件。
- 名字取 frontmatter 的 `name`，缺省用目录名；必须匹配 `^[a-z0-9]+(?:-[a-z0-9]+)*$`，不合格的跳过并告警。
- `description` 可选，只用于面板显示。
- 目录不存在时一切照常，只是没有可注入的技能。

### 3.2 手势

与宿主同形，避免用户记两套语法：

- 在 `agent/pre-step` 里 `await next()` 之后处理，且 `kind === 'reject'` 时直接返回，不改决策。
- 只扫 `source.kind === 'user'` 的 message 的 text 块，正则与宿主逐字一致。
- 同一批消息里按首次出现顺序去重。
- 名字在本地目录里找不到就跳过（不产生任何提示）；找到了再做一次注册表冲突检查。

### 3.3 注册表冲突

同一个名字如果已经由 DSH 正常注册（比如 `sync-config` 也在懒加载目录里放了一份），宿主会自己注入一次；我们再注入就重复了。

处理顺序：先查本地目录，命中后才向 `ctx.get('skills')` 问一次 `get(name, { cwd, scope: agent })`；拿到定义就跳过。`skills` 服务不存在时（极简组合）不做这层检查。

### 3.4 注入体

按宿主逐字对齐，模型侧看起来和原生技能注入完全一样：

```
<skill_content name="weekly-plan">
<skill_resources>
Base directory for this skill: C:\Users\…\.dsh\lazy-skills\weekly-plan
Resolve relative paths mentioned by this skill against the base directory before using them. Load referenced resources only as needed.
</skill_resources>

<skill_instructions>
…SKILL.md 正文…
</skill_instructions>
</skill_content>
```

消息：

```js
{
  id: randomUUID(),
  role: 'user',
  content: [{ type: 'text', text: rendered }],
  source: { kind: 'skill-invocation', name, form: 'instructions' },
}
```

用原生 `skill-invocation` 源，而不是自定义 kind：语义一致，转写区能识别成技能注入；未知 kind 在文档里写明会走 fallthrough，但没必要自己造一个。

### 3.5 失败处理

- 读文件、解析 frontmatter、构造消息任何一步抛错：捕获、`ctx.logger.warn` 一行、返回原决策。一条坏技能不能毁掉这一轮。
- frontmatter 缺失或名字不合法：跳过该名字，继续处理同批消息里的其它名字。
- 注入完成后如果正文超过 1 MiB：仍然注入（技能正文本来就这么大），只在日志里记一条，不截断。

## 4. 组件

### 4.1 宿主模块 `lazy-skills.js`

沿用本插件既有写法（`export const name` / `inject` / `apply(ctx, config)`、不导任何 `@deepseek-ai` 包、`ctx.effect` 管生命周期、`ctx.logger?.warn?.`）：

```js
export const name = 'lazy-skills'
export const inject = ['agents']          // 事件挂载用；skills 服务按可选处理
```

主要内容：

| 函数 | 作用 |
| --- | --- |
| `apply(ctx, config)` | 读配置、挂 `agent/pre-step`、按需注册命令 |
| `gestureNames(messages)` | 从一批消息里取 `/name`，去重，返回数组 |
| `readSkill(dir, name)` | 定位子目录、读 SKILL.md、解析 frontmatter、返回 `{name, description, dir, content}` |
| `renderSkill(skill)` | 拼 `<skill_content>`（转义规则与宿主一致） |
| `buildMessage(skill)` | 构造上面那条 user message |
| `listSkills(dir)` | 供命令用：扫目录返回数组 |

`apply` 里的 `ctx.on('agent/pre-step', async (props, next) => {...})` 用 try/catch 包住整段注入逻辑。

### 4.2 宿主命令 `/lazy-skill`

面板和手打共用一条命令，避免为了 UI 单独造 RPC。

| 子命令 | 作用 | 输出 |
| --- | --- | --- |
| `/lazy-skill list` | 列目录内容 | 首行 `lazy-skills/1 <目录绝对路径>`，其后每行 `- <名字> :: <描述> :: <SKILL.md 绝对路径>`；无技能时只输出首行 |
| `/lazy-skill open` | 用系统文件管理器打开目录（Windows `explorer.exe`，macOS `open`） | `已打开 <目录>` |

命令注册放在 `ctx.inject(['commands'], …)` 里，服务缺失时整个命令不注册，手势照常工作。命令名 `lazy-skill` 会出现在 `/` 菜单里，这是可接受的：它管理的是"隐藏技能"，本身不是技能。

为什么用命令而不是自定义 Remote：DSH 文档给的第三方 UI→宿主通道就是这条（`ctx.remote.commands.execute`），`dsh-mnemon` 那种自建 Typert 命名空间要手写两端 spec，升级更容易坏。代价是每次刷新面板会在会话日志里留一条 `command/run` + `command/done`（log-only，不进模型上下文、不在对话里显示）。

### 4.3 客户端 `client.js`

在现有只读徽标基础上加：

1. 注册 `sidebar.panellist`：`id: 'lazy-skills'`、`order: 40`、`label` 走 locale、图标自绘（16px 线稿，颜色用 `currentColor`）。
2. 注册 `main` 面板（`key: 'lazy-skills'`）：标题、目录路径、`打开目录` / `刷新` 按钮、技能列表（名字、描述、`/名字` 复制、SKILL.md 路径）、空态说明、无会话时的提示。
3. 数据：`ctx.remote.commands.execute(sessionId, '/lazy-skill list', [])`，解析 `lazy-skills/1` 协议；当前会话取 `ctx.uiSession.adapter.current`。
4. 样式：只用 `--dsw-alias-*` token，按行内样式 + 一个小 `<style>` 节点实现，不 import 任何宿主前端包（文档明确禁止，且会随版本变）。
5. locale：`zh` / `en` 两套，走 `ctx.locale.register`。

`package.json` 的 `dsh.client.inject` 增加 `@deepseek-ai/dsh-client-ui-sidebar`、`@deepseek-ai/dsh-client-ui-layout`、`@deepseek-ai/dsh-client-ui-session`、`@deepseek-ai/dsh-client-connection`；客户端 `apply` 的 `inject` 数组增加 `sessions`（`ctx.uiSession` 的来源）与 `remote`。

### 4.4 装配

`cordis.patch.yml`：

```yaml
- id: lazy-skills
  name: dsh-purewhite-toolkit/lazy-skills
  config:
    enabled: true
    # dir: ~/.dsh/lazy-skills
```

`package.json` 的 `exports` 增加 `"./lazy-skills": "./lazy-skills.js"`，`files` 增加 `"lazy-skills.js"`。

## 5. 数据流

```
输入框 /weekly-plan 发送（客户端不认这个名字，作为普通文本发出）
  → agent/pre-step（宿主）
    → next() 拿到本轮声明消息
    → gestureNames() → ['weekly-plan']
    → readSkill()：每次从盘上读 SKILL.md
    → 注册表已有？有 → 跳过；无 → buildMessage()
    → { ...decision, messages: [...decision.messages, 注入消息] }
  → 模型本轮请求里出现 <skill_content>
```

面板：

```
点侧边栏「懒加载技能」→ main 面板挂载
  → 读当前会话 id → commands.execute('/lazy-skill list')
  → 解析文本 → 渲染列表
  → 「打开目录」→ commands.execute('/lazy-skill open')
```

## 6. 安全与边界

- 目录可写意味着"能被注入的内容"来自本地文件；这和 `~/.dsh/skills` 的信任级别一致，不额外做白名单。
- 命令 `/lazy-skill` 对模型可见，`open` 只是打开目录，没有写入能力；本版不提供 install/remove，所以不存在"模型借命令装东西"的路径。
- 子智能体：它们的提示词也是 `source.kind === 'user'`，如果父代理把 `/名字` 原样带进子任务，子代理也会注入。宿主原生手势同样如此，保持一致，不额外拦截。
- 名字与宿主命令同名（如 `plan`、`goal`）时，客户端会先按命令处理，我们的手势不会触发。文档里提示"技能名避开宿主命令名"。
- 注入内容随会话日志落盘；这是模型可见内容，属预期。

## 7. 测试计划

新增 `test/lazy-skills.test.mjs`（假 ctx，不碰真宿主）：

1. `gestureNames`：单名、多名去重、句中出现、路径 `/usr/bin` 与分数 `5/8` 不匹配、`/名字` 后无空白不匹配。
2. `readSkill`：正常目录、缺 SKILL.md、frontmatter 缺 name（回退目录名）、名字非法、目录不存在。
3. `renderSkill`：与宿主格式逐字一致（含 `&`、`<`、`"` 转义）。
4. `apply` 的 pre-step 行为：无命中不注入；命中注入一条且位置在末尾；`kind:'reject'` 原样返回；注册表已有同名时跳过；坏文件不抛错；`enabled:false` 完全不挂监听。
5. 热加载：同一个 ctx 连续两次调用，第二次改文件后注入的是新内容。
6. 命令 handler：`list` 的文本协议、`open` 的 runner 被调用（注入假的 spawn，不真开窗口）。
7. 回归：现有 `smoke` / `skills` / `skills-register` / `policies` / `readonly-guard` / `agent-mode-guard` 六个测试全过。

## 8. 验收步骤

1. 目录里放 `lazy-demo/SKILL.md`。
2. 新开会话，确认系统提示词里的 `<available_skills>` 不含 `lazy-demo`。
3. 让模型调 `skill` 工具加载 `lazy-demo`，应报 unknown。
4. 输入 `/lazy-demo`，本轮应出现 `<skill_content>`；改文件再发一次，内容应更新。
5. 侧边栏出现「懒加载技能」，点开能看到 `lazy-demo`，`/lazy-demo` 可复制，打开目录可用。
6. 在装了一个正常技能的前提下，确认两边互不影响。

## 9. 后续（未做）

- 安装：文件夹 / zip / Git，以及对应的面板按钮。
- 删除、禁用、编辑 SKILL.md。
- 按项目目录覆盖（项目本地懒加载目录）。
