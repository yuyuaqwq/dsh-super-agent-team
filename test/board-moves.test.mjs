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
  return vm.runInNewContext(`(${source.slice(start, end)})`, {})
}

const ticketMovesFor = extractFunction('ticketMovesFor')
const moves = task => [...ticketMovesFor(task)].map(move => `${move.action}:${move.target}`)

test('board move rules expose only safe ticket transitions', () => {
  assert.deepEqual(moves(null), [])
  assert.deepEqual(moves({ status: 'pending' }), ['escalate:needs_human', 'close:cancelled'])
  assert.deepEqual(moves({ status: 'pending', version_id: 'V0001' }), ['escalate:needs_human', 'close:cancelled'])
  assert.deepEqual(moves({ status: 'pending', version_id: 'V0001', version_gate: true }), ['escalate:needs_human'])
  assert.deepEqual(
    moves({ status: 'needs_human', gate_resume_status: 'pending' }),
    ['resume:pending', 'close:cancelled'],
  )
  assert.deepEqual(
    moves({ status: 'needs_human', gate_resume_status: 'pending', version_id: 'V0001' }),
    ['resume:pending', 'close:cancelled'],
  )
  assert.deepEqual(
    moves({ status: 'needs_human', gate_resume_status: 'pending', version_id: 'V0001', version_gate: true }),
    ['resume:pending'],
  )
  assert.deepEqual(
    moves({ status: 'needs_human', gate_resume_status: 'ready_delivery' }),
    ['resume:ready_delivery'],
  )
  assert.deepEqual(
    moves({ status: 'cancelled', closed_by: 'ticket', reopen_status: 'pending' }),
    ['reopen:pending'],
  )
  assert.deepEqual(
    moves({ status: 'cancelled', closed_by: 'ticket', reopen_status: 'needs_human' }),
    ['reopen:needs_human'],
  )
  assert.deepEqual(moves({ status: 'cancelled', closed_by: 'delivery' }), [])
  assert.deepEqual(moves({ status: 'cancelled', closed_by: 'version' }), [])
  for (const status of ['active', 'delivering', 'ready_delivery', 'delivered']) {
    assert.deepEqual(moves({ status }), [])
  }
})
