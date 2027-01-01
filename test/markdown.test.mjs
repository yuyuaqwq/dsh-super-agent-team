import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const returnMarker = `    return {
      inject: ['slots', 'connection', 'locale'],
      apply,
    }`
const instrumented = source.replace(returnMarker, `    return {
      inject: ['slots', 'connection', 'locale'],
      apply,
      __markdown: renderMarkdownDocument,
    }`)
assert.notEqual(instrumented, source, 'client return block should be instrumentable for Markdown tests')

let definition = null
const context = {
  window: {
    __ModuleLoader__: {
      load(value) {
        definition = value
      },
    },
  },
  URL,
  console,
  setTimeout,
  clearTimeout,
}
vm.runInNewContext(instrumented, context, { filename: 'client.js' })

// Mirror React elements: children live in props.children, not a top-level property.
const react = {
  createElement(type, props, ...children) {
    const flattened = children.flat(Infinity)
    return {
      type,
      props: {
        ...(props ?? {}),
        children: flattened.length === 0 ? undefined : flattened.length === 1 ? flattened[0] : flattened,
      },
    }
  },
}
const plugin = definition.factory(name => {
  if (name === 'react') return react
  if (name === 'react-dom') return {}
  throw new Error(`unexpected client require: ${name}`)
})
const renderMarkdown = (markdown, labels = {}) => plugin.__markdown(markdown, labels)

function childrenOf(node) {
  const children = node?.props?.children
  if (children === undefined || children === null) return []
  return Array.isArray(children) ? children : [children]
}

function textOf(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  return childrenOf(node).map(textOf).join('')
}

function findAll(node, predicate, matches = []) {
  if (!node || typeof node !== 'object') return matches
  if (Array.isArray(node)) {
    for (const child of node) findAll(child, predicate, matches)
    return matches
  }
  if (predicate(node)) matches.push(node)
  for (const child of childrenOf(node)) findAll(child, predicate, matches)
  return matches
}

const find = (node, type) => findAll(node, item => item.type === type)

test('markdown renderer formats headings and inline emphasis without touching identifiers', () => {
  const tree = renderMarkdown('# 标题\n\n正文 **粗体**、*斜体*、~~删除~~ 和 `代码`，标识符 superteam_tools 保持原样。')
  const heading = find(tree, 'h1')[0]
  assert.ok(heading)
  assert.equal(textOf(heading), '标题')
  assert.equal(textOf(find(tree, 'strong')[0]), '粗体')
  assert.equal(textOf(find(tree, 'em')[0]), '斜体')
  assert.equal(textOf(find(tree, 'del')[0]), '删除')
  assert.equal(textOf(find(tree, 'code')[0]), '代码')
  assert.match(textOf(tree), /标识符 superteam_tools 保持原样/)
})

test('markdown renderer builds nested lists, ordered lists and task checkboxes', () => {
  const tree = renderMarkdown('- 第一项\n- [x] 已完成\n- [ ] 未完成\n  - 子项\n\n1. 第一\n2. 第二')
  const lists = childrenOf(tree).filter(item => item.type === 'ul' || item.type === 'ol')
  assert.equal(lists.length, 2)
  assert.equal(lists[0].type, 'ul')
  assert.equal(lists[1].type, 'ol')
  assert.equal(find(lists[0], 'input').length, 2)
  assert.equal(find(lists[0], 'input')[0].props.checked, true)
  assert.equal(find(lists[0], 'input')[1].props.checked, false)
  assert.equal(find(lists[0], 'input')[0].props['aria-label'], 'Completed')
  assert.match(textOf(lists[0]), /第一项/)
  assert.match(textOf(lists[0]), /子项/)
  assert.ok(findAll(lists[0], item => item.type === 'ul').length >= 1)
  assert.deepEqual(find(lists[1], 'li').map(textOf), ['第一', '第二'])
})

test('markdown renderer preserves fenced code and never emits raw HTML elements', () => {
  const codeTree = renderMarkdown('```js\n<script>alert(1)</script>\n```')
  assert.equal(textOf(find(codeTree, 'pre')[0]), '<script>alert(1)</script>')
  assert.equal(find(codeTree, 'script').length, 0)
  const htmlTree = renderMarkdown('<img src=x onerror=alert(1)>')
  assert.match(textOf(htmlTree), /<img src=x onerror=alert\(1\)>/)
  assert.equal(find(htmlTree, 'img').length, 0)
})

test('markdown renderer keeps links and images safe', () => {
  const tree = renderMarkdown('[安全](https://example.com/a) [危险](javascript:alert(1)) ![图](https://example.com/a.png) ![坏](javascript:alert(1))')
  const links = find(tree, 'a')
  assert.equal(links.length, 1)
  assert.equal(links[0].props.href, 'https://example.com/a')
  assert.equal(links[0].props.target, '_blank')
  assert.match(textOf(tree), /危险/)
  const images = find(tree, 'img')
  assert.equal(images.length, 1)
  assert.equal(images[0].props.src, 'https://example.com/a.png')
  assert.match(textOf(tree), /坏/)
})

test('markdown renderer formats tables, blockquotes and horizontal rules', () => {
  const tree = renderMarkdown('> 引用 **粗体**\n\n| 名称 | 值 |\n| :--- | ---: |\n| **a** | 1 |\n\n---')
  assert.equal(textOf(find(tree, 'blockquote')[0]), '引用 粗体')
  assert.equal(find(tree, 'blockquote').length, 1)
  const table = find(tree, 'table')[0]
  assert.ok(table)
  assert.equal(find(table, 'th').length, 2)
  assert.equal(find(table, 'td').length, 2)
  assert.equal(find(table, 'td')[1].props.style.textAlign, 'right')
  assert.equal(find(tree, 'hr').length, 1)
})
