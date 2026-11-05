import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { parse } from 'yaml'

interface PatchRow {
  id?: unknown
  name?: unknown
}

type PatchEntry = { insert?: PatchRow[] }

interface PackageJson {
  exports?: Record<string, string | { default?: string }>
}

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const patchPath = join(root, 'cordis.patch.yml')
const packageJson = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as PackageJson

function readRows(): PatchRow[] {
  const document: unknown = parse(readFileSync(patchPath, 'utf8'))
  assert.ok(Array.isArray(document), 'cordis.patch.yml 的根必须是序列')
  const rows = (document as PatchEntry[]).flatMap((entry) => entry.insert ?? [])
  assert.ok(rows.length > 0, 'cordis.patch.yml 至少插入一个插件')
  return rows
}

test('每一行组合都指向存在的 src 模块', () => {
  for (const row of readRows()) {
    assert.equal(typeof row.name, 'string', `插件 name 必须是字符串: ${String(row.name)}`)
    const match = /^dsh-mini\/(.+)$/.exec(row.name as string)
    assert.ok(match, `插件名必须形如 dsh-mini/<文件>: ${String(row.name)}`)
    const target = packageJson.exports?.[`./${match[1]}`]
    const exported = typeof target === 'string' ? target : target?.default
    assert.ok(exported, `package.json exports 缺少 ./${match[1]}`)
    const modulePath = join(root, exported.replace(/^\.\/lib\//, 'src/').replace(/\.js$/, '.ts'))
    assert.ok(existsSync(modulePath), `缺少模块: ${modulePath}`)
  }
})

test('插件 id 唯一', () => {
  const ids = readRows().map((row) => row.id)
  for (const id of ids) assert.equal(typeof id, 'string', '插件 id 必须是字符串')
  assert.equal(new Set(ids).size, ids.length, '插件 id 必须唯一')
})
