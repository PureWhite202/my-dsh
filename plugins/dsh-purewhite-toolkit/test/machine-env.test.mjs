// machine_env 工具的单元测试：全部用假探针，不依赖本机真的装了什么。
// 运行：node test/machine-env.test.mjs

import assert from 'node:assert/strict'

import {
  COMMON_TOOLS,
  apply,
  buildWindowsScript,
  collectEnvironment,
  createMachineEnvTool,
  normalizeEnvConfig,
  renderEnvValue,
} from '../index.js'

/**
 * 造一个假的探针：只认识 table 里的工具，其余一律当作没装。
 * 同时记下每次调用的名字列表，供缓存测试断言。
 */
function fakeProbe(table) {
  const calls = []
  const run = async (names) => {
    calls.push([...names])
    const found = new Map()
    for (const name of names) {
      if (Object.hasOwn(table, name)) found.set(name, table[name])
      else found.set(name, null)
    }
    return found
  }
  run.calls = calls
  return run
}

const FIXTURE = {
  node: { path: 'C:\\Program Files\\nodejs\\node.exe', version: 'v22.11.0' },
  python: { path: 'C:\\Python313\\python.exe', version: 'Python 3.13.1' },
  git: { path: 'C:\\Program Files\\Git\\cmd\\git.exe', version: 'git version 2.47.1' },
  winget: { path: 'C:\\Windows\\System32\\winget.exe', version: 'v1.11.430' },
}

function fakeExec() {
  return { agent: { session: { header: { cwd: process.cwd() } } } }
}

function fakeCtx() {
  return { get() { return undefined } }
}

const HOST = {
  platform: 'win32',
  osVersion: 'Microsoft Windows 11 专业版',
  release: '10.0.28000',
  arch: 'x64',
  memoryGB: 31.2,
  hostname: 'PUREWHITE',
}

// ---------- 1. 常用清单 ----------

{
  assert.ok(Array.isArray(COMMON_TOOLS), 'COMMON_TOOLS 应该是数组')
  const node = COMMON_TOOLS.find((entry) => entry.name === 'node')
  assert.equal(node?.category, 'runtime', 'node 应归到 runtime')
  const git = COMMON_TOOLS.find((entry) => entry.name === 'git')
  assert.equal(git?.category, 'tool', 'git 应归到 tool')
  assert.ok(COMMON_TOOLS.some((entry) => entry.name === 'winget'), '清单里应有 winget')
  for (const entry of COMMON_TOOLS) {
    assert.equal(typeof entry.name, 'string')
    assert.ok(['runtime', 'package-manager', 'tool', 'shell'].includes(entry.category), `${entry.name} 的分类不认识`)
  }
  console.log('ok 常用清单')
}

// ---------- 2. 采集：有 / 没有 ----------

{
  const probe = fakeProbe(FIXTURE)
  const report = await collectEnvironment({ host: HOST, runProbe: probe, env: { PATH: 'C:\\Windows' }, now: () => 0 })
  const node = report.tools.find((tool) => tool.name === 'node')
  assert.equal(node.found, true)
  assert.equal(node.version, 'v22.11.0')
  assert.equal(node.path, 'C:\\Program Files\\nodejs\\node.exe')
  assert.ok(report.missing.includes('docker'), '没装的 docker 应进缺失清单')
  assert.ok(report.missing.includes('pnpm'), '没装的 pnpm 应进缺失清单')
  assert.ok(!report.missing.includes('node'), '装了的 node 不该进缺失清单')
  assert.equal(report.groups.find((group) => group.category === 'runtime')?.items.length > 0, true)
  console.log('ok 采集分类')
}

// ---------- 3. 采集：探针失败不能炸 ----------

{
  const runProbe = async () => {
    throw new Error('probe blew up')
  }
  const report = await collectEnvironment({ host: HOST, runProbe, env: {}, now: () => 0 })
  assert.equal(report.tools.length, COMMON_TOOLS.length, '探针整体失败时仍应返回全部工具条目')
  assert.equal(report.tools.every((tool) => tool.found === false), true)
  assert.ok(report.warnings.length >= 1, '探针失败应记一条 warning')
  console.log('ok 探针失败降级')
}

// ---------- 4. 环境变量白名单与脱敏 ----------

{
  const probe = fakeProbe(FIXTURE)
  const report = await collectEnvironment({
    host: HOST,
    runProbe: probe,
    env: {
      PATH: 'C:\\Windows;C:\\Tools',
      JAVA_HOME: 'C:\\Java\\jdk21',
      MY_API_TOKEN: 'sk-should-not-leak',
      DB_PASSWORD: 'hunter2',
      GOROOT: 'C:\\Go',
    },
    now: () => 0,
  })
  assert.equal(report.vars.JAVA_HOME, 'C:\\Java\\jdk21')
  assert.equal(report.vars.GOROOT, 'C:\\Go')
  assert.equal(report.vars.MY_API_TOKEN, undefined, '带 TOKEN 的变量必须被过滤')
  assert.equal(report.vars.DB_PASSWORD, undefined, '带 PASSWORD 的变量必须被过滤')
  assert.deepEqual(report.pathEntries, ['C:\\Windows', 'C:\\Tools'])
  console.log('ok 环境变量脱敏')
}

// ---------- 5. 渲染 ----------

{
  const probe = fakeProbe(FIXTURE)
  const report = await collectEnvironment({ host: HOST, runProbe: probe, env: {}, now: () => 0 })
  const blocks = renderEnvValue({ ok: true, scope: 'summary', report, cached: false })
  assert.equal(blocks[0].type, 'text')
  const text = blocks[0].text
  assert.match(text, /常用但缺失/u, 'summary 应有缺失清单小节')
  assert.match(text, /docker/u)
  assert.match(text, /v22\.11\.0/u, '应带 node 版本')
  assert.match(text, /PUREWHITE/u, '应带主机名')
  assert.doesNotMatch(text, /undefined/u, '渲染结果里不该出现 undefined')
  console.log('ok 渲染 summary')
}

// ---------- 6. 工具执行：scope 分发与缓存 ----------

{
  const probe = fakeProbe(FIXTURE)
  const tool = createMachineEnvTool(fakeCtx(), { probe, host: HOST })

  const summary = await tool.execute({}, fakeExec())
  assert.equal(summary.ok, true)
  assert.equal(summary.scope, 'summary')
  assert.equal(summary.cached, false)

  const again = await tool.execute({}, fakeExec())
  assert.equal(again.cached, true, '第二次应命中缓存')
  assert.equal(probe.calls.length, 1, '缓存命中时不应再探测')

  const forced = await tool.execute({ refresh: true }, fakeExec())
  assert.equal(forced.cached, false)
  assert.equal(probe.calls.length, 2, 'refresh 应强制重新探测')

  console.log('ok scope 分发与缓存')
}

// ---------- 7. scope=tool ----------

{
  const probe = fakeProbe(FIXTURE)
  const tool = createMachineEnvTool(fakeCtx(), { probe, host: HOST })

  const one = await tool.execute({ scope: 'tool', name: 'git' }, fakeExec())
  assert.equal(one.ok, true)
  const oneText = renderEnvValue(one)[0].text
  assert.match(oneText, /git version 2\.47\.1/u)

  const unknown = await tool.execute({ scope: 'tool', name: '__definitely_missing__' }, fakeExec())
  assert.equal(unknown.ok, false)
  assert.equal(unknown.code, 'ToolNotFound')

  const noName = await tool.execute({ scope: 'tool' }, fakeExec())
  assert.equal(noName.ok, false)
  assert.equal(noName.code, 'MISSING_NAME')
  console.log('ok scope=tool')
}

// ---------- 8. scope=path ----------

{
  const probe = fakeProbe(FIXTURE)
  const report = await collectEnvironment({
    host: HOST,
    runProbe: probe,
    env: { PATH: 'C:\\A;C:\\B', JAVA_HOME: 'C:\\Java' },
    now: () => 0,
  })
  const blocks = renderEnvValue({ ok: true, scope: 'path', report, cached: false })
  const text = blocks[0].text
  assert.match(text, /C:\\A/u)
  assert.match(text, /JAVA_HOME/u)
  console.log('ok scope=path')
}

// ---------- 9. 配置默认值 ----------

{
  const config = normalizeEnvConfig({})
  assert.equal(config.toolName, 'machine_env')
  assert.equal(config.ttlMs, 120000)
  const custom = normalizeEnvConfig({ envToolName: 'sysenv', envTtlMs: 5000 })
  assert.equal(custom.toolName, 'sysenv')
  assert.equal(custom.ttlMs, 5000)
  const disabled = normalizeEnvConfig({ env: false })
  assert.equal(disabled.enabled, false)

  // 配置要真的接进工具定义，不能只停在 normalizeEnvConfig 里
  const customTool = createMachineEnvTool(fakeCtx(), { envToolName: 'sysenv', envTtlMs: 5000 })
  assert.equal(customTool.name, 'sysenv', 'envToolName 应改掉工具名')
  const defaultTool = createMachineEnvTool(fakeCtx(), {})
  assert.equal(defaultTool.name, 'machine_env', '没配时应回退默认名')
  console.log('ok 配置默认值')
}

// ---------- 10. Windows 探针脚本：锁住踩过的坑 ----------

{
  const script = buildWindowsScript(['node', 'git'])
  assert.match(script, /'node'/u, '工具名应进脚本')
  assert.ok(script.includes('cmd /c'), '版本捕获必须经 cmd 合并 stderr，否则 java/npm 的版本拿不到')
  assert.ok(!script.includes('2>&1 | Select-Object'), '不能用管道截断输出：会污染 $LASTEXITCODE，还会让版本串台')
  assert.ok(script.includes('$ver = $null'), '每轮必须重置 $ver，避免沿用上一轮的值')
  assert.ok(script.includes('-CommandType Application'), '只认可执行文件，避免把 PowerShell 别名当成真命令')
  console.log('ok Windows 探针脚本')
}

// ---------- 11. apply 接线 ----------

{
  const names = []
  const host = {
    tools: { register(definition) { names.push(definition.name); return () => {} } },
    effect(factory) { return factory() },
  }
  apply(host, { env: false })
  assert.ok(!names.includes('machine_env'), 'env=false 时不应注册 machine_env')
  assert.ok(names.includes('screenshot'), '截图工具不应受 env 开关影响')

  const renamed = []
  const host2 = {
    tools: { register(definition) { renamed.push(definition.name); return () => {} } },
    effect(factory) { return factory() },
  }
  apply(host2, { envToolName: 'sysenv' })
  assert.ok(renamed.includes('sysenv'), 'envToolName 应一路传到注册的工具名')
  assert.ok(!renamed.includes('machine_env'), '改名后不应再注册默认名')
  console.log('ok apply 接线')
}

console.log('\n全部通过')
