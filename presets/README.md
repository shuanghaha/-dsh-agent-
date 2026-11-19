# presets/ — 组合预设

一个预设 = **一份组合清单**（Cordis 的 `insert` 补丁），决定这次会话里装哪些插件、
Agent 手里有哪些工具。切换预设就是换工具箱，代码一处不用改。

```bash
dsh --preset minimal            # 用 presets/minimal.yml
dsh --preset standard           # 用默认组合（根目录 cordis.patch.yml）
dsh --preset ./my.yml           # 用任意文件
dsh --preset minimal --dump-config   # 只打印装配结果，不启动
```

## 文件职责

| 文件 | 作用 |
| --- | --- |
| `minimal.yml` | 只留 `read` / `write` / `edit`；摘掉 web、crawl、task |

`standard` **不在这里**——它直接复用根目录的 `cordis.patch.yml`，避免维护两份 21 条的副本。

## 加一个新预设

丢一个 `presets/<名字>.yml` 就行，不用改代码：`--preset <名字>` 会先找这个目录，
找不到再当文件路径解析。

最小骨架（四条服务缺一不可）：

```yaml
- insert:
    - { id: llm, name: 'dsh-mini/llm' }
    - { id: llm-deepseek, name: 'dsh-mini/llm-deepseek', config: { apiKeyEnv: DEEPSEEK_API_KEY } }
    - { id: session, name: 'dsh-mini/session' }
    - { id: system-prompt, name: 'dsh-mini/system-prompt' }
    - { id: tools, name: 'dsh-mini/tools' }
    - { id: agent, name: 'dsh-mini/agent' }
    - { id: agent-loop, name: 'dsh-mini/agent-loop' }
```

启动时会检查 `agents / llm / sessions / systemPrompt / tools` 五个服务，缺了直接报
`runtime did not initialize; missing services: …`。

## 与上游三层模型的对照

上游 DeepSeek Harness 是 **Bundles → Profiles → Patches** 三层，本质是一摞
`cordis.patch.yml` 逐层覆盖。本项目只保留两层：

| 层 | 本项目 | 说明 |
| --- | --- | --- |
| 基座 | `cordis.patch.yml` 或 `--preset` | 选一套完整组合，**替换**而非合并 |
| 覆盖 | `--patch <file>` | 追加/覆盖单个插件条目 |

顺序是「先铺预设，再盖 patch」，所以 `--preset minimal --patch extra.yml` 可以在
最小组合上只补一个插件回去，而不用复制整份清单。

## 注意

- 预设是**替换**语义：`minimal` 不会继承 `standard` 的任何插件。要"减一点"的会话，
  建议 `--preset standard --patch minus.yml` 之外，直接复制一份改更省事。
- 会话一旦开始对话就不要换预设：历史里的工具调用在新工具集下无法解释（上游同样限制）。
