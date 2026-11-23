import assert from 'node:assert/strict'
import test from 'node:test'
import { CombinedAutocompleteProvider, visibleWidth } from '@earendil-works/pi-tui'
import {
  createCommands,
  findCommand,
  formatHelp,
  parseCommand,
  slashCommands,
  type CommandContext,
} from '../src/app/commands.ts'

function stub(overrides: Partial<CommandContext> = {}) {
  const printed: string[] = []
  const calls: string[] = []
  let busyFlag = false
  const ctx: CommandContext = {
    scheme: 'dark',
    model: 'deepseek-chat',
    busy: () => busyFlag,
    session: () => ({ name: 'work', events: 7 }),
    listSessions: () => [
      { name: 'work', events: 7, last: '11-20 09:00' },
      { name: 'demo', events: 3, last: '11-21 10:00' },
    ],
    newSession: () => {
      calls.push('new')
      return { name: 'fresh-1' }
    },
    switchSession: (id: string) => {
      calls.push(`switch:${id}`)
      return id === 'work'
    },
    tools: () => ['read', 'write'],
    print: (text) => printed.push(text),
    exit: () => calls.push('exit'),
    clear: () => calls.push('clear'),
    expand: (index = 1) => {
      calls.push(`expand:${index}`)
      return true
    },
    ...overrides,
  }
  return { ctx, printed, calls, setBusy: (v: boolean) => { busyFlag = v } }
}

function dispatch(input: string) {
  const parsed = parseCommand(input)
  assert.ok(parsed, `应解析为命令: ${input}`)
  const command = findCommand(createCommands(), parsed.name)
  assert.ok(command, `应找到命令: ${parsed.name}`)
  const harness = stub()
  command.run(harness.ctx, parsed.args)
  return harness
}

test('parseCommand 只把斜杠开头的输入当命令', () => {
  assert.deepEqual(parseCommand('/exit'), { name: 'exit', args: [] })
  assert.deepEqual(parseCommand('  /expand 2  '), { name: 'expand', args: ['2'] })
  assert.deepEqual(parseCommand('/HELP'), { name: 'help', args: [] })
  assert.equal(parseCommand('查一下 requests 的依赖树'), undefined)
  assert.equal(parseCommand('/'), undefined)
  assert.equal(parseCommand('   '), undefined)
})

test('findCommand 认名字、别名与前导斜杠，且大小写无关', () => {
  const commands = createCommands()
  assert.equal(findCommand(commands, 'exit')?.name, 'exit')
  assert.equal(findCommand(commands, '/exit')?.name, 'exit')
  assert.equal(findCommand(commands, 'quit')?.name, 'exit')
  assert.equal(findCommand(commands, 'Unknown'), undefined)
})

test('formatHelp 每条命令一行，名字补斜杠，描述列对齐', () => {
  const commands = createCommands()
  const lines = formatHelp(commands)
  assert.equal(lines.length, commands.length)
  for (const command of commands) assert.ok(lines.some((line) => line.includes(`/${command.name}`)))
  // 描述文本在每行里的起始列必须一致（padding 会吃掉双空格，不能按空格数判断）
  // 用显示列比较：标签里有 CJK，字符下标与显示列不是一回事
  const columns = lines.map((line, index) => visibleWidth(line.slice(0, line.lastIndexOf(commands[index]!.description))))
  assert.equal(new Set(columns).size, 1, '描述列应对齐')
  assert.ok(columns[0]! > 2, '描述前应有缩进与分隔')
})

test('slashCommands 交给补全菜单时名字不带斜杠，参数提示保留', () => {
  const items = slashCommands(createCommands())
  assert.ok(items.every((item) => !item.name.startsWith('/')))
  const expand = items.find((item) => item.name === 'expand')
  assert.equal(expand?.argumentHint, '[序号]')
})

test('/exit 与 /quit 都触发退出', () => {
  assert.deepEqual(dispatch('/exit').calls, ['exit'])
  assert.deepEqual(dispatch('/quit').calls, ['exit'])
})

test('/clear 触发清屏', () => {
  assert.deepEqual(dispatch('/clear').calls, ['clear'])
})

test('/expand 缺省展开最近一条，非法序号只提示不调用', () => {
  assert.deepEqual(dispatch('/expand').calls, ['expand:1'])
  assert.deepEqual(dispatch('/expand 3').calls, ['expand:3'])
  for (const bad of ['/expand 0', '/expand -1', '/expand abc', '/expand 1.5']) {
    const { calls, printed } = dispatch(bad)
    assert.deepEqual(calls, [], `${bad} 不应调用 expand`)
    assert.ok(printed.some((line) => line.includes('用法')), `${bad} 应给出用法提示`)
  }
})

test('/help 不带参数列出全部命令，带参数只显示该条', () => {
  const all = dispatch('/help')
  assert.equal(all.printed.length, createCommands().length + 1)
  const single = dispatch('/help expand')
  assert.equal(single.printed.length, 1)
  assert.ok(single.printed[0]!.includes('/expand'))
})

test('/session /model /tools /theme 读出上下文状态', () => {
  assert.ok(dispatch('/session').printed[0]!.includes('work'))
  assert.ok(dispatch('/session').printed[0]!.includes('7'))
  assert.ok(dispatch('/model').printed[0]!.includes('deepseek-chat'))
  assert.ok(dispatch('/tools').printed[0]!.includes('read'))
  assert.ok(dispatch('/theme').printed[0]!.includes('dark'))
})

test('未知命令不会被当成模型输入（由调用方拦截），注册表里不含它', () => {
  assert.equal(findCommand(createCommands(), 'nosuch'), undefined)
})

test('Editor 的 `/` 补全只列命令，选中后回填 `/name ` 并留光标', async () => {
  const provider = new CombinedAutocompleteProvider(slashCommands(createCommands()), process.cwd())
  const suggestions = await provider.getSuggestions(['/ex'], 0, 3, {
    signal: new AbortController().signal,
  })
  assert.ok(suggestions, '输入 /ex 应给出候选')
  assert.deepEqual(
    suggestions.items.map((item) => item.value).sort(),
    ['exit', 'expand'],
  )
  const exit = suggestions.items.find((item) => item.value === 'exit')
  assert.ok(exit)
  const applied = provider.applyCompletion(['/ex'], 0, 3, exit, suggestions.prefix)
  assert.equal(applied.lines[0], '/exit ')
})

test('sessions 列出全部会话并标记当前', () => {
  const h = dispatch('/sessions')
  const out = h.printed.join('\n')
  assert.match(out, /▶ work/)
  assert.match(out, /demo  ·  3 条事件/)
})

test('new：空闲时开新会话并提示新名字', () => {
  const h = dispatch('/new')
  assert.ok(h.calls.includes('new'))
  assert.match(h.printed.join('\n'), /fresh-1/)
})

test('new：busy 时拒绝且不执行', () => {
  const h = stub({ busy: () => true })
  const parsed = parseCommand('/new')
  assert.ok(parsed)
  const command = findCommand(createCommands(), parsed.name)
  assert.ok(command)
  command.run(h.ctx, parsed.args)
  assert.match(h.printed.join('\n'), /中断/)
  assert.ok(!h.calls.includes('new'))
})

test('session 带会话名则切换；不存在时提示', () => {
  const ok = dispatch('/session work')
  assert.ok(ok.calls.includes('switch:work'))
  const missing = dispatch('/session nope')
  assert.match(missing.printed.join('\n'), /不存在/)
})

test('session 无参数显示当前会话', () => {
  const h = dispatch('/session')
  assert.match(h.printed.join('\n'), /work · 7 条事件/)
})
