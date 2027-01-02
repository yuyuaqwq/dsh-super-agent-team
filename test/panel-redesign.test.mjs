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
  assert.match(source, /const TOP_TAB_IDS = \['overview', 'tasks', 'versions', 'team', 'roles', 'repos', 'tools', 'documents', 'mailbox', 'templates', 'watch'\]/)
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

test('version tab is a ticket-reference workbench with ticket picker and pending release approval', () => {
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
    'versionTicketPickerTitle',
    'versionTicketRemove',
    'versionTicketColumnTicket',
    'versionTicketColumnStatus',
    'versionTicketColumnAssignee',
    'versionTicketFlow',
    'versionActivate',
    'versionCancelPlan',
    'versionCleanup',
    'st-version-row',
    'st-version-item-row',
    'versionActivatePausedHint',
    'versionActivateEmptyHint',
    'ticketTypeText',
    'versionExpanded',
    'st-version-caret',
    'versionCollapse',
  ]) assert.ok(body.includes(expected), `renderVersions should include ${expected}`)
  assert.match(body, /const pendingApproval = isPrimary && version\.status === 'release_ready' && approvalInfo\.requiresApproval && approvalInfo\.approval === 'pending'/)
  assert.match(body, /const isEditable = !\['released', 'cancelled'\]\.includes\(version\.status\)/)
  assert.match(body, /const canManage = isPrimary && canWrite && isEditable/)
  assert.match(body, /const planHint = !isEditable/)
  assert.match(body, /version\.status === 'cancelled'[\s\S]*?kind: 'cleanup-version'[\s\S]*?t\('versionCleanup'\)/)
  assert.match(body, /versionConfirm\.kind === 'cleanup-version'[\s\S]*?cleanupVersion\(version\)/)
  assert.match(body, /const versionListSection = h\('section', \{ key: 'version-list-section', className: 'st-card' \}/)
  assert.match(body, /const versionRowButtons = versionSummaries\.map\(version => \{/)
  assert.match(body, /versionSummaries\.flatMap\(\(version, index\) => \{[\s\S]*?return versionDetailCard && version\.id === selectedVersionId && versionExpanded[\s\S]*?\[row, versionDetailCard\][\s\S]*?: \[row\]/)
  assert.doesNotMatch(body, /items\.push\(h\('section', \{ key: 'version-detail'/)
  assert.match(body, /const ticketRows = ticketsOfVersion\.map\(ticket => \{/)
  assert.match(body, /ticketTypeTag\(ticket\.type, t, ticketTypeDefinitions\),\s*\n\s*h\('span', \{ className: 'st-version-ticket-title'/)
  assert.match(body, /const expanded = expandedVersionTicketIds\.includes\(expandKey\)/)
  assert.match(body, /toggleVersionTicketExpanded\(version\.id, ticket\)/)
  assert.match(body, /expanded \? renderTicketExpandedContent\(richTicket, \{ showVersionLink: false \}\) : null/)
  assert.doesNotMatch(body, /st-version-ticket-tags[\s\S]{0,300}ticketTypeTone\(ticket\.type/)
  assert.match(body, /assigneeRoles\.map\(roleId => h\('span', \{[\s\S]*?\}, assigneeLabel\(roleId\)\)\)/)
  assert.match(body, /ticketAssigneeRoles\(task\)\.map\(assigneeLabel\)\.join\(' \/ '\)/)
  assert.match(body, /versionTicketRemoveConfirmTitle/)
  assert.match(body, /versionTicketPickerOpen/)
  assert.match(body, /const selectableTickets = canManage && versionTicketPickerOpen/)
  assert.match(body, /version\.id === selectedVersionId \? versionExpanded : false/)
  assert.match(body, /if \(version\.id === selectedVersionId\) \{\s*\n\s*setVersionExpanded\(previous => !previous\)/)
  assert.match(body, /if \(selectedVersion && versionExpanded\) \{/)
  assert.match(source, /const \[versionExpanded, setVersionExpanded\] = React\.useState\(true\)/)
  assert.match(source, /if \(!selectedVersionId \|\| !list\.some\(version => version\.id === selectedVersionId\)\)[\s\S]*?setVersionExpanded\(true\)/)
  assert.match(source, /if \(!open \|\| activeTab !== 'versions'\) return[\s\S]*?const currentId = versionsData\?\.iteration\?\.active\?\.id[\s\S]*?setSelectedVersionId\(currentId\)[\s\S]*?setVersionExpanded\(true\)/)
  assert.match(source, /call\('getVersions', \{ sessionId \}\)/)
  assert.match(source, /call\('approveVersionRelease', \{[\s\S]*?version_id: version\.id,[\s\S]*?expected_revision: version\.revision/)
  assert.match(source, /activeTab !== 'versions'\) return[\s\S]*?void loadVersions\(\)/)
  assert.match(source, /call\('versionAction', \{ sessionId, action, \.\.\.payload \}\)/)
  for (const handler of ['createVersionPlan', 'saveVersionPlanEdit', 'addVersionTickets', 'removeVersionTicket', 'activateVersionPlan', 'cancelVersionPlan', 'cleanupVersion']) {
    assert.match(source, new RegExp(`async function ${handler}\\(`), `${handler} should exist`)
  }
  assert.match(source, /versionActionRequest\('update_plan', \{[\s\S]*?expected_revision: version\.revision,[\s\S]*?ticket_ids: nextIds,/)
  assert.match(source, /versionActionRequest\('activate', \{[\s\S]*?version_id: version\.id,[\s\S]*?expected_revision: version\.revision/)
  assert.match(source, /versionActionRequest\('cancel', \{[\s\S]*?version_id: version\.id,[\s\S]*?reason: t\('versionCancelPlanReason'\)/)
  assert.match(source, /versionActionRequest\('cleanup', \{[\s\S]*?expected_revision: version\.revision,[\s\S]*?confirm: true,[\s\S]*?reason: t\('versionCleanupReason'\)/)
  const meta = extractFunction('ticketMetaItems')
  assert.ok(meta.includes("task.version_id"))
  assert.match(meta, /className: 'st-version-tag'/)
  assert.doesNotMatch(meta, /ticket-type|t\('ticketType'\)/)
  assert.match(source, /\.st-version-row{width:100%;min-height:52px;/)
  assert.match(source, /\.st-version-item-row\{display:flex;flex-direction:column;gap:10px;/)
  assert.match(source, /\.st-version-ticket-tags\{/)
  assert.match(source, /\.st-version-priority-pill--high\{/)
  assert.match(source, /\.st-version-role-chip\.is-current\{/)
  assert.match(source, /\.st-assignee-chip--primary\{/)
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

test('client exposes unified ticket creation, configurable types, assignee filters and role inboxes', () => {
  assert.match(source, /function renderTicketCreateForm\(/)
  assert.match(source, /function renderTicketTypeManager\(/)
  assert.match(source, /if \(!Array\.isArray\(data\?\.ticket_types\)\) return null/)
  assert.match(source, /renderTicketTypeManager\(\),\s*\n\s*h\('section', \{ key: 'ticket-controls'/)
  assert.match(source, /ticketTypeReadOnly/)
  assert.match(source, /call\('createTicket', payload\)/)
  assert.match(source, /call\('saveTicketType', \{/)
  assert.match(source, /call\('deleteTicketType', \{ sessionId, key \}\)/)
  assert.match(source, /taskAssigneeFilter/)
  assert.match(source, /taskReporterFilter/)
  assert.match(source, /typeDefs = ticketTypeDefinitions\.map\(type => type\.key\)/)
  const typeText = extractFunction('ticketTypeText')
  assert.match(typeText, /definition\?\.label/)
  const overview = extractFunction('renderDetailOverview')
  assert.match(overview, /activity\.assigned_tickets/)
  assert.match(overview, /activity\.reported_tickets/)
  assert.match(source, /ticketMyTickets: '名下工单'/)
  assert.match(source, /ticketTypeManager: '工单类型'/)
})

test('template drafts and previews preserve and compare ticket types', () => {
  const fromCurrent = extractFunction('startTemplateDraftFromCurrentTeam')
  assert.match(fromCurrent, /ticket_types: Array\.isArray\(data\.ticket_types\) \? structuredClone\(data\.ticket_types\) : \[\]/)
  const fromTemplate = extractFunction('startTemplateDraftFromTemplate')
  assert.match(fromTemplate, /ticket_types: Array\.isArray\(template\.ticket_types\) \? structuredClone\(template\.ticket_types\) : \[\]/)
  assert.match(source, /const draftTicketTypes = Array\.isArray\(templateDraft\.ticket_types\)/)
  assert.match(source, /ticket_types: draftTicketTypes/)
  assert.match(source, /templateTicketTypesAdded/)
  assert.match(source, /preview\.ticket_types_updated/)
})

test('ticket rows expand inline details and clicking the title opens the ticket dialog', () => {
  const row = extractFunction('renderTaskRow')
  assert.match(row, /const expanded = expandedTaskIds\.includes\(task\.id\)/)
  assert.match(row, /className: 'st-task-expand'/)
  assert.match(row, /'aria-expanded': expanded/)
  assert.match(row, /toggleTaskExpanded\(task\.id, task\)/)
  assert.match(row, /className: 'st-task-title-btn'[\s\S]*?onClick: \(\) => setTicketTaskId\(task\.id\)/)
  assert.match(row, /expanded \? renderTicketExpandedContent\(task, \{ showVersionLink: true \}\) : null/)
  const expanded = extractFunction('renderTicketExpandedContent')
  assert.match(expanded, /className: 'st-task-expanded'/)
  assert.match(expanded, /ticketDetailsSummary/)
  assert.match(expanded, /ticketAssignee/)
  assert.match(expanded, /ticketReporter/)
  assert.match(expanded, /ticketDependencies/)
  assert.match(expanded, /ticketObjective/)
  assert.match(expanded, /ticketAcceptance/)
  assert.match(row, /ticketTypeTag\(task\.type, t, ticketTypeDefinitions\)/)
  assert.match(row, /ticketTypeTag\(task\.type, t, ticketTypeDefinitions\),\s*\n\s*h\('button', \{\s*\n\s*type: 'button',\s*\n\s*className: 'st-task-title-btn'/)
  assert.match(row, /ticketMetaItems\(task, t, ticketFieldDefinitions/)
  assert.match(expanded, /st-version-priority-pill st-version-priority-pill--\$\{merged\.priority/)
  assert.match(expanded, /st-version-severity-pill st-version-severity-pill--\$\{merged\.severity\}/)
  assert.match(expanded, /st-task-label-list/)
  assert.match(expanded, /st-version-role-chip\$\{showCurrentStep && index === currentStepIndex \? ' is-current' : ''\}/)
  assert.match(source, /async function ensureTaskDetail\(task\)/)
  assert.match(source, /call\('getTicketDetail', \{ sessionId, task_id: task\.id \}\)/)
  assert.match(source, /\.st-task-title-btn\{/)
  assert.match(source, /\.st-task-expanded\{/)
  assert.match(source, /\.st-task-expanded-meta \.st-meta-item\{/)
  assert.match(source, /\.st-version-severity-pill--blocker/)
  assert.match(source, /\.st-version-item-row\.is-expanded\{/)
})

test('ticket creation and detail editing support multiple co-assignees', () => {
  assert.match(source, /function toggleTicketCreateAssignee\(roleId\)/)
  assert.match(source, /payload\.assignee_roles = form\.assignee_roles/)
  assert.match(source, /function saveCoAssignees\(\)/)
  assert.match(source, /call\('updateTicket', \{[\s\S]*?assignee_roles: coAssigneeDraft/)
  assert.match(source, /coAssigneesEditable/)
  assert.match(source, /ticketCoAssigneesHint/)
  assert.match(source, /function roleWithHoldersLabel\(roleId, roles = \[\], employees = \[\], fallbackLabel = null\)/)
  assert.match(source, /function assigneeLabel\(roleId\) \{\s*\n\s*return roleWithHoldersLabel\(roleId, data\?\.roles \?\? \[\], data\?\.employees \?\? \[\]\)/)
  assert.match(source, /const assigneeLabel = \(roleId\) => roleWithHoldersLabel\([\s\S]*?detail\?\.roles \?\? \[\],[\s\S]*?detail\?\.employees \?\? \[\]/)
  assert.match(source, /h\('span', \{\}, assigneeLabel\(role\.role\)\)\)\)\),\s*\n\s*h\('p', \{ className: 'st-help' \}, t\('ticketCoAssigneesHint'\)\)\)/)
  assert.match(source, /\}, assigneeLabel\(roleId\)\)\)\)/)
  assert.match(source, /ticketAssigneeRoles\(task\)\.map\(assigneeLabel\)/)
  const helper = extractFunction('roleWithHoldersLabel')
  const label = new Function('roleDisplayName', `${helper}\nreturn roleWithHoldersLabel`)(
    role => role.codename ? `${role.codename}（${role.name}）` : role.name,
  )
  assert.equal(
    label('developer', [{ role: 'developer', name: '开发', employee_uids: ['E0004', 'E0007'] }], [
      { uid: 'E0004', name: '霜降', roles: ['developer'] },
      { uid: 'E0007', name: '山茶', roles: ['developer'] },
    ]),
    '开发 · 霜降 / 山茶',
  )
  assert.equal(
    label('tester', [{ role: 'tester', name: '测试 / 验收' }], [
      { uid: 'E0005', name: '听澜', roles: ['tester'] },
      { uid: 'E0006', name: '栗子', roles: ['planner'] },
    ]),
    '测试 / 验收 · 听澜',
  )
  assert.equal(label('missing', [], []), 'missing')
  assert.equal(label('pm', [], [{ uid: 'E0001', name: '格温', roles: ['pm'] }], '项目经理（PM）'), '项目经理（PM） · 格温')
  assert.match(source, /ticketAssigneeRoles\(task\)\.includes\(taskAssigneeFilter\)/)
  assert.match(source, /st-version-priority-pill--\$\{ticket\.priority\}/)
  assert.match(source, /ticketTypeTag\(ticket\.type, t, detail\?\.ticket_types \?\? \[\]\)/)
  assert.doesNotMatch(source, /meta\.push\(metaItem\('type'/)
})

test('ticket types and select field options support theme colors', () => {
  assert.match(source, /const TICKET_TONES = \['neutral', 'accent', 'success', 'warn', 'error', 'idle', 'teal', 'violet'\]/)
  assert.match(source, /TICKET_TYPE_DEFAULT_TONES = \{ feature: 'success', bug: 'error', task: 'accent', research: 'violet', chore: 'idle', epic: 'warn', incident: 'error' \}/)
  assert.match(source, /function ticketTypeTone\(type, ticketTypes = null\)/)
  assert.match(source, /function ticketFieldValueTone\(field, value\)/)
  assert.match(source, /color: form\.color \|\| 'teal'/)
  assert.match(source, /option_colors: optionColors/)
  assert.match(source, /ticketTypeColor/)
  assert.match(source, /ticketFieldOptionColors/)
  assert.match(source, /st-ticket-option-color-row/)
  assert.match(source, /ticketCustomizationHint/)
  assert.match(source, /st-form-head st-field--full/)
  assert.match(source, /st-move-field st-field--full/)
  assert.match(source, /\.st-field-form--three\{grid-template-columns:repeat\(3,minmax\(0,1fr\)\)\}/)
  assert.match(source, /st-field-form st-field-form--three/)
  assert.match(source, /\.st-tone-pill--success\{/)
  assert.match(source, /\.st-tone-pill--idle\{/)
  assert.match(source, /\.st-tone-pill--teal\{/)
  assert.match(source, /\.st-tone-pill--violet\{/)
  assert.match(source, /\.st-tone-pill--accent\{[^}]*--dsw-alias-state-business-primary/)
  assert.match(source, /\.st-tone-pill--violet\{[^}]*--dsw-alias-state-done-primary/)
})
