# dsh-turn-chime 安装、配置与卸载

插件干什么、什么时候响，见 [README.md](README.md)。

## 触发范围

默认只响两类声音：

- 主页里有过真人消息的根会话（不要求是最近一个会话）的一轮结束（`turn/end`）；
- 模型在这种会话里调用 `ask_user_question` / `exit_plan_mode`。

子代理会话、纯模型自测、定时任务、后台作业等没有主页真人消息的会话不响；长任务被后台通知续跑后结束，也按这个会话算。启动 announce 默认也关。

## 任务栏闪烁

结束音响的同一刻，Windows 上会闪 DSH 的任务栏按钮：闪 `flashCount` 次（默认 6 次，约 3 秒），然后按钮保持强调色高亮，直到你把窗口点回前台。

- 提问音不闪，只有一轮对话结束才闪；
- 窗口已经在前台时不闪——你正看着，不需要提示；
- 窗口隐藏到托盘时不闪，也不做任何其他提示；最小化到任务栏时照常闪；
- 只对 Windows 生效，其他平台自动跳过。

实现上用一个预编译的小 exe（`assets/flash-taskbar.cs`）直接调 `FlashWindowEx`，启动约 120ms，和提示音基本同步。exe 在插件加载时后台编译到 `%TEMP%\dsh-turn-chime\flash-taskbar.exe`；还没编译好时退回 `assets/flash-taskbar.ps1`（约 1.5 秒，慢但不丢功能）。

## 安装

profile 目录 `~/.dsh/profiles/desktop`，两处改动：

1. 把仓库放到 `~/.dsh/plugins/dsh-turn-chime`（克隆或直接搬过去都行）；
   `package.json` 的 `dsh.profile.bundles` 里加 `"dsh-turn-chime"`，`dependencies` 加
   `"dsh-turn-chime": "link:../../plugins/dsh-turn-chime"`。
   `link:` 后面是相对 profile 目录的路径，`../../plugins/dsh-turn-chime` 正好指到
   `~/.dsh/plugins/dsh-turn-chime`；仓库放别处就照实际位置改，不用写绝对路径；
2. 在 profile 目录跑一次 `dsh plugin --profile desktop install`，然后**完全退出** DSH
   （托盘图标右键 → 退出，不是关窗口）再启动。

宿主只在启动时组装插件树，装完不重启等于没装。

## 配置

写进 profile 的 `cordis.patch.yml`（按 id 覆盖）或直接改本包的 `cordis.patch.yml`：

```yaml
- id: turn-chime
  name: dsh-turn-chime
  config:
    sound: 1          # 结束音
    askSound: 2       # 提问音
    volume: 70
```

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `enabled` | `true` | 总开关 |
| `sound` | `1` | 结束音：内置名 `1`/`2`，或任意音频文件路径 |
| `errorSound` | `null` | `error` 时改播这个；不填就用 `sound` |
| `askSound` | `2` | 提问音：内置名、路径；`false` 关闭提问音 |
| `askTools` | `['ask_user_question','exit_plan_mode']` | 哪些工具调用算「在问你」 |
| `mainConversationOnly` | `true` | 只对主页里有过真人消息的根会话响；子代理和纯自动会话不响；关掉后回到旧行为（非子代理会话都响） |
| `requireClientPrompt` | `true` | 会话里至少有一条用户消息带 `rpcId`（Web UI 提交）才算真人会话；关掉后任意 `source.kind === 'user'` 都算 |
| `volume` | `85` | 播放音量 0–100，只对非 wav 生效（wav 跟随系统音量） |
| `announce` | `false`（本机配置） | 插件加载后先响一次，用来确认音效；默认关，避免与「只在主对话响」冲突 |
| `reasons` | `['completed','error','blocked','max-tokens','interrupted']` | 哪些收尾原因响结束音 |
| `skipSubagents` | `true` | 子代理会话不响；`mainConversationOnly` 开启时也会自动跳过 |
| `debounceMs` | `800` | 去抖窗口，毫秒；结束音和提问音各自计时 |
| `debug` | `false` | 每次响之前往宿主日志写一行，带触发原因和音效路径 |
| `command` | `null` | 自定义播放命令；填了就不再走内置播放器 |
| `highlight` | `true` | 结束音同时闪任务栏按钮；`false` 只响不闪 |
| `flashCount` | `6` | 闪烁次数，1–20；闪完由系统保持高亮 |
| `flashProcess` | `DeepSeek Harness` | 拥有主窗口的进程名；换了 DSH 桌面版进程名才需要改 |
| `flashCommand` | `null` | 调试用：填了就不再调任务栏，改跑这条命令 |

## 音效

| 名字 | 文件 | 用在哪 | 听感 |
| --- | --- | --- | --- |
| `1`（默认） | `1.wav` | 结束音 | G6→E6→C6→G5 四连音木琴下琶音，短促、带木质敲击声 |
| `2`（默认提问音） | `2.wav` | 提问音 | 同一套音色的逐音镜像：G5→C6→E6→G6 上行，像同一把琴往上划 |

两者是同一段音高序列的正反两版，音色、间隔、每个音的时长和响度一一对应，所以一听就能分出「往上」还是「往下」。

也可以直接写任意音频文件的路径（绝对路径最稳）：wav 走 SoundPlayer（起播快，音量跟系统），
mp3/m4a/ogg 等走 Windows Media Player（起播慢约 1 秒，但 `volume` 生效）。
想自己捏音色就编辑 `scripts/make-sounds.py` 再跑一次（需要 numpy）。

### 用别人的音效

把下载的一堆候选丢进一个文件夹（比如仓库根目录下的 `sfx\`），逐个试听：

```powershell
powershell -ExecutionPolicy Bypass -File tools\audition.ps1 -Path '.\sfx'
```

它会按文件名顺序播放，播之前打印 `[序号/总数] 文件名`。听到中意的，把路径抄进配置：

```yaml
config:
  sound: '.\sfx\中意的那个.wav'
```

相对路径按当前工作目录解析，拿不准就直接写绝对路径，两种都认。

## 卸载

从 `dsh.profile.bundles` 里删掉 `dsh-turn-chime`，跑 `dsh plugin --profile desktop remove dsh-turn-chime`，重启。
