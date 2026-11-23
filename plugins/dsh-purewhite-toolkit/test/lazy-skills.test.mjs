// 懒加载技能测试：frontmatter 解析、目录扫描、手势识别、注入体、命令协议。
// 运行：node test/lazy-skills.test.mjs
//
// 重点锁三件事：
//   1. 手势正则与宿主逐字一致——`/usr/bin`、`5/8`、`/demo。` 都不能触发；
//   2. 注入体与宿主的 renderSkillContent 逐字一致，模型侧看不出区别；
//   3. 坏技能只跳过自己，不影响同一批消息里的其它名字。

import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  PROTOCOL,
  apply,
  buildInjectedMessage,
  formatListing,
  gestureNames,
  handleCommand,
  listSkills,
  openDirectory,
  parseFrontmatter,
  readSkill,
  renderSkillContent,
} from '../lazy-skills.js'

const tests = []
const roots = []

/** 建一个一次性技能根目录。 */
function tempRoot() {
  const dir = mkdtempSync(join(tmpdir(), 'lazy-skills-test-'))
  roots.push(dir)
  return dir
}

/** 在根目录下写一个技能目录。 */
function writeSkill(dir, entryName, options = {}) {
  const { name, description = '测试技能', body = '正文内容', frontmatter = true } = options
  const target = join(dir, entryName)
  mkdirSync(target, { recursive: true })
  const lines = frontmatter
    ? ['---', ...(name === undefined ? [] : [`name: ${name}`]), `description: "${description}"`, '---', '']
    : []
  writeFileSync(join(target, 'SKILL.md'), [...lines, body, ''].join('\n'), 'utf8')
}

/** 造一条用户消息。 */
function userMessage(text) {
  return { role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } }
}

tests.push({
  name: 'frontmatter：解析 name/description 与正文',
  run() {
    const parsed = parseFrontmatter('---\nname: demo\ndescription: "带 \\"引号\\" 的描述"\n---\n\n正文\n')
    assert.ok(parsed !== undefined, '应能解析')
    assert.equal(parsed.data.name, 'demo')
    assert.equal(parsed.data.description, '带 "引号" 的描述')
    assert.equal(parsed.body.trim(), '正文')
  },
})

tests.push({
  name: 'frontmatter：没有分隔符返回 undefined',
  run() {
    assert.equal(parseFrontmatter('# 只有正文\n'), undefined)
    assert.equal(parseFrontmatter('---\nname: demo\n'), undefined, '没有闭合分隔符也是 undefined')
  },
})

tests.push({
  name: 'listSkills：好条目与坏条目分开标记',
  run() {
    const dir = tempRoot()
    writeSkill(dir, 'good-one', { name: 'good-one', description: '好技能' })
    mkdirSync(join(dir, 'no-skill-md'), { recursive: true })
    mkdirSync(join(dir, '坏名字'), { recursive: true })
    writeFileSync(join(dir, '坏名字', 'SKILL.md'), '没有 frontmatter\n', 'utf8')

    const listed = listSkills(dir)
    const good = listed.find((entry) => entry.name === 'good-one')
    assert.equal(good.ok, true)
    assert.equal(good.description, '好技能')
    assert.ok(good.file.endsWith(join('good-one', 'SKILL.md')))

    const missing = listed.find((entry) => entry.name === 'no-skill-md')
    assert.equal(missing.ok, false)
    assert.equal(missing.reason, '缺 SKILL.md')

    const broken = listed.find((entry) => entry.name === '坏名字')
    assert.equal(broken.ok, false)
    assert.equal(broken.reason, '无法解析 frontmatter')
  },
})

tests.push({
  name: 'listSkills：目录不存在时返回空数组',
  run() {
    assert.deepEqual(listSkills(join(tmpdir(), 'lazy-skills-does-not-exist-xyz')), [])
  },
})

tests.push({
  name: 'readSkill：优先同名目录，其次按 frontmatter name 匹配',
  run() {
    const dir = tempRoot()
    writeSkill(dir, 'demo', { name: 'demo', body: '直接命中' })
    writeSkill(dir, 'folder-a', { name: 'renamed', body: '改名命中' })

    assert.equal(readSkill(dir, 'demo').content, '直接命中')
    assert.equal(readSkill(dir, 'renamed').content, '改名命中')
    assert.equal(readSkill(dir, 'renamed').dir, join(dir, 'folder-a'))
    assert.equal(readSkill(dir, 'missing'), undefined)
  },
})

tests.push({
  name: 'renderSkillContent：与宿主格式逐字一致',
  run() {
    const rendered = renderSkillContent({ name: 'demo', dir: 'C:\\x\\demo', content: '正文' })
    assert.equal(
      rendered,
      [
        '<skill_content name="demo">',
        '<skill_resources>',
        'Base directory for this skill: C:\\x\\demo',
        'Resolve relative paths mentioned by this skill against the base directory before using them. Load referenced resources only as needed.',
        '</skill_resources>',
        '',
        '<skill_instructions>',
        '正文',
        '</skill_instructions>',
        '</skill_content>',
      ].join('\n'),
    )
  },
})

tests.push({
  name: 'renderSkillContent：name 与路径的转义',
  run() {
    const rendered = renderSkillContent({ name: 'a&b"c<d', dir: 'C:\\x&<>', content: 'x' })
    assert.ok(rendered.startsWith('<skill_content name="a&amp;b&quot;c&lt;d">'), 'name 要转义 & " <')
    assert.ok(rendered.includes('Base directory for this skill: C:\\x&amp;&lt;&gt;'), '路径要转义 & < >')
  },
})

tests.push({
  name: 'gestureNames：去重、按首次出现排序、只扫 source.kind=user',
  run() {
    assert.deepEqual(gestureNames([userMessage('用 /demo 和 /other 再用一次 /demo')]), ['demo', 'other'])
    assert.deepEqual(gestureNames([userMessage('开头 /at-start')]), ['at-start'])
    assert.deepEqual(gestureNames([{ role: 'user', content: [{ type: 'text', text: '/demo' }], source: { kind: 'skill-catalog' } }]), [])
    assert.deepEqual(gestureNames([{ role: 'user', content: [{ type: 'image' }], source: { kind: 'user' } }]), [])
  },
})

tests.push({
  name: 'gestureNames：路径、分数、紧跟标点都不匹配',
  run() {
    assert.deepEqual(gestureNames([userMessage('看 /usr/bin 和 5/8')]), [])
    assert.deepEqual(gestureNames([userMessage('/demo。')]), [])
    assert.deepEqual(gestureNames([userMessage('/Demo 大写不算')]), [])
  },
})

tests.push({
  name: 'buildInjectedMessage：role 与 source 正确，正文已渲染',
  run() {
    const message = buildInjectedMessage({ name: 'demo', dir: 'D:\\d', content: '正文' })
    assert.equal(message.role, 'user')
    assert.deepEqual(message.source, { kind: 'skill-invocation', name: 'demo', form: 'instructions' })
    assert.equal(typeof message.id, 'string')
    assert.ok(message.id.length > 0)
    assert.equal(message.content.length, 1)
    assert.equal(message.content[0].type, 'text')
    assert.ok(message.content[0].text.includes('<skill_instructions>\n正文\n</skill_instructions>'))
  },
})

tests.push({
  name: '协议标识是 lazy-skills/1',
  run() {
    assert.equal(PROTOCOL, 'lazy-skills/1')
  },
})

/** 假宿主：捕获事件监听、命令注册与告警。 */
function fakeHost(options = {}) {
  const listeners = []
  const commands = []
  const warns = []
  const host = {
    on(event, listener) {
      listeners.push({ event, listener })
      return () => {}
    },
    inject(services, callback) {
      if (!Array.isArray(services) || !services.includes('commands')) return
      callback({
        commands: {
          register(definition) {
            commands.push(definition)
            return () => {}
          },
        },
      })
    },
    get(name) {
      if (options.getThrows === true) throw new Error('get boom')
      if (name === 'skills') return options.skills
      if (name === 'workingDirectory') return options.workingDirectory
      return undefined
    },
    effect(factory) {
      return factory()
    },
    logger: {
      warn(...args) {
        warns.push(args.map((arg) => String(arg)).join(' '))
      },
    },
  }
  return { host, listeners, commands, warns }
}

/** 取 apply 挂上的 pre-step 监听。 */
function preStepListener(listeners) {
  const entry = listeners.find((item) => item.event === 'agent/pre-step')
  assert.ok(entry !== undefined, '应挂上 agent/pre-step')
  return entry.listener
}

/** 跑一次 pre-step：next 返回给定的决策。 */
async function runStep(listener, props, decision) {
  const next = async () => decision
  return await listener(props, next)
}

tests.push({
  name: 'pre-step：命中就追加一条注入消息，位置在末尾',
  async run() {
    const dir = tempRoot()
    writeSkill(dir, 'demo', { name: 'demo', body: '直接命中' })
    const { host, listeners } = fakeHost()
    apply(host, { dir })
    const base = { kind: 'enter', messages: [userMessage('/demo')] }
    const result = await runStep(
      preStepListener(listeners),
      { agent: {}, messages: [userMessage('/demo')] },
      base,
    )
    assert.equal(result.messages.length, 2)
    const injected = result.messages[1]
    assert.equal(injected.source.kind, 'skill-invocation')
    assert.equal(injected.role, 'user')
    assert.ok(injected.content[0].text.includes('直接命中'))
  },
})

tests.push({
  name: 'pre-step：没命中不改决策',
  async run() {
    const dir = tempRoot()
    writeSkill(dir, 'demo', { name: 'demo' })
    const { host, listeners } = fakeHost()
    apply(host, { dir })
    const base = { kind: 'enter', messages: [userMessage('今天天气不错')] }
    const result = await runStep(preStepListener(listeners), { agent: {}, messages: base.messages }, base)
    assert.equal(result, base)
  },
})

tests.push({
  name: 'pre-step：reject 决策原样返回',
  async run() {
    const dir = tempRoot()
    writeSkill(dir, 'demo', { name: 'demo' })
    const { host, listeners } = fakeHost()
    apply(host, { dir })
    const base = { kind: 'reject', reason: 'blocked' }
    const result = await runStep(preStepListener(listeners), { agent: {}, messages: [userMessage('/demo')] }, base)
    assert.equal(result, base)
  },
})

tests.push({
  name: 'pre-step：注册表已有同名技能时让路',
  async run() {
    const dir = tempRoot()
    writeSkill(dir, 'demo', { name: 'demo' })
    const { host, listeners } = fakeHost({
      skills: { async get() { return { name: 'demo' } } },
    })
    apply(host, { dir })
    const base = { kind: 'enter', messages: [userMessage('/demo')] }
    const result = await runStep(preStepListener(listeners), { agent: {}, messages: base.messages }, base)
    assert.equal(result, base, '宿主会自己注入，插件不能再注入一次')
  },
})

tests.push({
  name: 'pre-step：单条坏技能不影响同批其它名字',
  async run() {
    const dir = tempRoot()
    writeSkill(dir, 'bad', { frontmatter: false })
    writeSkill(dir, 'good', { name: 'good', body: '好的正文' })
    const { host, listeners } = fakeHost()
    apply(host, { dir })
    const messages = [userMessage('/bad /good')]
    const result = await runStep(preStepListener(listeners), { agent: {}, messages }, { kind: 'enter', messages })
    assert.equal(result.messages.length, 2)
    assert.equal(result.messages[1].source.name, 'good')
    assert.ok(result.messages[1].content[0].text.includes('好的正文'))
  },
})

tests.push({
  name: 'pre-step：热加载（第二次读到的正文是新的）',
  async run() {
    const dir = tempRoot()
    writeSkill(dir, 'demo', { name: 'demo', body: '旧正文' })
    const { host, listeners } = fakeHost()
    apply(host, { dir })
    const listener = preStepListener(listeners)

    const first = await runStep(listener, { agent: {}, messages: [userMessage('/demo')] }, { kind: 'enter', messages: [userMessage('/demo')] })
    assert.ok(first.messages[1].content[0].text.includes('旧正文'))

    writeSkill(dir, 'demo', { name: 'demo', body: '新正文' })
    const second = await runStep(listener, { agent: {}, messages: [userMessage('/demo')] }, { kind: 'enter', messages: [userMessage('/demo')] })
    assert.ok(second.messages[1].content[0].text.includes('新正文'))
    assert.ok(!second.messages[1].content[0].text.includes('旧正文'))
  },
})

tests.push({
  name: 'enabled:false 时不挂监听、不注册命令',
  run() {
    const { host, listeners, commands } = fakeHost()
    apply(host, { enabled: false })
    assert.equal(listeners.length, 0)
    assert.equal(commands.length, 0)
  },
})

tests.push({
  name: 'formatListing：协议首行 + 每条三个字段，坏条目带 !',
  run() {
    const dir = tempRoot()
    writeSkill(dir, 'alpha', { name: 'alpha', description: 'A 技能' })
    mkdirSync(join(dir, 'broken'), { recursive: true })
    const lines = formatListing(dir).split('\n')
    assert.equal(lines[0], `lazy-skills/1 ${dir}`)

    const good = lines.find((line) => line.startsWith('- alpha :: '))
    assert.ok(good !== undefined, '好条目要列出')
    assert.deepEqual(good.slice(2).split(' :: '), ['alpha', 'A 技能', join(dir, 'alpha', 'SKILL.md')])

    const bad = lines.find((line) => line.startsWith('- !broken :: '))
    assert.ok(bad !== undefined, '坏条目也要列出')
    assert.ok(bad.includes('缺 SKILL.md'))
  },
})

tests.push({
  name: 'openDirectory：目录不存在先创建，再调用系统命令',
  run() {
    const dir = join(tempRoot(), 'not-created-yet')
    const calls = []
    const command = openDirectory(dir, (name, args) => {
      calls.push({ name, args })
      return { unref() {} }
    })
    assert.equal(existsSync(dir), true, '应先建目录')
    assert.equal(calls.length, 1)
    assert.deepEqual(calls[0].args, [dir])
    const expected = process.platform === 'win32' ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open'
    assert.equal(command, expected)
    assert.equal(calls[0].name, expected)
  },
})

tests.push({
  name: 'handleCommand：open 走注入的 spawn，list 返回协议文本',
  run() {
    const dir = tempRoot()
    writeSkill(dir, 'alpha', { name: 'alpha' })
    const calls = []
    const opened = handleCommand({
      dir,
      invocation: { rawInput: 'open' },
      spawn: (name, args) => {
        calls.push({ name, args })
        return { unref() {} }
      },
    })
    assert.equal(opened.kind, 'success')
    assert.equal(calls.length, 1)
    assert.ok(opened.text.includes(dir))

    const listed = handleCommand({ dir, invocation: { rawInput: 'list' } })
    assert.equal(listed.kind, 'success')
    assert.ok(listed.text.startsWith('lazy-skills/1 '))
    assert.ok(listed.text.includes('- alpha :: '))
  },
})

tests.push({
  name: 'handleCommand：未知子命令返回 error',
  run() {
    const dir = tempRoot()
    const result = handleCommand({ dir, invocation: { rawInput: 'install foo' } })
    assert.equal(result.kind, 'error')
    assert.ok(result.text.includes('list'))
    assert.ok(result.text.includes('open'))
  },
})

tests.push({
  name: 'apply 注册 /lazy-skill，list 能跑通',
  async run() {
    const dir = tempRoot()
    writeSkill(dir, 'alpha', { name: 'alpha' })
    const { host, commands } = fakeHost()
    apply(host, { dir })
    assert.equal(commands.length, 1)
    assert.equal(commands[0].name, 'lazy-skill')
    const result = await commands[0].handler({ rawInput: '' })
    assert.equal(result.kind, 'success')
    assert.ok(result.text.startsWith('lazy-skills/1 '))
  },
})

tests.push({
  name: 'formatListing：多行描述折叠成一行（面板按行解析）',
  run() {
    const dir = tempRoot()
    const target = join(dir, 'multi')
    mkdirSync(target, { recursive: true })
    writeFileSync(
      join(target, 'SKILL.md'),
      ['---', 'name: multi', 'description: |', '  第一行', '  第二行', '---', '', '正文', ''].join('\n'),
      'utf8',
    )
    const lines = formatListing(dir).split('\n')
    assert.equal(lines.length, 2, '一个技能只能占一行')
    assert.equal(lines[1], `- multi :: 第一行 第二行 :: ${join(target, 'SKILL.md')}`)
  },
})

tests.push({
  name: 'listSkills：名字不合法与正文为空给出各自原因',
  run() {
    const dir = tempRoot()
    writeSkill(dir, 'bad-name', { name: 'Bad_Name' })
    writeSkill(dir, 'empty-body', { name: 'empty-body', body: '' })
    const listed = listSkills(dir)
    assert.equal(listed.find((entry) => entry.name === 'bad-name').reason, '名字不合法')
    assert.equal(listed.find((entry) => entry.name === 'empty-body').reason, '正文为空')
  },
})

tests.push({
  name: 'pre-step：skills 服务 getter 抛错时仍然注入',
  async run() {
    const dir = tempRoot()
    writeSkill(dir, 'demo', { name: 'demo', body: '照常注入' })
    const { host, listeners } = fakeHost({ getThrows: true })
    apply(host, { dir })
    const messages = [userMessage('/demo')]
    const result = await runStep(preStepListener(listeners), { agent: {}, messages }, { kind: 'enter', messages })
    assert.equal(result.messages.length, 2, '注册表查询失败不该吞掉注入')
    assert.ok(result.messages[1].content[0].text.includes('照常注入'))
  },
})

tests.push({
  name: 'pre-step：skills.get 抛错时仍然注入',
  async run() {
    const dir = tempRoot()
    writeSkill(dir, 'demo', { name: 'demo' })
    const { host, listeners } = fakeHost({ skills: { async get() { throw new Error('boom') } } })
    apply(host, { dir })
    const messages = [userMessage('/demo')]
    const result = await runStep(preStepListener(listeners), { agent: {}, messages }, { kind: 'enter', messages })
    assert.equal(result.messages.length, 2)
  },
})

tests.push({
  name: 'pre-step：正文超过 1 MiB 仍然注入并记一条告警',
  async run() {
    const dir = tempRoot()
    const big = 'x'.repeat(1024 * 1024 + 1)
    writeSkill(dir, 'big', { name: 'big', body: big })
    const { host, listeners, warns } = fakeHost()
    apply(host, { dir })
    const messages = [userMessage('/big')]
    const result = await runStep(preStepListener(listeners), { agent: {}, messages }, { kind: 'enter', messages })
    assert.equal(result.messages.length, 2, '大正文也要注入')
    assert.ok(result.messages[1].content[0].text.includes(big), '不能截断正文')
    assert.ok(warns.some((line) => line.includes('big') && line.includes('1 MiB')), '应记一条超限告警')
  },
})

let failed = 0
try {
  for (const test of tests) {
    try {
      await test.run()
      console.log('ok   -', test.name)
    } catch (error) {
      failed += 1
      console.error('FAIL -', test.name)
      console.error(error)
    }
  }
} finally {
  for (const dir of roots) rmSync(dir, { recursive: true, force: true })
}
console.log(`\n${tests.length - failed}/${tests.length} passed`)
process.exitCode = failed === 0 ? 0 : 1
