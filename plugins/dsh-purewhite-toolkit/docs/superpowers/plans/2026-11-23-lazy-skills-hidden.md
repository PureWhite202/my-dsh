# 懒加载技能（hidden 模式）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development (recommended) or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让一个独立目录里的技能对 DSH 完全不可见，只在用户输入 `/名字` 时由插件现读现注入。

**Architecture:** 宿主模块 `lazy-skills.js` 在 `agent/pre-step` 上挂监听，按宿主同款正则识别 `/名字`，命中后读目录、拼 `<skill_content>`、追加一条 `skill-invocation` 消息；再用一条 `/lazy-skill` 命令给侧边栏面板供数。客户端在 `sidebar.panellist` 加一行、在 `main` 槽加一个面板。

**Tech Stack:** 纯 Node ESM（宿主侧只用 `node:fs` / `node:path` / `node:os` / `node:child_process` / `node:crypto`），客户端用页面模块表里的 React，测试用 `node:assert/strict` + 本仓库自带的 `tests` 数组运行器。

**Spec:** `docs/superpowers/specs/2026-11-23-lazy-skills-hidden-design.md`

## Global Constraints

- 宿主侧不 import 任何 `@deepseek-ai/*` 包（与 `readonly-guard.js` / `policies.js` 一致），消息对象和渲染格式按 spec 手写。
- 客户端不 `require` 任何宿主前端包；样式只用 `--dsw-alias-*` token。
- 技能名必须匹配 `^[a-z0-9]+(?:-[a-z0-9]+)*$`；手势正则与宿主逐字一致：`/(^|\s)\/([a-z0-9]+(?:-[a-z0-9]+)*)(?=\s|$)/g`。
- 渲染格式与 `renderSkillContent()` 逐字一致：name 转义 `& " <`，路径转义 `& < >`。
- 默认目录 `$DSH_HOME/lazy-skills`，没有 `DSH_HOME` 时 `~/.dsh/lazy-skills`。
- 本工作区不是 git 仓库，所有「提交」步骤替换为「跑相关测试」检查点。

## Review Focus

- **目录不存在 / 空目录**：插件照常工作，不报错、不注入、面板显示空态。
- **SKILL.md 坏掉**（无 frontmatter、缺 name、名字非法、正文空）：只跳过这一条，同批其它名字照常注入。
- **同名技能两边都有**：宿主已注册时插件必须让路，不能注入两次。
- **`/名字` 出现在不该匹配的地方**（`/usr/bin`、`5/8`、`/名字` 后直接跟标点/中文）：不触发。
- **pre-step 决策是 reject**：原样返回，不改决策、不抛错。

---

### Task 1: 宿主纯函数

**Files:**
- Create: `lazy-skills.js`
- Test: `test/lazy-skills.test.mjs`

**Interfaces:**
- Produces:
  - `parseFrontmatter(raw) -> { data: Record<string, unknown>, body: string } | undefined`
  - `listSkills(dir) -> Array<{ name, description, file, dir, ok, reason? }>`（按 name 排序；`ok:false` 时 `name` 是目录名）
  - `readSkill(dir, name) -> { name, description, file, dir, content } | undefined`
  - `renderSkillContent(skill) -> string`
  - `gestureNames(messages) -> string[]`
  - `buildInjectedMessage(skill) -> UserMessage`
  - `PROTOCOL = 'lazy-skills/1'`

- [ ] **Step 1: 写失败测试**

```js
tests.push({ name: 'frontmatter：解析 name/description 与正文', run() {
  const parsed = parseFrontmatter('---\nname: demo\ndescription: "带 \\"引号\\" 的描述"\n---\n\n正文\n')
  assert.equal(parsed.data.name, 'demo')
  assert.equal(parsed.data.description, '带 "引号" 的描述')
  assert.equal(parsed.body.trim(), '正文')
} })
tests.push({ name: 'frontmatter：没有分隔符返回 undefined', run() {
  assert.equal(parseFrontmatter('# 只有正文\n'), undefined)
} })
tests.push({ name: 'listSkills：好条目与坏条目分开标记', run() { /* 好目录 + 缺 SKILL.md 的目录 + 名字非法的目录 */ } })
tests.push({ name: 'readSkill：优先同名目录，其次按 frontmatter name 匹配', run() { /* 目录名 a 但 name: b，用 b 能读到 */ } })
tests.push({ name: 'renderSkillContent：与宿主格式逐字一致', run() {
  assert.equal(renderSkillContent({ name: 'demo', dir: 'C:\\x\\demo', content: '正文' }),
    '<skill_content name="demo">\n<skill_resources>\nBase directory for this skill: C:\\x\\demo\nResolve relative paths mentioned by this skill against the base directory before using them. Load referenced resources only as needed.\n</skill_resources>\n\n<skill_instructions>\n正文\n</skill_instructions>\n</skill_content>')
} })
tests.push({ name: 'renderSkillContent：name 与路径的转义', run() { /* & " < > 各一例 */ } })
tests.push({ name: 'gestureNames：去重、按首次出现排序、只扫 source.kind=user', run() { /* … */ } })
tests.push({ name: 'gestureNames：路径与分数不匹配', run() {
  assert.deepEqual(gestureNames([userMessage('看 /usr/bin 和 5/8')]), [])
} })
tests.push({ name: 'buildInjectedMessage：source 与 role 正确', run() {
  const message = buildInjectedMessage({ name: 'demo', dir: 'D:\\d', content: 'x' })
  assert.equal(message.role, 'user')
  assert.deepEqual(message.source, { kind: 'skill-invocation', name: 'demo', form: 'instructions' })
  assert.equal(message.content.length, 1)
  assert.equal(typeof message.id, 'string')
} })
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node test/lazy-skills.test.mjs`
Expected: 失败于 `parseFrontmatter is not defined`（模块还没导出）

- [ ] **Step 3: 实现纯函数**

签名与行为见 Interfaces。要点：

- `parseFrontmatter`：`\r\n` 归一化；首行必须 `---`；逐行取顶格 `key: value`；值支持双引号/单引号、`|`/`>` 块标量；找不到闭合 `---` 返回 `undefined`。
- `listSkills`：只遍历一级子目录（跳过以 `.` 开头的）；每个目录读 `SKILL.md`；坏条目返回 `{ ok:false, reason }`，`reason` 取 `'缺 SKILL.md'` / `'无法解析 frontmatter'` / `'名字不合法'` / `'正文为空'`。
- `readSkill`：先试 `join(dir, name, 'SKILL.md')`，解析出的 name 与参数一致就用；否则遍历所有条目按 frontmatter name 匹配。
- `renderSkillContent`：照 spec 的九行模板，name 用 `&`→`&amp;`、`"`→`&quot;`、`<`→`&lt;`；路径用 `&`→`&amp;`、`<`→`&lt;`、`>`→`&gt;`。
- `gestureNames`：跳过 `source.kind !== 'user'` 的消息与非 text 块；`String.prototype.matchAll` 配常量正则（正则要带 `g`，每次用前重建或用 `matchAll` 的副本语义）。
- `buildInjectedMessage`：`{ id: randomUUID(), role:'user', content:[{type:'text',text:…}], source:{ kind:'skill-invocation', name, form:'instructions' } }`，顶层与内容块 `Object.freeze`。

- [ ] **Step 4: 跑测试确认通过**

Run: `node test/lazy-skills.test.mjs`
Expected: `9 passed`

### Task 2: pre-step 注入

**Files:**
- Modify: `lazy-skills.js`
- Test: `test/lazy-skills.test.mjs`

**Interfaces:**
- Consumes: Task 1 的 `readSkill` / `gestureNames` / `buildInjectedMessage`。
- Produces: `export const name = 'lazy-skills'`、`export const inject = ['agents']`、`export function apply(ctx, config)`。`config` 键：`enabled`（默认 `true`）、`dir`、`commandName`（默认 `lazy-skill`）。

- [ ] **Step 1: 写失败测试**

```js
tests.push({ name: 'pre-step：命中就追加一条注入消息，位置在末尾', run() { /* 假 ctx 捕获 listener；决策 messages 长度 +1，source.kind=skill-invocation */ } })
tests.push({ name: 'pre-step：没命中不改决策', run() { /* 决策对象引用相等 */ } })
tests.push({ name: 'pre-step：reject 决策原样返回', run() { /* 返回同一个对象 */ } })
tests.push({ name: 'pre-step：注册表已有同名技能时让路', run() { /* ctx.get('skills').get 返回定义 → 不注入 */ } })
tests.push({ name: 'pre-step：单条坏技能不影响同批其它名字', run() { /* a 坏 b 好 → 只注入 b */ } })
tests.push({ name: 'pre-step：热加载（第二次读到的正文是新的）', run() { /* 同一 ctx 连续两次，改文件后断言新内容 */ } })
tests.push({ name: 'enabled:false 时不挂监听', run() { /* ctx.on 未被调用 */ } })
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node test/lazy-skills.test.mjs`
Expected: 新增用例失败于 `apply is not defined`

- [ ] **Step 3: 实现**

- `apply` 读配置：`enabled` 为假直接 return；`dir` 默认 `$DSH_HOME/lazy-skills` 或 `~/.dsh/lazy-skills`，支持 `~/` 前缀展开与相对路径（相对插件目录）。
- 挂 `ctx.on('agent/pre-step', async (props, next) => {...})`：`decision = await next()`；`decision == null || decision.kind === 'reject'` 直接返回；整段注入包在 `try/catch` 里，出错只告警并返回原决策。
- 注入循环：对 `gestureNames(props.messages)` 每个名字先 `readSkill`，命中后再 `await registeredElsewhere(...)`；`registeredElsewhere` 用 `ctx.get('skills')?.get(name, { cwd, scope: agent, signal })`，拿不到服务或抛错都返回 `false`；`cwd` 从 `ctx.get('workingDirectory')?.ensure(agent, signal)` 取，失败就省略。
- 返回 `{ ...decision, messages: [...decision.messages, ...injections] }`。

- [ ] **Step 4: 跑测试确认通过**

Run: `node test/lazy-skills.test.mjs`
Expected: `16 passed`

### Task 3: `/lazy-skill` 命令

**Files:**
- Modify: `lazy-skills.js`
- Test: `test/lazy-skills.test.mjs`

**Interfaces:**
- Produces:
  - `formatListing(dir, skills?) -> string`，首行 `lazy-skills/1 <绝对目录>`，其后 `- <name> :: <description> :: <file>`，坏条目为 `- !<目录名> :: <原因> :: <file>`。
  - `openDirectory(dir, spawnImpl?) -> string`，返回所用命令名。
  - `handleCommand({ dir, invocation, spawnImpl }) -> { kind: 'success'|'error', text: string }`。

- [ ] **Step 1: 写失败测试**

```js
tests.push({ name: '命令 list：协议首行 + 每条三个字段', run() { /* 断言首行、字段数、坏条目以 ! 开头 */ } })
tests.push({ name: '命令 open：目录不存在时先创建，再调用 spawn', run() { /* 假 spawn 记录调用；断言 explorer.exe + 目录 */ } })
tests.push({ name: '命令未知子命令：返回 error', run() { /* text 含可用子命令 */ } })
tests.push({ name: '命令注册：ctx.inject 收到 commands 后注册', run() { /* 假 ctx.inject 捕获 → register 被调用一次，name=lazy-skill */ } })
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node test/lazy-skills.test.mjs`
Expected: 新用例失败

- [ ] **Step 3: 实现**

- `ctx.inject(['commands'], scope => …)` 里注册，`input: { hint: 'list | open' }`，`handler: invocation => handleCommand({ dir, invocation, spawnImpl })`。
- `list`（空参数同 `list`）：`formatListing(dir)`。
- `open`：`mkdirSync(dir, { recursive: true })` 后用 `spawn(platform === 'win32' ? 'explorer.exe' : platform === 'darwin' ? 'open' : 'xdg-open', [dir], { detached: true, stdio: 'ignore' })`，`unref()`，返回 `已打开 <dir>`。
- 其它子命令：`{ kind: 'error', text: '未知子命令 "<verb>"；可用：list、open' }`。

- [ ] **Step 4: 跑测试确认通过**

Run: `node test/lazy-skills.test.mjs`
Expected: `20 passed`

### Task 4: 装配

**Files:**
- Modify: `package.json`（`exports` 加 `"./lazy-skills": "./lazy-skills.js"`，`files` 加 `"lazy-skills.js"`，`dsh.client.inject` 加 sidebar / layout / session / connection / locale 五个包，`description` 补一句）
- Modify: `cordis.patch.yml`（第一个 `- insert:` 列表加一行 `lazy-skills`）

- [ ] **Step 1: 改 package.json 与 cordis.patch.yml**

```yaml
- insert:
    - id: purewhite-toolkit
      name: dsh-purewhite-toolkit
      config: { … }
    - id: lazy-skills
      name: dsh-purewhite-toolkit/lazy-skills
      config:
        enabled: true
        # dir: ~/.dsh/lazy-skills
```

- [ ] **Step 2: 语法与解析校验**

Run: `node --check lazy-skills.js`
Expected: 无输出、退出码 0

Run: `node -e "import('node:fs').then(fs=>console.log(require('node:assert').ok(fs.existsSync('lazy-skills.js'))))"`
Expected: 无异常

Run: `node -e "const y=require('js-yaml');"` 不可用（无依赖）→ 改用宿主解析：见 Task 6 的 `--dump-config` 或直接 `node --input-type=module -e "…"` 读文本断言包含 `lazy-skills`。

- [ ] **Step 3: 检查 package.json 可解析且字段正确**

Run: `node -e "const p=require('./package.json'); console.log(p.exports['./lazy-skills'], p.files.includes('lazy-skills.js'), p.dsh.client.inject.length)"`
Expected: `./lazy-skills.js true 6`

### Task 5: 侧边栏入口与面板

**Files:**
- Modify: `client.js`
- Test: `node --check client.js`（浏览器模块无法在 node 里跑，靠语法检查 + 真机验证）

**Interfaces:**
- Consumes: `/lazy-skill list` 的 `lazy-skills/1` 文本协议。
- Produces: `sidebar.panellist` 注册（`id: 'lazy-skills'`、`order: 40`）与 `main` keyed 面板（`key: 'lazy-skills'`）。

- [ ] **Step 1: 写面板组件**

`LazySkillsPanel({ t })`：读 `ctx.get('uiSession')?.adapter?.current` 的 `getSnapshot().key`；有会话时 `ctx.get('remote')?.commands?.execute?.(sessionId, '/lazy-skill list', [])`；解析首行协议与 `- a :: b :: c` 行；渲染标题、目录、`刷新` / `打开目录` 按钮、条目（`/名字`、描述、复制按钮）、空态与错误行。

- [ ] **Step 2: 注册图标与面板**

```js
ctx.slots.inject('sidebar.panellist', () => ctx.slots.register(
  { name: 'sidebar.panellist', id: 'lazy-skills', order: 40, label: () => t('lazy.label'), locale: 'lazy-skills' },
  LazySkillsIcon,
))
```

图标与面板都只在 `ctx.slots.inject` 回调里注册，保证随侧边栏声明装卸。面板注册用 `{ name: 'main', key: 'lazy-skills', locale: 'lazy-skills' }`，和图标放进同一个 `ctx.slots.inject('main', …)` 嵌套里（参考 `dsh-mnemon` 的写法），避免出现「有面板没入口」或反之。

- [ ] **Step 3: locale 与样式**

`ctx.locale.register('lazy-skills', { zh, en })`；样式全部内联 + `--dsw-alias-*` token，不引外部样式表。

- [ ] **Step 4: 语法检查**

Run: `node --check client.js`
Expected: 无输出、退出码 0

### Task 6: 文档与全量回归

**Files:**
- Modify: `README.md`（新增「懒加载技能（hidden 模式）」一节：目录约定、手势、`/lazy-skill`、面板、配置、生效方式、限制）
- Modify: `package.json`（`scripts.test` 加入 `test/lazy-skills.test.mjs`）

- [ ] **Step 1: 写 README 一节**

包含：默认目录、子目录 + SKILL.md 要求、`/名字` 用法、改完立即生效、`/lazy-skill list|open`、面板入口、配置表（`enabled` / `dir` / `commandName`）、不注册任何技能、和普通技能同名时让路、技能名避开宿主命令名。

- [ ] **Step 2: 把新测试接进 `npm test`**

在 `scripts.test` 的链里加 `node test/lazy-skills.test.mjs`。

- [ ] **Step 3: 全量回归**

Run: `node test/lazy-skills.test.mjs && node test/skills-register.test.mjs && node test/skills.test.mjs && node test/policies.test.mjs && node test/readonly-guard.test.mjs && node test/agent-mode-guard.test.mjs && node test/smoke.mjs`
Expected: 全部通过（smoke 会真截一张屏）

- [ ] **Step 4: 交付说明**

README、设计文档、计划文档路径；需要刷新页面才出现侧边栏入口；需要重载插件才挂上新宿主模块。

## Self-Review

- Spec 覆盖：目录约定（Task 1）、手势（Task 1/2）、注入体（Task 1）、冲突（Task 2）、失败处理（Task 2）、命令（Task 3）、装配（Task 4）、面板（Task 5）、文档与回归（Task 6）。非目标（安装/删除/编辑）没有任务，符合 spec。
- 类型一致性：`readSkill` 返回的 `{ name, description, file, dir, content }` 在 Task 2/3 都按同一形状使用；`listSkills` 的 `ok/reason` 在 `formatListing` 里按 `ok` 分支。
- Review Focus 五条都有对应用例：空目录（Task 1 `listSkills`）、坏文件（Task 2 坏技能不影响其它）、同名让路（Task 2）、误匹配（Task 1 手势）、reject（Task 2）。
- 比例：计划比 spec 短，代码块集中在测试断言与装配片段。
