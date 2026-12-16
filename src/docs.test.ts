import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { catalog } from './tools/catalog'
import { parseRoute } from './router'

// Guards against the docs drifting from the app: every tool is described in docs/TOOLS.md,
// and the README's tool count matches the registry.
const read = (f: string) => readFileSync(`${process.cwd()}/${f}`, 'utf8')

describe('docs match the registry', () => {
  it('docs/TOOLS.md has a table row for every tool, by id and title', () => {
    // A tool title can link to its detailed usage and limits.
    const doc = read('docs/TOOLS.md').replace(/\[([^\]\n]+)\]\((features\/[\w-]+\.md)\)/g, (_, title, path) => {
      expect(existsSync(`docs/${path}`), path).toBe(true)
      return title
    })
    for (const t of catalog) expect(doc, t.id).toContain(`| \`${t.id}\` | ${t.title} |`)
  })
  it('keeps all directory routes unique, reachable and listed once in the roadmap', () => {
    const routes = [...read('todo.md').matchAll(/\(`#\/([a-z0-9-]+)`\)/g)].map(m => m[1]!)
    expect(new Set(routes).size).toBe(routes.length)
    expect(routes.sort()).toEqual(catalog.map(t => t.id).sort())
    for (const tool of catalog) {
      const route = parseRoute(`#/${tool.id}`)
      expect(route.name, tool.id).toBe('category' in tool ? 'utility' : 'tool')
    }
  })
  it('the README says how many tools there are', () => {
    expect(read('README.md')).toContain(`**${catalog.length} tools**`)
  })
})
