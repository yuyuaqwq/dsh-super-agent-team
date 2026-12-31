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
  let paren = source.indexOf('(', start)
  let parenDepth = 0
  for (; paren < source.length; paren += 1) {
    const character = source[paren]
    if (character === '(') parenDepth += 1
    else if (character === ')') {
      parenDepth -= 1
      if (parenDepth === 0) break
    }
  }
  let index = source.indexOf('{', paren)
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

test('main PM panel orders workflow tabs first and uses the 工单 label', () => {
  assert.match(source, /const TOP_TAB_IDS = \['overview', 'tasks', 'versions', 'team', 'templates', 'watch'\]/)
  assert.match(source, /tabTasks: '工单'/)
  assert.match(source, /tabTasks: 'Tickets'/)
  assert.match(source, /tabVersions: '版本'/)
  assert.match(source, /tabVersions: 'Releases'/)
  assert.match(source, /taskQueue: '工单列表'/)
  assert.match(source, /taskQueue: 'Ticket list'/)
  assert.match(source, /noMatchingTasks: '没有匹配的工单'/)
  assert.match(source, /noMatchingTasks: 'No matching tickets'/)
  assert.match(source, /if \(tabId === 'versions'\) return renderVersions\(\)/)
  const overview = extractFunction('renderOverview')
  assert.match(overview, /return \[hero, hqCard, renderIterationCard\(\), stats, focusCard\]/)
  assert.doesNotMatch(overview, /hero, renderIterationCard\(\), stats, focusCard, hqCard/)
  assert.match(overview, /h\('section', \{ key: 'stats', className: 'st-card' \},\s*\n\s+h\('div', \{ className: 'st-card-head' \},\s*\n\s+h\('h3', \{ className: 'st-card-title' \}, h\(Icon, \{ name: 'list', size: 16 \}\), t\('ticketStatusSummary'\)\)\)/)
  assert.match(overview, /st-stat-grid st-overview-stats/)
})

test('version tab is a plan workbench with requirement table and pending release approval', () => {
  const body = extractFunction('renderVersions')
  for (const expected of [
    'versionsTitle',
    'versionProgressLabel',
    'versionGate',
    'versionApprovalText',
    'versionReleaseReport',
    'versionReleasePath',
    'versionApprove',
    'approveVersion',
    'loadVersions',
    'versionPlanCreate',
    'versionPlanEdit',
    'versionItemAdd',
    'versionItemRemove',
    'versionItemRequirement',
    'versionItemTicket',
    'versionItemStatus',
    'versionItemRoles',
    'versionItemPriority',
    'versionActivate',
    'versionCancelPlan',
    'st-version-row',
    'st-version-item-row',
    'stepsEditor',
    'versionActivatePausedHint',
  ]) assert.ok(body.includes(expected), `renderVersions should include ${expected}`)
  assert.match(body, /const pendingApproval = isPrimary && version\.status === 'release_ready' && approvalInfo\.requiresApproval && approvalInfo\.approval === 'pending'/)
  assert.match(body, /const canManage = isPrimary && canWrite && isPlanned/)
  assert.match(body, /const versionListSection = h\('section', \{ key: 'version-list-section', className: 'st-card' \}/)
  assert.match(body, /const itemRows = itemsOfVersion\.map\(item => \{/)
  assert.match(body, /versionItemRemoveConfirmTitle/)
  assert.match(source, /call\('getVersions', \{ sessionId \}\)/)
  assert.match(source, /call\('approveVersionRelease', \{[\s\S]*?version_id: version\.id,[\s\S]*?expected_revision: version\.revision/)
  assert.match(source, /activeTab !== 'versions'\) return[\s\S]*?void loadVersions\(\)/)
  assert.match(source, /call\('versionAction', \{ sessionId, action, \.\.\.payload \}\)/)
  assert.match(source, /setVersionsError\(t\('versionItemRequired'\)\)/)
  for (const handler of ['createVersionPlan', 'saveVersionPlanEdit', 'saveVersionItem', 'removeVersionItem', 'activateVersionPlan', 'cancelVersionPlan']) {
    assert.match(source, new RegExp(`async function ${handler}\\(`), `${handler} should exist`)
  }
  assert.match(source, /versionActionRequest\('update_plan', \{[\s\S]*?expected_revision: version\.revision[\s\S]*?items: nextItems\.map\(versionItemPayload\)/)
  assert.match(source, /versionActionRequest\('activate', \{[\s\S]*?version_id: version\.id,[\s\S]*?expected_revision: version\.revision/)
  assert.match(source, /versionActionRequest\('cancel', \{[\s\S]*?version_id: version\.id,[\s\S]*?reason: t\('versionCancelPlanReason'\)/)
  const meta = extractFunction('ticketMetaItems')
  assert.ok(meta.includes("task.version_id"))
  assert.match(meta, /className: 'st-version-tag'/)
  assert.match(source, /\.st-version-row{width:100%;min-height:52px;/)
  assert.match(source, /\.st-version-item-head,\.st-version-item-row{display:grid;/)
  const approvalText = vm.runInNewContext(`(${extractFunction('versionApprovalText')})`, {})
  const t = (key) => key
  assert.equal(approvalText('pending', t), 'versionApprovalPending')
  assert.equal(approvalText('approved', t), 'versionApprovalApproved')
  assert.equal(approvalText('rejected', t), 'versionApprovalRejected')
  assert.equal(approvalText('not_required', t), 'versionApprovalNotRequired')
  assert.equal(approvalText('not_requested', t), 'versionApprovalNotRequested')
  assert.equal(approvalText('anything-else', t), 'versionApprovalNotRequested')
})

test('global page is a basic project overview that jumps to the PM panel and auto-opens it', () => {
  const basic = extractFunction('renderBasicTeamView')
  for (const expected of ['homeBasicInfo', 'homeOpenPm', 'homeOpenPmHint', 'homeOpenPmDisabledHint', 'openPrimaryPm', 'homeUpdatedAt', 'iterationStateText']) {
    assert.ok(basic.includes(expected), `renderBasicTeamView should include ${expected}`)
  }
  for (const forbidden of ['renderMainTabs', 'renderTeamTabContent', 'renderRoleView', 'renderTasksTab', 'TicketDialog']) {
    assert.equal(basic.includes(forbidden), false, `renderBasicTeamView should not include ${forbidden}`)
  }
  assert.doesNotMatch(source, /roleId \? renderRoleView\(\) : renderTeamView\(\)/)
  assert.match(source, /\.\.\.renderBasicTeamView\(\)/)
  const open = extractFunction('openPrimaryPm')
  assert.ok(open.includes('pendingPanelOpen = { sessionId: pmSessionId, at: Date.now() }'))
  assert.ok(open.includes('pendingPanelOpen = null'))
  assert.match(source, /if \(pending\.sessionId !== sessionId\) return[\s\S]*?pendingPanelOpen = null[\s\S]*?setOpen\(true\)/)
  assert.match(source, /homeOpenPm: '打开 PM 面板'/)
  assert.match(source, /homeOpenPm: 'Open PM panel'/)
})

test('ticket workbench groups controls, compacts stats and moves field management after the list', () => {
  assert.match(source, /\.st-ticket-controls\{display:flex;flex-direction:column;gap:10px;min-width:0;padding:12px 14px;border:1px solid var\(--st-line\);border-radius:12px;background:var\(--st-card\)\}/)
  assert.match(source, /\.st-task-stats\{grid-template-columns:repeat\(auto-fit,minmax\(96px,1fr\)\);gap:8px\}/)
  assert.match(source, /\.st-task-row \.st-id\{background:color-mix\(in srgb,var\(--st-accent\) 11%,transparent\)/)
  assert.match(source, /\.st-task-board\{display:grid;grid-template-columns:repeat\(auto-fit,minmax\(232px,1fr\)\);gap:10px;align-items:start;min-width:0\}/)
  assert.doesNotMatch(source, /\.st-task-board\{[^}]*overflow-x:auto/)
  assert.doesNotMatch(source, /\.st-board-cards\{[^}]*max-height:/)
  assert.match(source, /\.st-field-manager\[open\]\{display:flex;flex-direction:column;gap:12px;padding:14px/)
  assert.doesNotMatch(source, /\.st-task-scroll\{max-height:400px/)
  assert.doesNotMatch(source, /className: 'st-form-card st-field-manager'/)
  assert.match(source, /h\('section', \{ key: 'ticket-controls', className: 'st-ticket-controls' \},\s*\n\s+toolbar,\s*\n\s+fieldFilterPanel,\s*\n\s+viewBar,\s*\n\s+sharedBar,\s*\n\s+viewStatus\),\s*\n\s+list,\s*\n\s+renderTicketFieldManager\(\),/)
})
