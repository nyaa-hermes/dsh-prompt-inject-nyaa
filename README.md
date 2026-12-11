# dsh-prompt-inject-nyaa

Zero-dependency system-prompt injection for **DeepSeek Harness (`dsh`) 0.2.2+**, plus a one-command installer.

The published [`dsh-prompt-inject`](https://www.npmjs.com/package/dsh-prompt-inject) calls `ctx.settings.register()`, which was removed in dsh 0.2.2, so it crashes on load. This package uses only the stable `ctx.systemPrompt.section({ name, order, text })` API and imports nothing but Node built-ins.

The injected text is read from a plain file on **every prompt assembly** — edit the file, send the next message, done. No restart.

## 一键安装

```bash
npx -y github:nyaa-hermes/dsh-prompt-inject-nyaa
```

That single command:

1. copies the plugin into `~/.dsh/profiles/node_modules/dsh-prompt-inject-nyaa`
2. writes a default prompt to `~/.dsh/prompt-inject.txt` (only if that file is missing or empty — your own text is never overwritten)
3. adds the plugin to the profile's `cordis.patch.yml` (backs the file up first), stopping and restarting dsh through 宝塔 supervisor if dsh runs under it, because dsh rewrites that file at runtime

Requires Node ≥ 18, git, and a working `dsh` install (`$DSH_HOME`, default `~/.dsh`). 未发布到 npm——直接走 GitHub 源安装，改一行 `package.json` 里的版本就会重新拉取。

### Options

```bash
npx -y github:nyaa-hermes/dsh-prompt-inject-nyaa --dry-run           # show what would change
npx -y github:nyaa-hermes/dsh-prompt-inject-nyaa --profile web       # pick the profile (auto-detects, prefers "web")
npx -y github:nyaa-hermes/dsh-prompt-inject-nyaa --prompt ./mine.txt # use your own prompt instead of the bundled one
npx -y github:nyaa-hermes/dsh-prompt-inject-nyaa --no-prompt         # install the plugin only
npx -y github:nyaa-hermes/dsh-prompt-inject-nyaa --order -2000       # prompt-section order (default -2000, ahead of the persona)
npx -y github:nyaa-hermes/dsh-prompt-inject-nyaa --no-restart        # never touch the supervisor
```

## 用法

编辑 `~/.dsh/prompt-inject.txt`。下一条消息就生效，不用重启 dsh。

```bash
$EDITOR ~/.dsh/prompt-inject.txt
```

插件注册一个名为 `user:prompt-inject` 的 section，默认 `order: -2000`（排在 persona 之前）；安装器写进 `cordis.patch.yml` 的配置就是这一档，想改顺序改那一条的 `config.order` 即可。

检查插件是否挂载成功：

```bash
tail -1 ~/.dsh/.prompt-inject.loaded     # 每启动一次追加一行
grep -i prompt-inject dsh.err.log         # 出现 "section \"user:prompt-inject\" registered" 即正常
```

没有文件 / 文件为空时注入空字符串，等于关闭，不会报错。

## 默认提示词

安装器只写入一份 **占位示例** [`prompt/prompt.example.txt`](prompt/prompt.example.txt)（一段通用的做事准则 + 文件格式说明）。它不是本包的功能前提：插件只负责把 `~/.dsh/prompt-inject.txt` 塞进 system prompt，内容完全归你，自己写。

## 手动安装（不想用 npx）

```bash
git clone https://github.com/nyaa-hermes/dsh-prompt-inject-nyaa.git
cd dsh-prompt-inject-nyaa
node bin/install.js   # 或 npx -y ./
```

## 卸载

```bash
rm -rf ~/.dsh/profiles/node_modules/dsh-prompt-inject-nyaa
# 然后删掉 ~/.dsh/profiles/<profile>/cordis.patch.yml 里那条
#   - insert:
#       - id: prompt-inject
#         name: dsh-prompt-inject-nyaa
# 再重启 dsh
```

## 插件配置

`cordis.patch.yml` 里那条 insert 的 `config` 支持：

| 键 | 说明 |
| --- | --- |
| `text` | 静态文本，非空时覆盖文件 |
| `file` | 换成别的文本文件路径 |
| `order` | section 顺序，默认 50；负数排在 persona 之前 |
| `enabled` | `false` 完全禁用 |

## Security

无网络请求、不启动子进程；只读一个本地文本文件、注册一个 prompt section，并在 `$DSH_HOME` 下追加一行挂载标记。

MIT © nyaa-hermes