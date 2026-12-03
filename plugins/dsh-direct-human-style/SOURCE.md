# dsh-direct-human-style

- 上游：https://github.com/pseudonymzjt/dsh-direct-human-style（npm 上最新版就是 0.2.1，2026-11-30 发布）
- 安装来源：npm `dsh-direct-human-style@0.2.1`（profile 里声明的是 `^0.2.1`；2026-12-04 04:17 装进 desktop profile，随后核对 `node_modules` 实装版本为 0.2.1。本条是补记，此前仓库里没有这个插件的任何记录）
- 本机：npm 原样安装，未与 tarball 逐文件比对；当前实装 14 个文件（`index.js`、`prompt.js`、`rules.js`、`analyze.js`、`writing.js`、`writing-rules.zh.md`、`cordis.patch.yml`、`package.json`、`README.md`、`LICENSE`、`LICENSE-CC-BY-4.0.txt`、`icon.svg`、`locale/en.json`、`locale/zh.json`）
- bundle 形态：`dsh.bundle.patch` 指向 `cordis.patch.yml`，只插一行 `id: direct-human-style`；没有浏览器半边，宿主侧注册三个工具
- 常驻开销：在 order 100 挂约 2 千字符的文风契约（`prompt.js` 里两段模板字符串 1406 + 499 字符，插件 README 自述合计 1977 字符、约 1400 tokens/轮），完整清单不常驻

用途：常驻文风约束。每轮往系统提示词里写两份契约——通用直白文风（结论先行、直接说是什么、该下判断就下、去元话语、具体压抽象、句长自然交替、长度跟着信息走，附必删套话与必拆句式表）和长文写作精简标准（管功能词、逗号位置、对举、防御句、命题式连接词、段尾格言、免责句）。三个工具按需取完整内容：`humanize_check` 扫稿子给出命中与节奏指标，`humanize_rules` 取四份腔调清单，`writing_rules` 取 24 条长篇写作标准全文与 ✗/✓ 示例。

本仓库只记来源，不放源码。
