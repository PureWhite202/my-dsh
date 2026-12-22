# dsh-redo

- 上游：https://github.com/Imzl-zl/dsh-redo
- 安装来源：npm `dsh-redo@0.7.1`（profile 里声明的是精确版本 `0.7.1`，2026-12-23 核对本机 desktop profile 与 `node_modules` 实装版本为 0.7.1。本条是补记，此前仓库里没有这个插件的任何记录）
- 本机：npm 原样安装，未与 tarball 逐文件比对；当前实装 7 个文件（`lib/index.js`、`lib/client.js`、`cordis.patch.yml`、`package.json`、`README.md`、`CHANGELOG.md`、`LICENSE`）
- 宿主要求：`engines.dsh` 为 `>=0.2.2-rc.1 <0.3.0`
- bundle 形态：`dsh.bundle.patch` 指向 `cordis.patch.yml`，只插一行 `id: redo`；浏览器半边由 `package.json` 的 `dsh.client` 声明，不需要第二行

用途：编辑或重试已经发出去的用户消息，并原地重新生成。DSH 的会话日志只追加，消息发出后没有「改一下再发」的入口，这个插件把这件事补上：选中自己发过的消息改文字、换图片，模型上下文从那条消息回退重算，不新建会话、不重开对话。

本仓库只记来源，不放源码。
