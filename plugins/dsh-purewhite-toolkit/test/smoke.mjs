// 冒烟测试：用假 ctx 走一遍「注册 -> 内置技能注册 -> 真实执行 -> 渲染」。
// 运行：node test/smoke.mjs
// machine_env 会真的探测本机环境（首次约 3–4 秒），不需要任何构建步骤。

import assert from 'node:assert/strict'

import { apply } from '../index.js'

async function main() {
  // 1. 注册：默认配置下注册 machine_env
  const registered = []
  const ctx = {
    tools: { register(definition) { registered.push(definition); return () => {} } },
    effect(factory) { return factory() },
  }
  apply(ctx, {})
  const tool = registered.find((item) => item.name === 'machine_env')
  assert.ok(tool, '应该注册 machine_env 工具')
  assert.equal(typeof tool.execute, 'function')
  assert.ok(tool.output && typeof tool.output.render === 'function')
  assert.equal(tool.isConcurrencySafe(), true, 'machine_env 是只读工具，应可并发')
  console.log('ok 注册:', tool.name)

  // 2. 内置技能注册：DSH 的 skills.register 要求 source 是非空字符串。
  // 缺了会抛「loaded skill "x" source must be a string」，整轮启动被标成失败，
  // 技能不会出现在目录里。这里锁住契约，避免以后又退回只传 path。
  {
    const skillSpecs = []
    const skillsCtx = {
      skills: { register(spec) { skillSpecs.push(spec); return () => {} } },
      effect(factory) { return factory() },
    }
    const skillHost = {
      tools: { register() { return () => {} } },
      effect(factory) { return factory() },
      inject(services, callback) {
        if (Array.isArray(services) && services.includes('skills')) callback(skillsCtx)
      },
    }
    apply(skillHost, {})
    assert.ok(skillSpecs.length >= 1, '应当注册至少一个内置技能')
    for (const spec of skillSpecs) {
      assert.equal(typeof spec.source, 'string', `${spec.name} 的 source 必须是字符串`)
      assert.ok(spec.source.length > 0, `${spec.name} 的 source 不能为空`)
      assert.equal(typeof spec.name, 'string')
      assert.equal(typeof spec.description, 'string')
      assert.ok(spec.content.length > 0, `${spec.name} 的正文不能为空`)
    }
    console.log('ok 内置技能:', skillSpecs.map((s) => `${s.name}(${s.source})`).join(', '))
  }

  // 3. 真实执行：scope=summary 应返回本机环境报告
  const value = await tool.execute(
    { scope: 'summary', refresh: true },
    { agent: { session: { header: { cwd: process.cwd() } } } },
  )
  assert.equal(value.ok, true, `machine_env 应成功，实际：${JSON.stringify(value)}`)
  assert.equal(value.scope, 'summary')
  assert.ok(Array.isArray(value.report?.tools) && value.report.tools.length > 0, '应返回工具清单')
  assert.ok(Array.isArray(value.report.groups) && value.report.groups.length > 0, '应返回分类分组')
  const blocks = tool.output.render({}, value)
  assert.equal(blocks[0].type, 'text')
  assert.match(blocks[0].text, /# 本机环境/u, '渲染结果应有「本机环境」标题')
  console.log(`ok 执行: 平台 ${value.report.host?.platform ?? '?'}，${value.report.tools.length} 个常用工具`)

  // 4. env=false 且 skills=false 时不注册任何东西
  const none = []
  apply(
    { tools: { register(definition) { none.push(definition); return () => {} } }, effect: (factory) => factory() },
    { env: false, skills: false },
  )
  assert.equal(none.length, 0, 'env=false 且 skills=false 时不应注册任何工具')
  console.log('ok 关掉: env=false、skills=false')

  console.log('\n全部通过')
}

main().catch((error) => {
  console.error('冒烟测试失败:', error)
  process.exit(1)
})
