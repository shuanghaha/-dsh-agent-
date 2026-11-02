# 项目约定

## 文字与数学

- 中文表达专业、严谨、简洁，兼顾初学者。
- 行内数学用 `\(...\)`，行间数学用 `$$...$$`。
- 不输出流水式日记。

## 代码风格

1. 遵循 DeepSeek-Harness 的代码与注释风格，注释不复述代码。
2. 一切行为都是 Cordis 插件；注册用 `ctx.effect()` / `ctx.on()` 安装并返回 disposer，不留无法回滚的注册。
3. 服务用声明合并扩展 `interface Context`；seam 模块不导入同组的 provider 或 consumer。
4. 使用 pnpm 管理依赖，保持实现最小、清晰、可维护。

## 依赖与环境

- Python 环境使用 `uv sync` 管理。
- 使用 pnpm 管理依赖，精简工具安装在 `.local/` 下，优先使用本地工具。

## 测试反馈

- 测试放在 `tests/`，命名为 `*.spec.ts`，使用 `node:test`。
- 显式运行指定文件，例如 `.local/bin/node --import tsx --test tests/cordis.spec.ts`，不默认执行全量 `pnpm test`。
