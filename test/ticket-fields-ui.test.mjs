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
const ticketFieldFilterStateFromView = vm.runInNewContext(`(${extractFunction('ticketFieldFilterStateFromView')})`, {})
const ticketFieldFiltersForSave = vm.runInNewContext(`(${extractFunction('ticketFieldFiltersForSave')})`, {})
const ticketFieldFilterCount = vm.runInNewContext(`(${extractFunction('ticketFieldFilterCount')})`, { ticketFieldFiltersForSave })
const taskMatchesCustomFieldFilters = vm.runInNewContext(`(${extractFunction('taskMatchesCustomFieldFilters')})`, { ticketFieldFiltersForSave })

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

test('custom field filters convert between view data, controls and typed save payloads', () => {
  const plain = (value) => JSON.parse(JSON.stringify(value))
  const fields = [
    { key: 'tier', type: 'select', options: ['A', 'B'] },
    { key: 'flagged', type: 'checkbox', options: [] },
    { key: 'score', type: 'number', options: [] },
    { key: 'due', type: 'date', options: [] },
    { key: 'note', type: 'text', options: [] },
  ]
  const state = ticketFieldFilterStateFromView({
    tier: 'A',
    flagged: false,
    score: 7.5,
    due: '2027-03-20',
    note: '重点',
    removed: 'ignored',
  }, fields)
  assert.deepEqual(plain(state), { tier: 'A', flagged: 'false', score: '7.5', due: '2027-03-20', note: '重点' })

  const saved = ticketFieldFiltersForSave({
    tier: 'A',
    flagged: 'false',
    score: '7.5',
    due: '2027-03-20',
    note: '  重点  ',
    hidden: 'ignored',
    bad_number: 'x',
  }, fields)
  assert.deepEqual(plain(saved), { tier: 'A', flagged: false, score: 7.5, due: '2027-03-20', note: '重点' })
  assert.equal(ticketFieldFilterCount({ tier: 'A', flagged: '', note: '   ', bad_number: 'x' }, fields), 1)
  assert.deepEqual(plain(ticketFieldFiltersForSave({ note: '   ', score: 'abc', flagged: 'maybe', tier: '' }, fields)), {})
  assert.deepEqual(plain(ticketFieldFiltersForSave({ flagged: 'true', note: 'A' }, fields)), { flagged: true, note: 'A' })
})

test('custom field filters match every type and combine with AND', () => {
  const fields = [
    { key: 'tier', type: 'select', options: ['A', 'B'] },
    { key: 'flagged', type: 'checkbox', options: [] },
    { key: 'score', type: 'number', options: [] },
    { key: 'due', type: 'date', options: [] },
    { key: 'note', type: 'text', options: [] },
  ]
  const task = {
    custom_fields: { tier: 'A', flagged: false, score: 7, due: '2027-03-20', note: 'Customer A 重点跟进' },
  }
  assert.equal(taskMatchesCustomFieldFilters(task, {}, fields), true)
  assert.equal(taskMatchesCustomFieldFilters(task, { tier: 'A' }, fields), true)
  assert.equal(taskMatchesCustomFieldFilters(task, { tier: 'B' }, fields), false)
  assert.equal(taskMatchesCustomFieldFilters(task, { flagged: 'false' }, fields), true)
  assert.equal(taskMatchesCustomFieldFilters(task, { flagged: 'true' }, fields), false)
  assert.equal(taskMatchesCustomFieldFilters(task, { score: '7' }, fields), true)
  assert.equal(taskMatchesCustomFieldFilters(task, { score: '7.5' }, fields), false)
  assert.equal(taskMatchesCustomFieldFilters(task, { due: '2027-03-20' }, fields), true)
  assert.equal(taskMatchesCustomFieldFilters(task, { due: '2027-03-21' }, fields), false)
  assert.equal(taskMatchesCustomFieldFilters(task, { note: 'customer a' }, fields), true)
  assert.equal(taskMatchesCustomFieldFilters(task, { note: '不存在的词' }, fields), false)
  assert.equal(taskMatchesCustomFieldFilters(task, { tier: 'A', flagged: 'false', score: '7', note: '重点' }, fields), true)
  assert.equal(taskMatchesCustomFieldFilters(task, { tier: 'A', note: '不存在' }, fields), false)
  assert.equal(taskMatchesCustomFieldFilters({ custom_fields: {} }, { tier: 'A' }, fields), false)
  assert.equal(taskMatchesCustomFieldFilters({}, { note: '重点' }, fields), false)
  assert.equal(taskMatchesCustomFieldFilters(task, { hidden: 'x' }, fields), true)
})

test('client wires custom field filters into both task views and saved views', () => {
  const hasCount = (pattern, expected, label) => {
    const count = (source.match(pattern) ?? []).length
    assert.equal(count, expected, `${label} should appear ${expected} time(s)`)
  }
  hasCount(/const fieldFilterPanel = ticketFieldFilterPanel\(\{/g, 2, 'field filter panel in the panel and global page')
  hasCount(/taskMatchesCustomFieldFilters\(task, taskFieldFilters, ticketFieldDefinitions\)/g, 2, 'field filter predicate in both task views')
  hasCount(/ticketFieldFilterStateFromView\(filters\.custom_fields, fieldDefs\)/g, 2, 'saved-view field filter restore in both views')
  assert.ok(/custom_fields: ticketFieldFiltersForSave\(taskFieldFilters, data\?\.ticket_fields \?\? \[\]\)/.test(source))
  assert.ok(/fieldFilterPanel,/.test(source))
  assert.ok(/st-field-filters/.test(source))
})
