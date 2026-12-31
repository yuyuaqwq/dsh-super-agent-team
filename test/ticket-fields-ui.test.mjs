import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const source = readFileSync(path.resolve(here, '..', 'client.js'), 'utf8')

function extractFunction(name) {
  const start = source.indexOf(`function ${name}(`)
  assert.ok(start >= 0, `${name} should exist in client.js`)
  let index = source.indexOf('{', start)
  let depth = 0
  let end = -1
  for (; index < source.length; index += 1) {
    const character = source[index]
    if (character === '{') depth += 1
    else if (character === '}') {
      depth -= 1
      if (depth === 0) {
        end = index + 1
        break
      }
    }
  }
  assert.ok(end > start, `${name} should have a complete body`)
  return source.slice(start, end)
}

const dict = {
  ticketFieldTypeText: '文本',
  ticketFieldTypeNumber: '数字',
  ticketFieldTypeDate: '日期',
  ticketFieldTypeCheckbox: '勾选',
  ticketFieldTypeSelect: '单选',
  ticketFieldYes: '是',
  ticketFieldNo: '否',
  ticketType: '类型',
  ticketLabels: '标签',
  ticketResolution: '关闭原因',
}
const t = (key) => dict[key] ?? key

const ticketFieldValueText = vm.runInNewContext(`(${extractFunction('ticketFieldValueText')})`, {})
const ticketFieldTypeText = vm.runInNewContext(`(${extractFunction('ticketFieldTypeText')})`, {})

test('custom field values render consistently for every supported type', () => {
  assert.equal(ticketFieldValueText({ type: 'text' }, '客户备注', t), '客户备注')
  assert.equal(ticketFieldValueText({ type: 'number' }, 42.5, t), '42.5')
  assert.equal(ticketFieldValueText({ type: 'date' }, '2027-01-31', t), '2027-01-31')
  assert.equal(ticketFieldValueText({ type: 'checkbox' }, true, t), '是')
  assert.equal(ticketFieldValueText({ type: 'checkbox' }, false, t), '否')
  assert.equal(ticketFieldValueText({ type: 'select' }, 'A', t), 'A')
  assert.equal(ticketFieldValueText({ type: 'text' }, null, t), '')
  assert.equal(ticketFieldValueText({ type: 'text' }, undefined, t), '')
  assert.deepEqual(
    ['text', 'number', 'date', 'checkbox', 'select'].map(type => ticketFieldTypeText(type, t)),
    ['文本', '数字', '日期', '勾选', '单选'],
  )
})

test('task metadata badges show defined custom fields, booleans, truncation and orphan values', () => {
  const context = {
    h: (tag, props, ...children) => ({ tag, props, children }),
    ticketTypeText: () => '任务',
    ticketSeverityText: () => '',
    ticketResolutionText: () => '',
    ticketFieldValueText,
  }
  const ticketMetaItems = vm.runInNewContext(`(${extractFunction('ticketMetaItems')})`, context)
  const longText = 'x'.repeat(80)
  const fields = [
    { key: 'tier', label: '客户层级', type: 'select', options: ['A', 'B'] },
    { key: 'flagged', label: '需关注', type: 'checkbox', options: [] },
    { key: 'note', label: '备注', type: 'text', options: [] },
  ]
  const items = ticketMetaItems({
    type: 'task',
    severity: null,
    labels: ['ui'],
    resolution: null,
    custom_fields: { tier: 'A', flagged: false, note: longText, orphan: 'legacy' },
  }, t, fields)
  const texts = items.map(item => item.children.join(''))
  assert.ok(texts.includes('客户层级 · A'))
  assert.ok(texts.includes('需关注 · 否'))
  assert.ok(texts.includes(`备注 · ${'x'.repeat(60)}…`))
  assert.ok(texts.includes('orphan · legacy'))
  assert.equal(texts.some(text => text.includes(longText)), false)
})

test('client wires custom field definitions, editing, value submission and search', () => {
  const has = (pattern, label) => assert.ok(pattern.test(source), `client.js should include ${label}`)
  has(/call\('saveTicketField'/, 'the saveTicketField RPC call')
  has(/call\('deleteTicketField'/, 'the deleteTicketField RPC call')
  has(/call\('updateTicketFields'/, 'the updateTicketFields RPC call')
  has(/renderTicketFieldManager/, 'the field manager renderer')
  has(/const fields = Array\.isArray\(data\?\.ticket_fields\)/, 'ticket field definitions from the panel snapshot')
  has(/ticketMetaItems\(task, t, ticketFieldDefinitions\)/, 'custom field badges on task rows')
  has(/taskMatchesQuery\(task, query, data\?\.ticket_fields \?\? \[\]\)/, 'custom field search in the panel')
  has(/Object\.entries\(customValues\)\.flatMap\(\(\[key, value\]\) => \[key, value === true \? 'true' : value === false \? 'false' : String\(value \?\? ''\)\]\)/, 'custom field values in the search index')
  has(/ticketFieldsEditable = Boolean\(ticket\) && !readOnly/, 'the read-only guard on field value editing')
  has(/'pending', 'needs_human'\]\.includes\(ticket\.status\)/, 'the editable ticket status guard')
  has(/expected_revision: currentTicket\.revision/, 'revision CAS when saving field values')
  has(/onFieldValuesSaved: \(\) => \{ void load\(\) \}/, 'panel refresh after saving field values')
  assert.equal((source.match(/ticketFields: '/g) ?? []).length >= 2, true, 'both locale dictionaries define custom field labels')
  has(/st-field-manager/, 'field manager styles')
})
