# 陪伴终端（右侧边栏会话标签）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development (recommended) or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 DSH 右侧边栏加一种标签，里面是一个跑在精简只读预设下的子会话，能读到主会话记录，有询问/计划两种提示词，生成中显示思考、结束后隐藏思考。

**Architecture:** 宿主模块 `companion.js` 注册一条 `/companion` 命令（派生 spawn 子会话）、两个会话投影（身份/模式、历史输出）、两个提示词贡献（模式分区 + 主会话记录运行时上下文）。客户端 `client.js` 注册 `companion` 资源协议、右栏标签类型、引导卡片、标签体（复用宿主的 `sidebar.chat.conversation` 插槽渲染对话）与历史折叠栏。

**Tech Stack:** 纯 Node ESM 宿主侧（只用 `node:*` 内置模块）、浏览器侧手写 React（`window.__ModuleLoader__` + `createElement`）、`node:assert/strict` 测试。

**Spec:** `docs/superpowers/specs/2026-11-24-companion-terminal-design.md`

## Global Constraints

- 宿主侧**不 import 任何 `@deepseek-ai/*` 包**；消息、事件、投影定义按 DSH 既有类型手写（与 `readonly-guard.js`、`lazy-skills.js` 一致）。
- 客户端**不 require 任何宿主前端包**（`require` 只允许 `react`）；样式只用 `--dsw-alias-*` token 与自绘的作用域样式。
- 陪伴会话固定走 `companion` 预设；预设不可用时报错关闭，**绝不降级到可写预设**。
- 派生参数固定为 `provider: 'spawn'`、`delivery: 'caller'`、`label: companion-<mode>`；**不传 `agentOptions`**（思考强度跟随主会话）。
- 命令名必须是 `companion`（`^[a-z][a-z0-9_-]*$`）。
- 资源地址固定为 `dsh-resource://companion/session/<encodeURIComponent(childId)>?mode=plan|ask`。
- 思考隐藏的作用域样式必须精确到 `[data-variant='think'][data-state='ok']`，且只在 `[data-companion-transcript]` 子树内生效。
- 本工作区不是 git 仓库，所有「提交」步骤替换为「跑相关测试」检查点。
- 每个测试文件都是独立可执行脚本，用 `tests.push({ name, run })` + 文件末尾的统一 runner（照抄 `test/lazy-skills.test.mjs` 的尾部）。

## Review Focus

- **主会话是空的或只有一轮**：`renderDigest` 不返回空壳标签，注入分区返回空串，陪伴会话照常可以提问。
- **主会话记录超长**：超过 `digestMaxChars` 时从最旧开始丢，并在头部标 `truncated="true"`，绝不截断最新一轮。
- **陪伴会话被冷恢复 / 宿主重启**：身份与模式从 `subagent/descriptor` 投影重建，不依赖内存状态。
- **预设缺失或服务缺失**：命令返回错误文本，卡片显示错误与重试，不创建任何会话。
- **主会话里出现工具调用与超长工具结果**：记录只留工具名与前 300 字符，不把整段输出灌进陪伴会话。

---

### Task 1: 宿主纯函数

**Files:**
- Create: `companion.js`
- Test: `test/companion.test.mjs`

**Interfaces:**
- Produces:
  - `export const LABEL_PREFIX = 'companion'`
  - `parseCommand(rawInput: string) -> { kind: 'new', mode: 'plan' | 'ask' } | { kind: 'error', message: string }`
  - `companionLabel(mode: string) -> string | null`（`'companion-plan'` / `'companion-ask'`）
  - `modeFromLabel(label: unknown) -> 'plan' | 'ask' | null`
  - `modeName(mode: string) -> string`（`'计划模式'` / `'询问模式'`）
  - `renderDigest(messages: readonly Message[], options?: object) -> string`（无可用内容返回 `''`）
  - `modeSection(mode: 'plan' | 'ask') -> string`
  - `handshakePrompt(mode: 'plan' | 'ask') -> string`

- [ ] **Step 1: 写失败测试**

```js
import { companionLabel, handshakePrompt, modeFromLabel, modeName, parseCommand, renderDigest } from '../companion.js'

tests.push({ name: 'parseCommand：两个子命令', run() {
  assert.deepEqual(parseCommand('new plan'), { kind: 'new', mode: 'plan' })
  assert.deepEqual(parseCommand('  NEW ask  '), { kind: 'new', mode: 'ask' })
} })
tests.push({ name: 'parseCommand：缺参与未知子命令都是 error', run() {
  for (const input of ['', 'new', 'new fast', 'plan', 'delete plan']) {
    assert.equal(parseCommand(input).kind, 'error', input)
  }
} })
tests.push({ name: 'label 往返', run() {
  assert.equal(companionLabel('plan'), 'companion-plan')
  assert.equal(companionLabel('fast'), null)
  assert.equal(modeFromLabel('companion-ask'), 'ask')
  assert.equal(modeFromLabel('companion-x'), null)
  assert.equal(modeFromLabel(undefined), null)
  assert.equal(modeName('ask'), '询问模式')
} })
```

`renderDigest` 的用例（用最小假消息，`{ role, content }` 即可）：

```js
const user = (text) => ({ role: 'user', content: [{ type: 'text', text }] })
const assistant = (...blocks) => ({ role: 'assistant', content: blocks })

tests.push({ name: 'renderDigest：跳过思考块与系统消息', run() {
  const text = renderDigest([
    { role: 'system', content: [{ type: 'text', text: '系统提示' }] },
    user('改一下导出'),
    assistant({ type: 'reasoning', text: '内部推理' }, { type: 'text', text: '好的' }),
  ], { sessionId: 'abcdef12-3456' })
  assert.ok(text.includes('[用户] 改一下导出'))
  assert.ok(text.includes('[助手] 好的'))
  assert.ok(!text.includes('内部推理'))
  assert.ok(!text.includes('系统提示'))
  assert.ok(text.startsWith('<main_session_record session="abcdef12"'))
} })
tests.push({ name: 'renderDigest：单条截断带原长', run() {
  const long = 'x'.repeat(700)
  const text = renderDigest([assistant({ type: 'text', text: long })], { perMessageChars: 600 })
  assert.ok(text.includes(`…（已截断，原长 700 字符）`))
  assert.ok(text.length < 900)
} })
tests.push({ name: 'renderDigest：总量截断丢最旧并标 truncated', run() {
  const many = Array.from({ length: 40 }, (_, index) => user(`第 ${index} 条 ${'y'.repeat(300)}`))
  const text = renderDigest(many, { window: 40, maxChars: 2000 })
  assert.ok(text.includes('truncated="true"'))
  assert.ok(text.includes('第 39 条'))
  assert.ok(!text.includes('第 0 条'))
} })
tests.push({ name: 'renderDigest：工具调用与工具结果', run() {
  const text = renderDigest([
    assistant({ type: 'tool-call', id: 'c1', name: 'read', arguments: '{"path":"a"}' }),
    { role: 'tool', content: [{ type: 'text', text: 'z'.repeat(900) }] },
  ], { toolResultChars: 300 })
  assert.ok(text.includes('【调用 read】'))
  assert.ok(text.includes('z'.repeat(300)))
  assert.ok(!text.includes('z'.repeat(301)))
  assert.ok(!text.includes('{"path":"a"}'))
} })
tests.push({ name: 'renderDigest：没有可渲染消息返回空串', run() {
  assert.equal(renderDigest([]), '')
  assert.equal(renderDigest([{ role: 'developer', content: [] }]), '')
} })
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node test/companion.test.mjs`
Expected: 失败于 `Cannot find module .../companion.js`

- [ ] **Step 3: 实现纯函数**

要点：

- `parseCommand`：`trim()` 后按空白切分；首词必须是 `new`（大小写不敏感），第二个词必须是 `plan` / `ask`；多余词算错误。
- `renderDigest`：只处理 `user` / `assistant` / `tool` 三种 role。`assistant` 的 `text` 块拼接后作为正文，`tool-call` 块渲染成 `【调用 ${name}】`（不输出 `arguments`）；`tool` 渲染成 `[工具结果] `。先按 `window` 取最后 N 条可用消息，再逐条截断到 `perMessageChars`，工具结果截到 `toolResultChars`，最后按 `maxChars` 从头部丢并置 `truncated="true"`。头部格式：`<main_session_record session="<id 前 8 位>" messages="<剩余条数>" truncated="false|true">`，尾部 `</main_session_record>`。默认值 `window: 12, maxChars: 8000, perMessageChars: 600, toolResultChars: 300`。
- `modeSection(mode)`：返回 spec 4.3 里对应的整段中文文本（逐字）。
- `handshakePrompt(mode)`：一句固定握手，点明它是刚接入的陪伴终端、先按运行时会话上下文里的主会话记录用两三句话说明当前进展、然后等待提问；两种模式文案相同。

- [ ] **Step 4: 跑测试确认通过**

Run: `node test/companion.test.mjs`
Expected: `10/10 passed`

### Task 2: 宿主投影

**Files:**
- Modify: `companion.js`
- Test: `test/companion.test.mjs`

**Interfaces:**
- Consumes: Task 1 的 `modeFromLabel`。
- Produces:
  - `export const COMPANION_STATE_PROJECTION`（`key: 'companionState'`，状态 `{ label: string | null }`）
  - `export const COMPANION_TURNS_PROJECTION`（`key: 'companionTurns'`，状态 `{ turns: Array<{ id: string, role: 'user' | 'assistant', text: string }> }`）
  - `export const MAX_HISTORY_TURNS = 120`

- [ ] **Step 1: 写失败测试**

```js
import { COMPANION_STATE_PROJECTION, COMPANION_TURNS_PROJECTION } from '../companion.js'

const fold = (definition, events) => events.reduce((state, event) => definition.apply(state, event), definition.init({}, 0))

tests.push({ name: 'companionState：从 descriptor 取 label', run() {
  const state = fold(COMPANION_STATE_PROJECTION, [
    { type: 'turn/start', data: { turn: 1 } },
    { type: 'subagent/descriptor', data: { version: 3, mode: 'continuable', provider: 'spawn', label: 'companion-plan' } },
  ])
  assert.deepEqual(state, { label: 'companion-plan' })
} })
tests.push({ name: 'companionState：无关事件返回同一引用', run() {
  const init = COMPANION_STATE_PROJECTION.init({}, 0)
  assert.equal(COMPANION_STATE_PROJECTION.apply(init, { type: 'turn/start', data: {} }), init)
} })
tests.push({ name: 'companionTurns：只收用户与助手文本', run() {
  const state = fold(COMPANION_TURNS_PROJECTION, [
    { type: 'user/message', data: { id: 'u1', source: { kind: 'user' }, content: [{ type: 'text', text: '问题一' }] } },
    { type: 'user/message', data: { id: 'u2', source: { kind: 'runtime-context' }, content: [{ type: 'text', text: '上下文' }] } },
    { type: 'assistant/message', data: { turn: 1, step: 1, message: { id: 'a1', role: 'assistant', content: [{ type: 'reasoning', text: '想' }, { type: 'text', text: '回答一' }] } } },
  ])
  assert.deepEqual(state.turns, [
    { id: 'u1', role: 'user', text: '问题一' },
    { id: 'a1', role: 'assistant', text: '回答一' },
  ])
} })
tests.push({ name: 'companionTurns：空白文本丢弃、超上限丢最旧', run() {
  const many = Array.from({ length: 130 }, (_, index) => ({
    type: 'user/message', data: { id: `u${index}`, source: { kind: 'user' }, content: [{ type: 'text', text: `问 ${index}` }] },
  }))
  const state = fold(COMPANION_TURNS_PROJECTION, [...many, { type: 'user/message', data: { id: 'blank', source: { kind: 'user' }, content: [] } }])
  assert.equal(state.turns.length, 120)
  assert.equal(state.turns[0].id, 'u10')
  assert.equal(state.turns.at(-1).id, 'u129')
} })
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node test/companion.test.mjs`
Expected: 失败于 `COMPANION_STATE_PROJECTION is not defined`

- [ ] **Step 3: 实现两个投影定义**

两个定义都要有 `key` / `stateVersion: 1` / `stateSchema: { parse: (value) => value }` / `init` / `apply` / `wire: { viewSchema: { parse: (value) => value }, view: (state) => state }`。`apply` 遇到无关事件必须返回**同一个 state 引用**（投影缓存依赖这一点）。

`companionTurns.apply` 的取文本规则：`user/message` 只在 `data.source?.kind === 'user'` 时收；`assistant/message` 取 `data.message.content` 里的 `text` 块；两种都跳过空文本，超过 `MAX_HISTORY_TURNS` 时 `slice(-MAX_HISTORY_TURNS)`。

- [ ] **Step 4: 跑测试确认通过**

Run: `node test/companion.test.mjs`
Expected: `14/14 passed`

### Task 3: 宿主提示词分区

**Files:**
- Modify: `companion.js`
- Test: `test/companion.test.mjs`

**Interfaces:**
- Consumes: Task 1 的 `renderDigest` / `modeSection` / `modeFromLabel`。
- Produces:
  - `export function apply(ctx, config?)`，`export const name = 'companion'`，`export const inject = ['commands', 'sessions']`
  - 内部：`serviceOf(ctx, name)`、`stateReader()` 两个私有助手
  - 注册两个贡献：`ctx.systemPrompt.section({ name: 'companion:mode', order: 500, text })`、`ctx.systemPrompt.context({ name: 'companion:record', order: 900, text })`

- [ ] **Step 1: 写失败测试**

```js
tests.push({ name: 'apply：只注入陪伴会话，普通会话得到空串', async run() {
  const { host, sections, contexts } = fakeHost()
  apply(host, {})
  await flush()                       // 等投影注册的 promise 落定
  const companionSession = fakeSession({ id: 'child-1', parentSession: 'main-1' })
  assert.ok(sections['companion:mode'].text({ agent: { session: companionSession } }).includes('陪伴终端'))
  assert.equal(sections['companion:mode'].text({ agent: { session: fakeSession({ id: 'other' }) } }), '')
  assert.equal(contexts['companion:record'].text({ agent: { session: fakeSession({ id: 'other' }) } }), '')
} })
tests.push({ name: 'apply：投影未就绪时不抛错', async run() { /* 让 sessionProjections.register 永远 pending，两个 text 都应返回 '' */ } })
```

`fakeHost()` 需要提供：`effect(factory)`（立即执行）、`inject(names, callback)`（立即以 scope 调用）、`on()`、`logger`、`commands.register(spec)`（按 `spec.name` 记进 `registered.commands`）、`sessions.get(id)`、`systemPrompt.section/context`（记录到 `sections` / `contexts`）、`sessionProjections.register(def)`（返回 `Promise.resolve({ stateOf: (session) => fold(def, session.fakeEvents) })`）。

- [ ] **Step 2: 跑测试确认失败**

Run: `node test/companion.test.mjs`
Expected: 失败于 `apply is not a function` 或 `ctx.systemPrompt` 相关断言

- [ ] **Step 3: 实现 `apply` 与两个分区**

要点：

- `inject = ['commands', 'sessions']`；`sessionProjections` / `subagents` / `systemPrompt` 用 `ctx.inject(...)` 按需挂载，缺失时降级（少一个贡献）。
- `companionState` 投影的注册是异步的：在 `ctx.effect` 里 `void register(def).then(handle => …)`，卸载时 `handle.dispose()`；未就绪时 `stateReader()` 返回 `undefined`，两个分区都返回 `''`。
- 模式判断：`stateReader()(context?.agent?.session)` 拿到 `{ label }`，再用 `modeFromLabel(label)`。
- 记录分区：陪伴会话 → `sessions.get(session.header.parentSession)?.deriveMessages()` → `renderDigest(...)`；取不到父会话或摘要为空时返回 `''`。
- 配置：`enabled`（默认 `true`）、`preset`（默认 `'companion'`）、`digestWindow`（12）、`digestMaxChars`（8000）、`labelPrefix`（`'companion'`）。`enabled: false` 时整体不注册。

- [ ] **Step 4: 跑测试确认通过**

Run: `node test/companion.test.mjs`
Expected: `16/16 passed`

### Task 4: `/companion` 命令与派生

**Files:**
- Modify: `companion.js`
- Test: `test/companion.test.mjs`

**Interfaces:**
- Consumes: Task 1 的 `parseCommand` / `companionLabel` / `modeName` / `handshakePrompt`。
- Produces: 命令注册（`ctx.commands.register({ name: 'companion', description, input: { hint: 'new plan | new ask' }, handler })`）。

- [ ] **Step 1: 写失败测试**

```js
tests.push({ name: '命令：成功时按 spec 派生', async run() {
  const { host, registered, activations } = fakeHost()
  apply(host, {})
  const result = await registered.commands.companion.handler({ agent: { id: 'main-1' }, rawInput: 'new plan' })
  assert.equal(result.kind, 'success')
  assert.ok(result.text.includes('计划模式'))
  assert.equal(activations.length, 1)
  const spec = activations[0]
  assert.equal(spec.provider, 'spawn')
  assert.equal(spec.agentPreset, 'companion')
  assert.equal(spec.label, 'companion-plan')
  assert.equal(spec.delivery, 'caller')
  assert.equal(spec.parent.id, 'main-1')
  assert.equal(spec.agentOptions, undefined, '不能传 agentOptions')
  assert.equal(spec.prompt[0].type, 'text')
} })
tests.push({ name: '命令：subagents 缺失时报错且不派生', async run() { /* inject 只给 commands/sessions */ } })
tests.push({ name: '命令：派生抛错时返回 error 文本', async run() { /* startActivation reject */ } })
tests.push({ name: '命令：参数非法时返回用法', async run() {
  const result = await registered.commands.companion.handler({ agent: {}, rawInput: 'new fast' })
  assert.equal(result.kind, 'error')
  assert.ok(result.text.includes('new plan'))
} })
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node test/companion.test.mjs`
Expected: `registered.commands.companion` 为 `undefined`

- [ ] **Step 3: 实现命令**

要点：

- `subagents` 从 `ctx.inject(['subagents'], …)` 的 scope 取；取不到时 `startActivation` 分支返回 `{ kind: 'error', text: '子会话服务不可用，无法新开陪伴终端。' }`。
- **自带 AbortController**，不要用 `invocation.signal`（命令结算时可能被 abort，会把刚建好的子会话一并杀掉）。controller 存在 `ctx.effect` 拥有的集合里，卸载时统一 `abort()`。
- `startActivation` 成功后立刻 `void Promise.resolve(activation.result).catch(() => {})`，避免未处理的 rejection；不 `dispose()`。
- 成功文本：`` `已在右侧边栏打开陪伴终端（${modeName(mode)}）。` ``。
- 失败文本：`` `创建陪伴终端失败：${message}` ``。

- [ ] **Step 4: 跑测试确认通过**

Run: `node test/companion.test.mjs`
Expected: `20/20 passed`

### Task 5: 只读守卫支持多个预设

**Files:**
- Modify: `readonly-guard.js`（`stringOption(config, 'preset', …)` 与 `pinIfNeeded` 的判定）
- Test: `test/readonly-guard.test.mjs`

**Interfaces:**
- Produces: `preset` 配置接受 `string` 或 `string[]`；导出 `presetsOption(config) -> string[]`。
- Consumes: 现有 `pinIfNeeded(ctx, session, preset, permissionPreset)`（签名改为收 `presets: readonly string[]`）。

- [ ] **Step 1: 写失败测试**

```js
tests.push({ name: 'preset 接受数组：companion 也会被钉成只读', async run() {
  const host = fakeHostWithPreset('companion')
  apply(host, { preset: ['readonly', 'companion'] })
  await runFirstStep(host)
  assert.deepEqual(host.appended.map(([type]) => type), ['permission/preset', 'sandbox/mode', 'approval/policy'])
} })
tests.push({ name: 'preset 是字符串时行为不变', async run() {
  const host = fakeHostWithPreset('readonly')
  apply(host, { preset: 'readonly' })
  await runFirstStep(host)
  assert.equal(host.appended.length, 3)
} })
tests.push({ name: 'preset 数组为空时不钉任何会话', async run() { /* appended 为空 */ } })
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node test/readonly-guard.test.mjs`
Expected: 新建的数组用例失败（`pinIfNeeded` 收到数组时 `presetFor(session) !== preset` 恒真）

- [ ] **Step 3: 改守卫**

`stringOption(config, 'preset', 'readonly')` 换成 `presetsOption(config)`：字符串 → `[value]`；数组 → 过滤非空字符串；其它 → `['readonly']`。`pinIfNeeded` 与 `request_standard_mode` 的 `when` 都改成 `presets.includes(presetFor(session))`。

- [ ] **Step 4: 跑测试确认通过**

Run: `node test/readonly-guard.test.mjs`
Expected: 全部通过（原有用例一条都不许漏）

### Task 6: 精简预设与装配

**Files:**
- Modify: `cordis.patch.yml`（新增 `preset-companion` insert 与 `companion` 插件 insert；`readonly-guard` 的 `preset` 改成数组）
- Modify: `package.json`（`exports['./companion']`、`files` 加 `companion.js`、`dsh.client.inject` 加三个包）
- Test: `test/companion-config.test.mjs`（新增）

**Interfaces:**
- Consumes: Task 4 的模块入口 `dsh-purewhite-toolkit/companion`；Task 5 的数组预设。

- [ ] **Step 1: 写失败测试**

```js
// 只做文本级检查：没有 YAML 解析器，按行断言关键结构存在/不存在。
tests.push({ name: 'cordis.patch.yml 有陪伴预设且不含被禁工具', run() {
  const yaml = readFileSync(join(ROOT, 'cordis.patch.yml'), 'utf8')
  const block = yaml.slice(yaml.indexOf('id: preset-companion'), yaml.indexOf('# 「智能体模式」Agent 预设'))
  assert.ok(block.includes("id: companion"))
  for (const banned of ['tool-subagent', 'tool-workflow', 'tool-schedule', 'command-goal', 'tool-goal', 'tool-plugin-manager', 'dsh-tool-present']) {
    assert.ok(!block.includes(banned), `预设里不该有 ${banned}`)
  }
  for (const kept of ['tool-fs', 'tool-fs-search', 'tool-skill', 'tool-pwsh', 'tool-ask-user', 'tool-todo']) {
    assert.ok(block.includes(kept), `预设里应该有 ${kept}`)
  }
} })
tests.push({ name: '插件行与守卫配置到位', run() {
  const yaml = readFileSync(join(ROOT, 'cordis.patch.yml'), 'utf8')
  assert.ok(yaml.includes('name: dsh-purewhite-toolkit/companion'))
  assert.ok(/id: readonly-guard[\s\S]{0,200}preset:\s*\n\s*- readonly/.test(yaml))
} })
tests.push({ name: 'package.json 暴露 companion 入口并注入三个客户端服务', run() {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
  assert.equal(pkg.exports['./companion'], './companion.js')
  assert.ok(pkg.files.includes('companion.js'))
  for (const name of ['@deepseek-ai/dsh-client-resources', '@deepseek-ai/dsh-client-ui-sidebar-right', '@deepseek-ai/dsh-client-ui-conversation']) {
    assert.ok(pkg.dsh.client.inject.includes(name))
  }
} })
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node test/companion-config.test.mjs`
Expected: 三条都失败（配置还没写）

- [ ] **Step 3: 写配置**

1. `preset-companion`：`id: companion`、`name: 陪伴终端`、`order: 9`、`description` 用 spec 7.2 的一句话；`plugins` 照抄 `preset-readonly` 的列表，删掉 `tool-jobs`、`tool-schedule`、`command-goal`、`tool-goal`、整个 `delegation` 组、`present`、`tool-plugin-manager`；`persona.prefix` 换成陪伴终端专用的英文一句。
2. `readonly-guard` 的 `config.preset` 改成 YAML 数组：`preset:\n        - readonly\n        - companion`。
3. 新增 `- id: companion / name: dsh-purewhite-toolkit/companion / config: { enabled: true }`。
4. `package.json` 三处改动照 Interfaces。

- [ ] **Step 4: 跑测试确认通过**

Run: `node test/companion-config.test.mjs`
Expected: `3/3 passed`

### Task 7: 客户端资源协议与标签类型

**Files:**
- Modify: `client.js`（新增 `companion` 段，放在懒加载技能段之后）
- Modify: `test/client-module.test.mjs`（扩展假 ctx）

**Interfaces:**
- Produces（都在 factory 闭包内，通过 `__internals` 暴露给测试）：
  - `parseCompanionAddress(address: string) -> { parentSessionId: string, childSessionId: string, mode: 'plan' | 'ask' } | undefined`
  - `companionAddress(parentSessionId: string, childSessionId: string, mode: string) -> string`
  - `COMPANION_TAB_ID = 'dsh-purewhite-toolkit/companion'`
  - `COMPANION_STYLE`（作用域样式字符串，Task 9 使用）
  - 注册：`ctx.resources.register({ protocol: 'companion', open })`、`ctx.sidebarRightTabs.register({ id, kind: 'companion', patterns: ['dsh-resource://companion/session/**'], canOpen, title, multiple: true, guide: [...] })`

- [ ] **Step 1: 写失败测试**

```js
tests.push({ name: 'companion 地址往返', run() {
  const { companionAddress, parseCompanionAddress } = internals()
  const address = companionAddress('P 1', 'S-1 2', 'plan')
  assert.equal(address, 'dsh-resource://companion/session/S-1%202?parent=P%201&mode=plan')
  assert.deepEqual(parseCompanionAddress(address), { parentSessionId: 'P 1', childSessionId: 'S-1 2', mode: 'plan' })
  assert.equal(parseCompanionAddress('dsh-resource://companion/session/x?mode=ask'), undefined, '缺 parent 非法')
  assert.equal(parseCompanionAddress('dsh-resource://companion/session/x?parent=p&mode=fast'), undefined)
  assert.equal(parseCompanionAddress('dsh-resource://subagentchat/session/x?parent=p&mode=ask'), undefined)
} })
tests.push({ name: 'apply 注册 companion 资源与标签类型', run() {
  const { resources, tabTypes } = runApply()
  assert.equal(resources.length, 1)
  assert.equal(resources[0].protocol, 'companion')
  assert.equal(tabTypes.length, 1)
  assert.equal(tabTypes[0].kind, 'companion')
  assert.equal(tabTypes[0].multiple, true)
  assert.deepEqual(tabTypes[0].patterns, ['dsh-resource://companion/session/**'])
  assert.equal(tabTypes[0].id, 'dsh-purewhite-toolkit/companion')
  assert.equal(tabTypes[0].guide.length, 1)
} })
tests.push({ name: '作用域样式只作用于 think/ok', run() {
  const { COMPANION_STYLE } = internals()
  assert.ok(COMPANION_STYLE.includes("[data-companion-transcript] [data-variant='think'][data-state='ok']"))
  assert.ok(COMPANION_STYLE.includes('display: none'))
} })
```

`runApply()` 改成返回 `{ module, registrations, resources, tabTypes }`，假 ctx 需要补：`resources.register(spec)`、`sidebarRightTabs.register(spec)`、`inject(names, callback)`（立即以 `{ resources, sidebarRightTabs, sessions }` 调用）、`sessions`（`list.getSnapshot()` 返回 `{ byId: {}, projectionsBySession: {} }`、`retain` 返回带 `release` 的假引用、`refreshProjections` 返回 resolved promise）。

- [ ] **Step 2: 跑测试确认失败**

Run: `node test/client-module.test.mjs`
Expected: 新用例失败于 `internals().companionAddress` 未定义

- [ ] **Step 3: 实现资源协议与标签类型**

要点：

- 地址解析用 `new URL()`，`protocol !== 'dsh-resource:'` 或 `hostname !== 'companion'` 直接 `undefined`；`pathname` 必须正好 `/session/<id>`；`mode` 必须是 `plan` / `ask`。
- 资源 `open(address, { signal })`：先用 `parseCompanionAddress` 校验，再 `sessions.retain({ parentSessionId, childSessionId, mode: 'continuable' }, { source: 'companionTab', signal })`。父会话 id 必须写进地址（`?parent=<id>&mode=<mode>`），否则无法按直接父会话地址 retain。
- `open` 是 async generator：`yield { ok: true, value: { parentSessionId, childSessionId, mode, reference } }`，然后等 `signal` abort，`finally` 里 `reference.release()`。
- 标签类型 `title: () => t('title')`；`canOpen: (address) => parseCompanionAddress(address) !== undefined`；`guide: [{ id: 'new', order: 30, title: () => t('new'), description: () => t('description') }]`。
- 文案新增 `companion` 语言命名空间（`zh` / `en`），键：`title`、`new`、`description`、`ask`、`plan`、`mode.badge.ask`、`mode.badge.plan`、`creating`、`failed`、`noSession`、`noChannel`、`history`、`historyEmpty`、`retry`。

- [ ] **Step 4: 跑测试确认通过**

Run: `node test/client-module.test.mjs`
Expected: 全部通过（原有用例一条都不许漏）

### Task 8: 客户端引导卡片

**Files:**
- Modify: `client.js`
- Modify: `test/client-module.test.mjs`

**Interfaces:**
- Consumes: Task 7 的 `parseCompanionAddress` / `companionAddress` / 标签类型；本仓库已有的 `runHostCommand`（`client.js:222-250`）。
- Produces: 坐位注册 `ctx.slots.inject('sidebar.right.tab.guide.entry', () => ctx.slots.register({ name: 'sidebar.right.tab.guide.entry', key: COMPANION_TAB_ID, locale: 'companion' }, CompanionGuide))`

- [ ] **Step 1: 写失败测试**

```js
tests.push({ name: '引导卡片注册在 sidebar.right.tab.guide.entry 下', run() {
  const { registrations } = runApply()
  const card = registrations.find((item) => item.spec.name === 'sidebar.right.tab.guide.entry')
  assert.ok(card !== undefined)
  assert.equal(card.spec.key, 'dsh-purewhite-toolkit/companion')
  assert.equal(typeof card.component, 'function')
} })
tests.push({ name: '引导卡片渲染出两个模式按钮', run() {
  const { registrations } = runApply()
  const card = registrations.find((item) => item.spec.name === 'sidebar.right.tab.guide.entry')
  const tree = card.component({
    title: '陪伴终端', description: '就主会话提问', kind: 'companion', t: (key) => key,
    useTabInfo: () => ({ tab: { actions: { openResource() {} } } }),
  })
  const buttons = collectButtons(tree)
  assert.deepEqual(buttons.map((button) => button.label), ['ask', 'plan'])
} })
```

`collectButtons(tree)` 用一个 10 行的小递归遍历 `tree.children`，取 `type === 'button'` 节点的第一个字符串 child。

- [ ] **Step 2: 跑测试确认失败**

Run: `node test/client-module.test.mjs`
Expected: `card` 为 `undefined`

- [ ] **Step 3: 实现卡片**

- 组件收 `{ title, description, kind, useTabInfo, t }`；`const { tab } = useTabInfo()`。
- 两个按钮：主按钮文案 `t('ask')`，次按钮 `t('plan')`，点击调用 `create(mode)`。
- `create(mode)`：`setState({ phase: 'creating' })` → `sessionId = 当前会话 id`（复用懒加载面板里的取法：`ctx.get('uiSession').adapter.current.getSnapshot().key`）→ `runHostCommand({ commands, sessions, sessionId, line: '/companion new ' + mode })` → 从返回的 `outcome.result.value.result.kind === 'success'` 判断成败 → 成功后 `pollCatalog(parentSessionId, before, deadline)`。
- `pollCatalog`：每 150ms 读一次 `sessions.list.getSnapshot().projectionsBySession[parentSessionId].values.subagentCatalog`，找 `label === 'companion-' + mode` 且不在 `before` 集合里的那条；8 秒超时返回 `undefined`。找到后 `tab.actions.openResource(companionAddress(parentSessionId, entry.id, mode), { replaceTab: true })`。
- 取 `before` 集合要用 `sessions.refreshProjections(parentSessionId)` 先刷一次，避免拿到过期投影。
- 状态：`idle` / `creating` / `error`；错误时显示 `t('failed')` 与重试按钮。

- [ ] **Step 4: 跑测试确认通过**

Run: `node test/client-module.test.mjs`
Expected: 全部通过

### Task 9: 客户端标签体与历史折叠栏

**Files:**
- Modify: `client.js`
- Modify: `test/client-module.test.mjs`

**Interfaces:**
- Consumes: Task 7 的 `COMPANION_TAB_ID` / `COMPANION_STYLE` / 资源协议；Task 2 的 `companionTurns` 投影。
- Produces:
  - 坐位：`ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({ name: 'sidebar.right.pane.tab', key: COMPANION_TAB_ID, locale: 'companion', children: { 'sidebar.chat.conversation': { kind: 'single', scope: 'session' } } }, CompanionTab))`
  - 坐位：`ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({ name: 'sidebar.right.pane.tab.title', key: COMPANION_TAB_ID, locale: 'companion' }, CompanionTitle))`
  - `export function groupHistory(turns) -> Array<{ question: string, answer: string }>`（通过 `__internals` 暴露）
  - `modeFromCompanionLabel(label: unknown) -> 'plan' | 'ask' | null`（客户端自己的一份，不能 import 宿主模块；通过 `__internals` 暴露）

- [ ] **Step 1: 写失败测试**

```js
tests.push({ name: 'groupHistory：相邻 user/assistant 配对，缺回答也保留', run() {
  const { groupHistory } = internals()
  assert.deepEqual(groupHistory([
    { id: 'u1', role: 'user', text: '问一' },
    { id: 'a1', role: 'assistant', text: '答一' },
    { id: 'u2', role: 'user', text: '问二' },
  ]), [{ question: '问一', answer: '答一' }, { question: '问二', answer: '' }])
} })
tests.push({ name: '标签体在无资源时只渲染壳', run() {
  const { registrations } = runApply()
  const body = registrations.find((item) => item.spec.name === 'sidebar.right.pane.tab')
  const tree = body.component({
    t: (key) => key,
    useTabInfo: () => ({ tab: { contentId: 'dsh-resource://companion/session/x?parent=p&mode=ask' } }),
    useResource: () => ({ value: undefined }),
    SessionProvider: (props) => props.children,
    renderSlot: () => null,
    useSessions: () => undefined,
  })
  assert.equal(tree.type, 'div')
  assert.ok(tree.props['data-companion-transcript'] !== undefined)
  assert.ok(JSON.stringify(tree).includes("[data-variant='think'][data-state='ok']"), '应渲染作用域样式')
} })
tests.push({ name: '标题坐位以投影为准，地址只兜底', run() {
  const { registrations } = runApply()
  const title = registrations.find((item) => item.spec.name === 'sidebar.right.pane.tab.title')
  const withProjection = title.component({
    t: (key) => key,
    useTabInfo: () => ({ tab: { contentId: 'dsh-resource://companion/session/x?parent=p&mode=ask' } }),
    useSessions: () => ({ state: 'ready', values: { companionState: { label: 'companion-plan' } } }),
  })
  assert.ok(JSON.stringify(withProjection).includes('mode.badge.plan'), '投影说有 plan 就该是 plan')
  const withoutProjection = title.component({
    t: (key) => key,
    useTabInfo: () => ({ tab: { contentId: 'dsh-resource://companion/session/x?parent=p&mode=ask' } }),
    useSessions: () => undefined,
  })
  assert.ok(JSON.stringify(withoutProjection).includes('mode.badge.ask'))
} })
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node test/client-module.test.mjs`
Expected: 新用例找不到 `sidebar.right.pane.tab` 注册项

- [ ] **Step 3: 实现标签体、标题与历史栏**

- 标签体根节点是一个 `div`，带 `data-companion-transcript` 属性；第一个子节点是 `h('style', null, COMPANION_STYLE)`。
- 工具条：模式徽标（地址里的 mode 兜底）+ 「历史」按钮；历史展开时在对话区上方渲染 `HistoryPanel`。
- 对话区：`h(SessionProvider, { session: resource.value.reference }, renderSlot('sidebar.chat.conversation', {}))`；`resource.value === undefined` 时不渲染对话区。
- 历史数据：`useSessions(state => state.projectionsBySession[childSessionId])`，取 `state?.values?.companionTurns?.turns`；挂载时 `ctx.sessions.refreshProjections(childSessionId)`（`void` 掉）。
- `HistoryPanel`：`groupHistory` 结果倒序渲染；每条显示问题（截 120 字）与回答（截 600 字，点击展开全文）；空态显示 `t('historyEmpty')`。
- `CompanionTitle`：读同一投影的 `companionState.label`，`modeFromCompanionLabel` 成功则 `t('mode.badge.' + mode)`，否则用地址里的 mode，再否则 `t('title')`。

- [ ] **Step 4: 跑测试确认通过**

Run: `npm test`
Expected: 全部测试文件通过，最后一行是 `smoke ok` 之类（以 `scripts/build-helper.mjs` + 各 test 的退出码为准）

### Task 10: 回归与人工验收

**Files:**
- Modify: `README.md`（新增「陪伴终端」一节：入口、两种模式、预设、限制）

**Interfaces:**
- Consumes: 前面全部任务。

- [ ] **Step 1: 跑全量回归**

Run: `npm test`
Expected: 退出码 0，没有任何 FAIL 行

- [ ] **Step 2: 补 README**

写清：入口在右栏开始页、两种模式、`companion` 预设的取舍（预设选择器会多一项）、主会话里会留一行命令回执、陪伴会话占用子会话名额并且主 Agent 能在 `list_agents` 里看到它、思考的隐藏依赖宿主 `data-state` 属性。

- [ ] **Step 3: 人工验收（需要用户操作）**

重启 DSH（宿主改动），刷新页面后按 spec 第 9 节的 9 条逐步核对。**这一步不能由实现者代替**，结论写回这里：

```md
- [ ] 开始页出现「陪伴终端」卡片
- [ ] 新建后标签标题为 `陪伴·询问`，首条回答复述了主会话进展
- [ ] 第二轮提问能引用主会话的新内容
- [ ] 计划模式会先追问细节再给清单
- [ ] 生成中能看到思考，结束后思考消失
- [ ] 历史折叠栏只列问题与最终回答
- [ ] 尝试写文件被只读沙箱拒绝，不弹审批
- [ ] 关闭标签再打开，原对话还在
- [ ] 主会话只多一行命令回执
```
