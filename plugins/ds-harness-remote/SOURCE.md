# ds-harness-remote

- 上游：https://github.com/liguobao/ds-harness-remote（包在仓库的 `packages/plugin` 目录）
- 安装来源：npm `ds-harness-remote@0.6.11`（2026-12-23 核对本机 desktop profile 与 `node_modules` 实装版本为 0.6.11；初装 0.6.4 于 2026-11-10 11:40，连带引入 37 个依赖，此前记录依次为 0.6.5、0.6.7、0.6.8、0.6.9）
- 本机：未修改（0.6.5 时与 npm tarball 逐文件 `cmp` 比对过 287 个文件，全部一致；升到 0.6.11 后未重新比对）

用途：基于 P2P + 端到端加密，从 Web / 手机客户端远程访问 DSH，以及 Codex、Claude Code、Pi 等工作区。
