import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const clientPath = path.resolve(here, '..', 'client.js')
const packagePath = path.resolve(here, '..', 'package.json')
const source = readFileSync(clientPath, 'utf8')

const THEME_TOKENS = new Set([
  '--dsw-alias-bg-base',
  '--dsw-alias-bg-layer-1',
  '--dsw-alias-bg-layer-2',
  '--dsw-alias-bg-overlay',
  '--dsw-alias-border-l1',
  '--dsw-alias-border-l2',
  '--dsw-alias-brand-primary',
  '--dsw-alias-label-primary',
  '--dsw-alias-label-secondary',
  '--dsw-alias-state-error-primary',
  '--dsw-alias-state-business-primary',
  '--dsw-alias-state-done-primary',
  '--dsw-alias-state-idle-primary',
  '--dsw-alias-state-success-primary',
  '--dsw-alias-state-warn-primary',
  '--dsw-specific-sidebar-fill',
])

function loadClient() {
  let captured
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(entry) { captured = entry },
      },
    },
  }
  vm.runInNewContext(source, sandbox, { filename: clientPath })
  assert.ok(captured, 'client.js should register itself with the module loader')
  assert.equal(captured.id, 'dsh-super-agent-team')

  const requested = []
  const fakeRequire = (name) => {
    requested.push(name)
    if (name === 'react') return { createElement: () => null }
    if (name === 'react-dom') return { createPortal: () => null }
    throw new Error(`unexpected client import: ${name}`)
  }
  const plugin = captured.factory(fakeRequire)
  let localeArgs = null
  const registrations = []
  const ctx = {
    effect: (effect) => effect(),
    locale: {
      register: (namespace, dictionaries) => {
        localeArgs = { namespace, dictionaries }
        return () => {}
      },
    },
    slots: {
      inject: (owner, callback) => callback(),
      register: (options, component) => {
        registrations.push({ options: { ...options }, component })
        return () => {}
      },
    },
  }
  plugin.apply(ctx)
  return { plugin, requested, localeArgs, registrations }
}

test('client registers its locale and composer dock entry', () => {
  const { plugin, localeArgs, registrations } = loadClient()
  assert.deepEqual(Array.from(plugin.inject), ['slots', 'connection', 'locale'])
  assert.equal(localeArgs.namespace, 'superteam.panel')
  const dock = registrations.find((entry) => entry.options.name === 'conversation.composer.dock')
  assert.ok(dock, 'the composer dock entry should be registered')
  assert.equal(typeof dock.component, 'function')
  assert.deepEqual({ ...dock.options }, {
    name: 'conversation.composer.dock',
    id: 'superteam-panel',
    order: 30,
    locale: 'superteam.panel',
  })
})

test('client guards working role direct chats opened from the sidebar with a notice and composer cover', () => {
  const { registrations } = loadClient()
  const notice = registrations.find((entry) => entry.options.name === 'conversation.input.dock')
  assert.ok(notice, 'the working-role notice should be registered above the composer')
  assert.equal(typeof notice.component, 'function')
  assert.deepEqual({ ...notice.options }, {
    name: 'conversation.input.dock',
    id: 'superteam-work-notice',
    order: 20,
    locale: 'superteam.panel',
  })
  const guard = registrations.find((entry) => entry.options.name === 'conversation.input.overlay')
  assert.ok(guard, 'the autonomous-seat composer cover should be registered')
  assert.equal(typeof guard.component, 'function')
  assert.deepEqual({ ...guard.options }, {
    name: 'conversation.input.overlay',
    id: 'superteam-composer-guard',
    order: 10,
    locale: 'superteam.panel',
  })
  assert.match(source, /getEmployeeChatForSession/)
  assert.match(source, /claimant === 'employee-seat'/)
  assert.match(source, /leaveEmployeeMessage/)
  assert.match(source, /forceEmployeeMeeting/)
  assert.match(source, /roleWorkBlockedText/)
  assert.match(source, /roleWorkBannerPm/)
  assert.match(source, /roleWorkLeaveNotice/)
  assert.match(source, /roleWorkForcedNotice/)
  assert.match(source, /superteam_resume/)
  assert.match(source, /props\.useSession\(s => s\.running\)/)
  assert.match(source, /useEmployeeChatWatch\(props\.sessionId, sessionRunning\)/)
  assert.match(source, /\.st-role-work-banner\{/)
  assert.match(source, /\.st-composer-guard\{/)
})

test('client exposes the multi-role meeting dialog and starts meetings through the Host', () => {
  assert.match(source, /function RoleMeetingDialog\(/)
  assert.match(source, /call\('startEmployeeMeeting', \{/)
  assert.match(source, /sessionId,\s+employees: selected,\s+topic: topic\.trim\(\),\s+confirm: true,\s+interrupt,/)
  assert.match(source, /interrupt_confirmed: true/)
  assert.match(source, /setMeetingOpen\(true\)/)
  assert.match(source, /meetingOpen && data\?\.initialized/)
  assert.match(source, /meetingInterruptLabel/)
  assert.match(source, /meetingStartInterrupt/)
  assert.match(source, /employee\.activity\?\.status === 'working'/)
  assert.match(source, /\.st-meeting-roles\{/)
  assert.match(source, /\.st-meeting-speech\{/)
  assert.match(source, /meetingPmNotified/)
})

test('client offers quick-create team in an uninitialized workspace and opens the new PM session', () => {
  assert.match(source, /async function quickCreateTeam\(/)
  assert.match(source, /call\('createTeam', \{ sessionId \}\)/)
  assert.match(source, /quickCreateTeamHint/)
  assert.match(source, /busy === 'createTeam' \? t\('creatingTeam'\) : t\('quickCreateTeam'\)/)
  assert.match(source, /closePanel\(true\)/)
  assert.match(source, /sessionsUi && typeof sessionsUi\.refresh === 'function'/)
  assert.match(source, /initHintOther: '当前会话不是「超级团队」预设。可以点下面的「快速创建团队」/)
})

test('client renders the panel before token usage finishes and merges usage asynchronously', () => {
  assert.match(source, /call\('getPanel', \{ sessionId: requestedSessionId, include_usage: false \}\)/)
  assert.match(source, /async function loadRoleUsage\(requestId, requestedSessionId\)/)
  assert.match(source, /call\('getEmployeeUsage', \{ sessionId: requestedSessionId \}\)/)
  assert.match(source, /applyEmployeeUsageToPanel/)
  assert.match(source, /result\.usage_pending === true/)
  assert.match(source, /usageLoadingNotice/)
})

test('client registers the Superteam sidebar entry and global home page', () => {
  const { registrations } = loadClient()
  const nav = registrations.find((entry) => entry.options.name === 'sidebar.panellist')
  assert.ok(nav, 'the left sidebar entry should be registered')
  assert.equal(typeof nav.component, 'function')
  assert.deepEqual({ ...nav.options, label: undefined }, {
    name: 'sidebar.panellist',
    id: 'superteam',
    order: 60,
    label: undefined,
    locale: 'superteam.panel',
  })
  assert.equal(typeof nav.options.label, 'function')
  assert.equal(nav.options.label(), '超级团队')

  const home = registrations.find((entry) => entry.options.name === 'main')
  assert.ok(home, 'the global main panel should be registered')
  assert.equal(typeof home.component, 'function')
  assert.deepEqual({ ...home.options }, {
    name: 'main',
    key: 'superteam',
    locale: 'superteam.panel',
  })
  assert.equal(registrations.length, 5)
})

test('every client translation key exists in both languages', () => {
  const { localeArgs } = loadClient()
  const zh = localeArgs.dictionaries.zh
  const en = localeArgs.dictionaries.en
  const used = new Set([...source.matchAll(/\bt\('([^']+)'\)/g)].map((match) => match[1]))
  assert.ok(used.size > 100, 'the panel should use a substantial localized vocabulary')
  assert.deepEqual([...used].filter((key) => !(key in zh)), [], 'missing zh keys')
  assert.deepEqual([...used].filter((key) => !(key in en)), [], 'missing en keys')
  assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort(), 'zh and en should stay in lockstep')
})

test('client styles stay inside the published DSH theme tokens', () => {
  const tokens = new Set([...source.matchAll(/--dsw-[a-z0-9-]+/g)].map((match) => match[0]))
  assert.ok(tokens.size > 0)
  assert.deepEqual([...tokens].filter((token) => !THEME_TOKENS.has(token)), [], 'unexpected theme tokens')
  assert.doesNotMatch(source, /#[0-9a-fA-F]{3,8}\b/, 'no literal hex colors')
  assert.doesNotMatch(source, /\brgba?\(/, 'no literal rgb/rgba colors')
  assert.doesNotMatch(source, /\bhsla?\(/, 'no literal hsl/hsla colors')
  assert.doesNotMatch(source, /(?:linear|radial)-gradient/, 'the panel should not depend on decorative gradients')
})

test('client uses only React runtime modules and ships the new tabbed shell', () => {
  const { requested } = loadClient()
  assert.deepEqual(requested.sort(), ['react', 'react-dom'])
  assert.match(source, /\.st-dialog\{/)
  assert.match(source, /\.st-dialog--compact\{width:min\(560px,calc\(100vw - 32px\)\)\}/, 'empty and loading states use a compact dialog width')
  assert.match(source, /compactDialog \? ' st-dialog--compact'/, 'the compact width is applied to no-tab states')
  assert.match(source, /\.st-tabs\{/)
  assert.match(source, /\.st-role-list\{/)
  assert.match(source, /\.st-form-card\{/)
  assert.match(source, /\.st-record\{/)
  assert.match(source, /\.st-backdrop\{[^}]*align-items:center/, 'the dialog stays centered once its height is measured')
  assert.match(source, /max-height:min\(900px,calc\(100vh - 32px\)\)/, 'the dialog is capped by the viewport')
  assert.doesNotMatch(source, /[;{]height:min\(900px/, 'the dialog should not use a fixed height that creates blank space')
  assert.match(source, /\.st-panel-stack\{/, 'all tabs are laid out together for the one-time height measurement')
  assert.match(source, /getComputedStyle\(body\)/, 'the initial height is measured from the rendered tab stack and its padding')
  assert.match(source, /scrollbar-gutter:stable/, 'the body reserves scrollbar space to avoid horizontal shifts')
  assert.match(source, /\.st-state-fill\{/, 'loading and empty states are centered inside the body')
  assert.doesNotMatch(source, /watch-summary/, 'the watch summary is not duplicated on Overview')
  assert.match(source, /\.st-header\{[^}]*cursor:grab/, 'the header exposes a drag cursor')
  assert.match(source, /onPointerDown: beginDrag/, 'the header is the drag handle')
  assert.match(source, /\.st-task-toolbar\{/, 'tasks expose search and status filters')
  assert.match(source, /\.st-ticket-controls\{/, 'ticket controls are grouped in one workbench panel')
  assert.doesNotMatch(source, /\.st-task-scroll\{max-height:400px/, 'the ticket list uses the panel body scroll instead of a nested scroller')
  assert.match(source, /function taskMatchesQuery\(/, 'task filtering is implemented in the client')
  assert.match(source, /function roleMemoryStat\(/, 'role rows can surface memory compaction warnings')
})

test('client global home page is read-only and reuses the workspace-scoped RPCs', () => {
  const { registrations } = loadClient()
  const home = registrations.find((entry) => entry.options.name === 'main')
  assert.ok(home)
  assert.match(source, /async function loadTeams\(/)
  assert.match(source, /function selectTeam\(/)
  assert.match(source, /function openPrimaryPm\(/)
  assert.match(source, /call\('listTeams', \{\}\)/)
  assert.match(source, /call\('getTeam', \{ workspace_id: workspaceId \}\)/)
  assert.match(source, /call\('getTeamEmployeeDetail', \{/)
  assert.match(source, /workspaceUi\.openSession\(pmSessionId\)/)
  assert.match(source, /homeReadOnlyNote/)
  assert.match(source, /\.st-home\{/)
  assert.match(source, /\.st-home-layout\{/)
  assert.match(source, /ctx\.layout\.selectPanel|sidebar\.panellist/)
})

test('client global home page keeps titlebar clearance, refresh errors and read failures visible', () => {
  const homeBaseRule = source.match(/\n\.st-home\{([^\n]*)\}/)?.[1] ?? ''
  assert.ok(homeBaseRule, 'the base .st-home rule should exist')
  assert.doesNotMatch(homeBaseRule, /padding-top:/, 'Windows AppFrame already clears the caption; the page must not add it twice')
  assert.match(source, /html\[data-platform='darwin'\] \.st-home\{padding-top:var\(--dsh-frame-top-clearance,0px\)\}/, 'only the macOS page header adds the extra clearance')
  assert.match(source, /if \(options\.reloadRole === true\) setRefreshFailed\(true\)/, 'a project refresh failure should surface even while role details are open')
  assert.match(source, /function renderRoleView\(\)[\s\S]*?if \(teamError\) \{[\s\S]*?roleChildren\.push/, 'role view should keep a refresh failure visible')
  assert.match(source, /teams\.length === 0[\s\S]*?if \(listErrors\.length > 0\)/, 'an unreadable workspace list must not render the no-projects empty state')
  assert.match(source, /t\('homeUnavailableTitle'\)/)
})

test('client role form selects models and reasoning effort from the DSH catalog instead of free text', () => {
  const packageJson = JSON.parse(readFileSync(packagePath, 'utf8'))
  assert.ok(packageJson.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-model-selection'))
  assert.ok(packageJson.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-workspace'))
  assert.match(source, /ctx\.get\('modelDirectories'\)/)
  assert.match(source, /service\.readCatalog\(\)/)
  assert.match(source, /service\.refreshCatalog\(\)/)
  assert.match(source, /service\.catalogState\.subscribe\(sync\)/)
  assert.match(source, /function renderModelFields\(\)/)
  assert.match(source, /function renderModelFieldsFor\(draft, updateDraft, idPrefix\)/)
  assert.match(source, /updateDraft\(\(previous\) => \(\{/)
  assert.match(source, /h\('optgroup', \{ key: group\.id, label: groupLabel \}, \.\.\.options\)/)
  assert.match(source, /model\?\.reasoning\?\.efforts/)
  assert.match(source, /disabled: groups\.length === 0/)
  assert.match(source, /modelsRefresh/)
  assert.match(source, /modelCurrentUnavailable/)
  assert.match(source, /currentConfigPending/)
  assert.match(source, /status === 'ready' \? t\('modelCurrentUnavailable'\) : t\('currentConfigPending'\)/)
  assert.match(source, /if \(efforts\.length > 0 \|\| draft\.effort\) \{/)
  assert.match(source, /t\('chooseModel'\)/)
  assert.doesNotMatch(source, /t\('provider'\)/, 'provider id should not be shown as a manual text field')
  assert.doesNotMatch(source, /t\('modelId'\)/, 'model id should not be shown as a manual text field')
  assert.doesNotMatch(source, /placeholder: 'commandcode'/)
  assert.doesNotMatch(source, /placeholder: 'deepseek\/deepseek-v4\.1-flash'/)
})

test('client template tab exposes preview, guarded apply and custom template editing', () => {
  assert.match(source, /const TOP_TAB_IDS = \['overview', 'tasks', 'versions', 'team', 'roles', 'repos', 'tools', 'documents', 'mailbox', 'templates', 'watch'\]/)
  assert.match(source, /tabTemplates:/)
  assert.match(source, /function renderTemplatesTab\(\)/)
  assert.match(source, /function renderTemplatePreview\(\)/)
  assert.match(source, /function renderTemplateEditor\(\)/)
  assert.match(source, /function renderTemplateRoleForm\(\)/)
  assert.match(source, /function renderTemplateDiffRow\(/)
  assert.match(source, /function startTemplateDraftFromTemplate\(template, copy\)/)
  assert.match(source, /function startTemplateDraftFromCurrentTeam\(\)/)
  assert.match(source, /call\('listTemplates', \{\}\)/)
  assert.match(source, /call\('previewTemplate', \{ sessionId, template_id: templateId \}\)/)
  assert.match(source, /call\('applyTemplate', \{ sessionId, template_id: templateId \}\)/)
  assert.match(source, /call\('saveTemplate', payload\)/)
  assert.match(source, /call\('deleteTemplate', \{ sessionId, template_id: templateId \}\)/)
  assert.match(source, /applyTemplateById\(preview\.template_id\)/)
  assert.match(source, /setTemplateDeleteConfirmId\(template\.id\)/)
  assert.match(source, /setData\(result\.panel\)\n\s+setShowTemplateBeforeInit\(false\)/)
  assert.match(source, /showTemplateBeforeInit/)
  assert.match(source, /templateChooseFirst/)
  assert.match(source, /templateModeReplace/)
  assert.match(source, /templateModeMerge/)
  assert.match(source, /templateConfirmApply/)
  assert.match(source, /templateCopySuffix/)
  assert.match(source, /st-template-row\{/)
  assert.match(source, /st-preinit-templates\{/)
  assert.match(source, /if \(!templates\) \{\n\s+if \(templatesLoading \|\| !templatesError\) \{/)
})

test('client exposes direct role chat from project and global role lists', () => {
  assert.match(source, /async function openEmployeeChatSession\(/)
  assert.match(source, /call\('getEmployeeChat'/)
  assert.match(source, /call\('bindEmployeeChat'/)
  assert.match(source, /agentPreset: 'superteam-worker'/)
  // A direct chat must always bind a brand-new session: connectWorkspace reuses a
  // reusable blank, and a bound direct-chat session stays blank, which trips
  // SESSION_ALREADY_BOUND when another role is opened.
  assert.match(source, /const sessionsUi = ctx\.get\('sessions'\)/)
  assert.match(source, /typeof sessionsUi\.create !== 'function'/)
  assert.match(source, /sessionsUi\.create\(\{\s+workspaceId: targetWorkspace,\s+agentPreset: 'superteam-worker',?\s+\}\)/)
  assert.doesNotMatch(source, /\.connectWorkspace\(/)
  assert.match(source, /async function openRoleChat\(employeeOrUid\)/)
  assert.match(source, /async function openRoleChatFromHome\(targetRoleId\)/)
  assert.match(source, /!employee\.is_primary_pm && employee\.enabled !== false/)
  assert.match(source, /t\('roleChat'\)/)
  assert.match(source, /roleChatOpening/)
  assert.match(source, /roleChatOpenFailed/)
  assert.match(source, /roleChatError/)
  assert.match(source, /roleChatBusy/)
  assert.match(source, /if \(lookup\.chat\?\.session_id\)/)
  assert.match(source, /if \(employeeSeatTask\(lookup\)\)/)
  assert.match(source, /call\('ensureEmployeeChatStarted'/)
  assert.match(source, /function RoleChatGate\(/)
  assert.match(source, /call\('leaveEmployeeMessage'/)
  assert.match(source, /call\('forceEmployeeMeeting'/)
  assert.match(source, /roleChatBusyTitle/)
  assert.match(source, /roleMessageSend/)
  assert.match(source, /roleForceConfirmButton/)
})

function loadOpenRoleChatSessionFactory() {
  const start = source.indexOf('      async function openEmployeeChatSession(')
  const end = source.indexOf('\n      function RoleChatGate(', start)
  assert.ok(start >= 0 && end > start, 'openEmployeeChatSession source should be discoverable')
  const fnSource = source.slice(start, end)
  return new Function('ctx', 'call', 'fallbackText', `${fnSource}\nreturn openEmployeeChatSession`)
}

test('role direct chat creates a brand-new session when the role has no binding', async () => {
  const created = []
  const opened = []
  const ctx = {
    get(name) {
      if (name === 'uiWorkspace') return { openSession: (id) => { opened.push(id) } }
      if (name === 'sessions') {
        return {
          create: async (options) => {
            created.push(options)
            return 'session-fresh'
          },
        }
      }
      return undefined
    },
  }
  async function call(endpoint, payload) {
    if (endpoint === 'getEmployeeChat') {
      assert.deepEqual(payload, { employee_uid: 'E0005', workspace_id: 'ws-1' })
      return { employee_uid: 'E0005', workspace_id: 'ws-1', chat: null, activity: { working: false } }
    }
    if (endpoint === 'bindEmployeeChat') {
      assert.equal(payload.sessionId, 'session-fresh')
      assert.equal(payload.employee_uid, 'E0005')
      return { chat: { session_id: 'session-fresh', employee_uid: 'E0005' }, created: true }
    }
    throw new Error(`unexpected endpoint ${endpoint}`)
  }
  const openRoleChatSession = loadOpenRoleChatSessionFactory()(ctx, call, (key) => key)
  const outcome = await openRoleChatSession({ employeeUid: 'E0005', workspaceId: 'ws-1' })
  assert.equal(outcome.status, 'opened')
  assert.equal(outcome.chat.session_id, 'session-fresh')
  assert.deepEqual(created, [{ workspaceId: 'ws-1', agentPreset: 'superteam-worker' }])
  assert.deepEqual(opened, ['session-fresh'])
})

test('role direct chat opens the existing binding without creating another session', async () => {
  const opened = []
  let ensureCalls = 0
  const ctx = {
    get(name) {
      if (name === 'uiWorkspace') return { openSession: (id) => { opened.push(id) } }
      if (name === 'sessions') return { create: async () => { throw new Error('must not create a session') } }
      return undefined
    },
  }
  async function call(endpoint, payload) {
    if (endpoint === 'ensureEmployeeChatStarted') {
      ensureCalls += 1
      assert.deepEqual(payload, {
        sessionId: 'existing-chat',
        employee_uid: 'E0005',
        workspace_id: 'ws-1',
      })
      return { started: false, already_started: true }
    }
    assert.equal(endpoint, 'getEmployeeChat')
    assert.deepEqual(payload, { employee_uid: 'E0005', sessionId: 'pm-session' })
    return {
      employee_uid: 'E0005',
      workspace_id: 'ws-1',
      chat: { session_id: 'existing-chat', employee_uid: 'E0005' },
      activity: { working: false },
    }
  }
  const openRoleChatSession = loadOpenRoleChatSessionFactory()(ctx, call, (key) => key)
  const outcome = await openRoleChatSession({ employeeUid: 'E0005', sessionId: 'pm-session' })
  assert.equal(outcome.status, 'opened')
  assert.equal(outcome.chat.session_id, 'existing-chat')
  assert.deepEqual(opened, ['existing-chat'])
  assert.equal(ensureCalls, 1)
})

test('role direct chat refreshes the session list before opening a repaired blank chat', async () => {
  const steps = []
  const ctx = {
    get(name) {
      if (name === 'uiWorkspace') return { openSession: (id) => { steps.push(`open:${id}`) } }
      if (name === 'sessions') {
        return {
          create: async () => { throw new Error('must not create a session') },
          refresh: async () => { steps.push('refresh') },
        }
      }
      return undefined
    },
  }
  async function call(endpoint) {
    if (endpoint === 'getEmployeeChat') {
      return {
        employee_uid: 'E0005',
        workspace_id: 'ws-1',
        chat: { session_id: 'legacy-chat', employee_uid: 'E0005' },
        activity: { working: false },
      }
    }
    if (endpoint === 'ensureEmployeeChatStarted') {
      steps.push('ensure')
      return { started: true, already_started: false }
    }
    throw new Error(`unexpected endpoint ${endpoint}`)
  }
  const openRoleChatSession = loadOpenRoleChatSessionFactory()(ctx, call, (key) => key)
  const outcome = await openRoleChatSession({ employeeUid: 'E0005', sessionId: 'pm-session' })
  assert.equal(outcome.status, 'opened')
  assert.deepEqual(steps, ['ensure', 'refresh', 'open:legacy-chat'])
})

test('role direct chat opens the repaired worker session when the old preset is replaced', async () => {
  const steps = []
  const ctx = {
    get(name) {
      if (name === 'uiWorkspace') return { openSession: (id) => { steps.push(`open:${id}`) } }
      if (name === 'sessions') {
        return {
          create: async () => { throw new Error('must not create a session') },
          refresh: async () => { steps.push('refresh') },
        }
      }
      return undefined
    },
  }
  async function call(endpoint) {
    if (endpoint === 'getEmployeeChat') {
      return {
        employee_uid: 'E0002',
        workspace_id: 'ws-1',
        chat: { session_id: 'legacy-standard', employee_uid: 'E0002' },
        activity: { working: false },
      }
    }
    if (endpoint === 'ensureEmployeeChatStarted') {
      steps.push('ensure')
      return {
        started: true,
        already_started: false,
        replaced: true,
        session_id: 'fresh-worker',
        previous_session_id: 'legacy-standard',
      }
    }
    throw new Error(`unexpected endpoint ${endpoint}`)
  }
  const openRoleChatSession = loadOpenRoleChatSessionFactory()(ctx, call, (key) => key)
  const outcome = await openRoleChatSession({ employeeUid: 'E0002', sessionId: 'pm-session' })
  assert.equal(outcome.status, 'opened')
  assert.equal(outcome.chat.session_id, 'fresh-worker')
  assert.equal(outcome.replaced, true)
  assert.deepEqual(steps, ['ensure', 'refresh', 'open:fresh-worker'])
})

test('role direct chat opens an idle seat while a PM worker runs but gates a running role seat', async () => {
  const opened = []
  let ensureCalls = 0
  const ctx = {
    get(name) {
      if (name === 'uiWorkspace') return { openSession: (id) => { opened.push(id) } }
      if (name === 'sessions') return { create: async () => { throw new Error('must not create a session') } }
      return undefined
    },
  }
  let working = {
    id: 'T0001',
    title: 'Background work',
    active_worker: { claimant: 'pm', seat_session_id: null },
  }
  async function call(endpoint) {
    if (endpoint === 'ensureEmployeeChatStarted') {
      ensureCalls += 1
      return { started: true }
    }
    assert.equal(endpoint, 'getEmployeeChat')
    return {
      employee_uid: 'E0005',
      workspace_id: 'ws-1',
      chat: { session_id: 'existing-chat', employee_uid: 'E0005' },
      activity: { working: true, current_tasks: [working] },
    }
  }
  const openRoleChatSession = loadOpenRoleChatSessionFactory()(ctx, call, (key) => key)
  const pmWorker = await openRoleChatSession({ employeeUid: 'E0005', sessionId: 'pm-session' })
  assert.equal(pmWorker.status, 'opened')
  assert.equal(pmWorker.chat.session_id, 'existing-chat')
  assert.deepEqual(opened, ['existing-chat'])
  assert.equal(ensureCalls, 1)

  working = {
    id: 'T0001',
    title: 'Background work',
    active_worker: { claimant: 'employee-seat', seat_session_id: 'existing-chat' },
  }
  const seat = await openRoleChatSession({ employeeUid: 'E0005', sessionId: 'pm-session' })
  assert.equal(seat.status, 'working')
  assert.equal(seat.lookup.activity.current_tasks[0].active_worker.claimant, 'employee-seat')
  assert.deepEqual(opened, ['existing-chat'])
  assert.equal(ensureCalls, 1)
})

test('client exposes employee UID, unique name, cross-role assignment, model and wake in the employee editor', () => {
  assert.match(source, /function renderRoleForm\(\)/)
  assert.match(source, /const hasPmRole = form\.roles\.includes\('pm'\)/)
  assert.match(source, /function toggleFormRole\(roleId\)/)
  assert.match(source, /employeeUidHelp/)
  assert.match(source, /employeeNameHelp/)
  assert.match(source, /employeeRolesHelp/)
  assert.match(source, /roleWakeEnabled/)
  assert.match(source, /roleWakeEvery/)
  assert.match(source, /wake_enabled: hasPmRole \? false : Boolean\(form\.wakeEnabled\)/)
  assert.match(source, /wake_every_minutes: Number\(form\.wakeMinutes\)/)
  assert.match(source, /roleWakeEveryInvalid/)
  assert.match(source, /roles: \[\.\.\.form\.roles\]/)
  assert.match(source, /call\('saveEmployee', payload\)/)
})

test('client keeps compact role capability management with employee blockers surfaced', () => {
  assert.match(source, /function renderRoles\(\)/)
  assert.match(source, /key: 'role-management'/)
  assert.match(source, /t\('roleManageTitle'\)/)
  assert.match(source, /t\('roleManageHint'\)/)
  assert.match(source, /function beginNewRole\(\)/)
  assert.match(source, /function beginEditRole\(role\)/)
  assert.match(source, /function renderRoleManageForm\(\)/)
  assert.match(source, /function renderRoleDeleteConfirm\(\)/)
  assert.match(source, /call\('saveRole', \{/)
  assert.match(source, /call\('deleteRole', \{ sessionId, role: roleId \}\)/)
  assert.match(source, /setDeleteConfirmRole\(role\.role\)/)
  assert.match(source, /role\.role !== 'pm'/)
  assert.match(source, /setRoleFormError\(err instanceof Error \? err\.message : String\(err\)\)/)
  assert.match(source, /if \(tabId === 'roles'\) return renderRoles\(\)/)
})

test('client exposes context reset and memory tidy for employees including the primary PM and confirms before resetting', () => {
  assert.match(source, /data\?\.employee_chat\?\.employee_uid/)
  assert.match(source, /async function resetRoleContext\(targetEmployeeUid = null\)/)
  assert.match(source, /call\('resetEmployeeChat', \{ employee_uid: employeeUid, sessionId, confirm: true \}\)/)
  assert.match(source, /call\('resetEmployeeChat', \{\s+employee_uid: targetRoleId,\s+workspace_id: workspaceId,\s+confirm: true,/)
  assert.match(source, /detailEmployeeUid && detailData\?\.employee_chat/)
  assert.match(source, /roleId && roleDetail\?\.employee_chat/)
  assert.match(source, /data\?\.office\?\.is_primary_pm/)
  assert.match(source, /setRoleResetConfirm\(data\.office\?\.pm_employee_uid \?\? 'pm'\)/)
  assert.match(source, /st-btn--reset/)
  assert.match(source, /roleReset: '重置上下文&整理记忆'/)
  assert.match(source, /setRoleResetConfirm\(data\.employee_chat\.employee_uid\)/)
  assert.doesNotMatch(source, /resetRoleConfirm/)
  assert.match(source, /roleResetConfirm/)
  assert.match(source, /pendingResetNoticeRef/)
  assert.match(source, /roleResetPending/)
  assert.match(source, /roleResetArchiveFailed/)
  assert.match(source, /workspaceUi\.openSession\(result\.chat\.session_id\)/)
})

test('client shows per-role work time and token usage stats in role rows and employee detail', () => {
  assert.match(source, /function roleStatsCard\(/)
  assert.match(source, /function roleStatsLine\(/)
  assert.match(source, /function formatDurationMs\(/)
  assert.match(source, /function formatCompactCount\(/)
  assert.match(source, /roleStatsCard\(detailData\?\.stats \?\? detailRole\?\.stats, t\)/)
  assert.match(source, /roleStatsCard\(roleDetail\?\.stats \?\? role\?\.stats, t\)/)
  assert.match(source, /roleStatsLine\(employee, t\)/)
  assert.match(source, /t\('roleTokenTotal'\)/)
  assert.match(source, /t\('roleTokenCacheRead'\)/)
  assert.match(source, /\.st-role-stats\{/)
})

test('client offers ticket detail with comments and type/label filters', () => {
  assert.match(source, /function TicketDialog\(/)
  assert.match(source, /call\('getTicketDetail', payload\)/)
  assert.match(source, /call\('addTicketComment', \{ sessionId, task_id: taskId, content \}\)/)
  assert.match(source, /taskId: ticketTaskId,\s+sessionId,\s+readOnly: !isPrimary,/)
  assert.match(source, /taskId: ticketTaskId,\s+workspaceId: selectedId,\s+readOnly: true,/)
  assert.match(source, /ticketTypeFilterLabel/)
  assert.match(source, /ticketLabelFilterLabel/)
  assert.match(source, /const typeDefs = ticketTypeDefinitions\.map\(type => type\.key\)/)
  assert.match(source, /const typeDefs = \(team\?\.ticket_types \?\? \[\]\)\.map\(type => type\.key\)/)
  assert.equal((source.match(/setTaskTypeFilter\('all'\)/g) ?? []).length, 7)
  assert.equal((source.match(/setTaskLabelFilter\('all'\)/g) ?? []).length, 7)
  assert.match(source, /ticketDetailTitle: '工单详情'/)
  assert.match(source, /ticketDetailTitle: 'Ticket details'/)
})

test('client renders a task board with list/board switching and saved views', () => {
  assert.match(source, /function applyTaskView\(/)
  assert.match(source, /call\('saveTaskView', \{/)
  assert.match(source, /call\('deleteTaskView', \{ sessionId, view_id: selectedViewId \}\)/)
  assert.match(source, /taskLayout === 'board'/)
  assert.match(source, /t\('taskLayoutBoard'\)/)
  assert.match(source, /t\('savedViewsEmpty'\)/)
  assert.match(source, /Array\.isArray\(data\?\.task_views\) \? data\.task_views : \[\]/)
  assert.match(source, /Array\.isArray\(team\?\.task_views\) \? team\.task_views : \[\]/)
  assert.match(source, /className: 'st-task-board'/)
  assert.match(source, /className: 'st-board-col'/)
  assert.match(source, /t\('boardColumnEmpty'\)/)
  assert.match(source, /\.st-task-board\{/)
  assert.equal((source.match(/viewBar,\s*\n\s*sharedBar,\s*\n\s*viewStatus,/g) ?? []).length, 1)
  assert.match(source, /h\('section', \{ key: 'ticket-controls', className: 'st-ticket-controls' \},\s*\n\s*toolbar,\s*\n\s*fieldFilterPanel,\s*\n\s*viewBar,\s*\n\s*sharedBar,\s*\n\s*viewStatus\)/)
  assert.match(source, /taskLayoutList: '列表'/)
  assert.match(source, /taskLayoutList: 'List'/)
  assert.match(source, /function friendlyHostError\(/)
  assert.match(source, /const viewWritable = canWrite && !hostStale/)
  assert.match(source, /const hostStale = !Array\.isArray\(data\?\.task_views\)/)
  assert.match(source, /const hostStale = !Array\.isArray\(team\?\.task_views\)/)
  assert.match(source, /hostRestartRequired: '/)
})

test('client offers safe board move actions with drag and a keyboard menu', () => {
  assert.match(source, /function TicketMoveDialog\(/)
  assert.match(source, /call\('ticketTransition', payload\)/)
  assert.match(source, /function ticketMovesFor\(/)
  assert.match(source, /action: 'escalate', target: 'needs_human'/)
  assert.match(source, /action: 'close', target: 'cancelled'/)
  assert.match(source, /action: 'reopen'/)
  assert.match(source, /action: 'resume'/)
  assert.match(source, /!task\.version_gate/)
  assert.match(source, /setTicketMove\(\{ task, action: move\.action, target: move\.target \}\)/)
  assert.match(source, /onDragStart:/)
  assert.match(source, /onDrop: canMoveTickets/)
  assert.match(source, /event\.dataTransfer\.getData\('text\/plain'\)/)
  assert.match(source, /boardTaskById\.get\(draggedId \|\| dragTicketId\)/)
  assert.match(source, /className: 'st-board-move'/)
  assert.match(source, /ticketMoveInvalid/)
  assert.match(source, /if \(ticketMove\) return/)
  assert.match(source, /const \[ticketMove, setTicketMove\]/)
  assert.match(source, /ticketMoveCloseTitle: '关闭工单'/)
  assert.match(source, /ticketMoveCloseTitle: 'Close ticket'/)
  assert.match(source, /ticketMoveResumeTitle: '回答并继续'/)
  assert.match(source, /call\('moveTaskView'/)
  assert.match(source, /async function moveSelectedView\(direction\)/)
  assert.match(source, /moveViewUp: '上移'/)
  assert.match(source, /moveViewDown: 'Move down'/)
  assert.match(source, /viewMoved: '视图顺序已更新。'/)
})

test('client exposes the shared tool library with draft review, publishing, grants and run records', () => {
  assert.match(source, /tabTools: '工具'/)
  assert.match(source, /tabTools: 'Tools'/)
  assert.match(source, /const TOP_TAB_IDS = \[[^\]]*'tools'/)
  assert.match(source, /const \[tabCounts, setTabCounts\] = React\.useState\(null\)/)
  assert.match(source, /call\('getTabCounts', \{ sessionId: requestedSessionId \}\)\.catch\(\(\) => null\)/)
  assert.match(source, /if \(counts\) setTabCounts\(counts\)/)
  assert.match(source, /tabCounts\?\.tools \?\? null/)
  assert.match(source, /tabCounts\?\.versions \?\? null/)
  assert.match(source, /tabCounts\?\.documents \?\? null/)
  assert.match(source, /tabCounts\?\.templates \?\? null/)
  assert.match(source, /function renderTools\(\)/)
  assert.match(source, /function renderToolForm\(\)/)
  assert.match(source, /function renderToolGrants\(tool, employees\)/)
  assert.match(source, /function renderToolConfirm\(\)/)
  assert.match(source, /call\('getToolLibrary', \{ sessionId \}\)/)
  assert.match(source, /call\('saveToolDraft', payload\)/)
  assert.match(source, /'publishToolDraft'/)
  assert.match(source, /'setToolEnabled'/)
  assert.match(source, /'deleteToolDraft'/)
  assert.match(source, /'setToolGrants'/)
  assert.match(source, /type: 'file', accept: '\.mjs,\.js,\.txt'/)
  assert.match(source, /tabId === 'tools'\) return renderTools\(\)/)
  assert.match(source, /toolsHasPublished/)
  assert.match(source, /toolsPublishWarn/)
  assert.match(source, /toolsGrantsHelp/)
  assert.match(source, /toolsRunDenied/)
  assert.match(source, /formatDurationMs\(run\.duration_ms, t\)/)
  assert.doesNotMatch(source, /formatDurationMs\(run\.duration_ms\)/)
  assert.match(source, /if \(toolForm\) \{\n\s+setToolForm\(null\)/)
  assert.match(source, /toolsReadOnlyReturn/)
  assert.match(source, /toolsReadOnlySession/)
  assert.doesNotMatch(source.slice(source.indexOf('function renderTools()'), source.indexOf('function renderMainTabContent')), /readOnlyText\(/)
})

test('client unifies scripts and pipelines under one tool library with kind and step editing', () => {
  assert.match(source, /toolsKindScript: '脚本'/)
  assert.match(source, /toolsKindPipeline: '流水线'/)
  assert.match(source, /function renderToolForm\(\)/)
  assert.match(source, /const kind = toolForm\.kind === 'pipeline' \? 'pipeline' : 'script'/)
  assert.match(source, /payload\.steps = steps/)
  assert.match(source, /toolsStepToolPlaceholder/)
  assert.match(source, /function toolKindBadge\(kind\)/)
  assert.match(source, /tool\.kind === 'pipeline'/)
  assert.match(source, /run\.steps \?\? \[\]/)
  assert.match(source, /stepToolChoices\(\)/)
  const TOP_TAB_IDS = source.match(/const TOP_TAB_IDS = (\[[^\]]*\])/)
  assert.ok(TOP_TAB_IDS)
  const tabIds = [...TOP_TAB_IDS[1].matchAll(/'([a-z]+)'/g)].map(match => match[1])
  assert.deepEqual(tabIds, ['overview', 'tasks', 'versions', 'team', 'roles', 'repos', 'tools', 'documents', 'mailbox', 'templates', 'watch'])
  assert.doesNotMatch(source, /tabPipelines|superteam_pipelines|getPipelineLibrary|savePipelineDraft|publishPipelineDraft|setPipelineGrants/)
})

test('client exposes employee documents with folder browsing, sharing and primary-PM editing', () => {
  assert.match(source, /tabDocuments: '文档'/)
  assert.match(source, /tabDocuments: 'Documents'/)
  assert.match(source, /function renderDocuments\(\)/)
  assert.match(source, /function renderDocumentForm\(\)/)
  assert.match(source, /function renderDocumentConfirm\(\)/)
  assert.match(source, /call\('getDocumentLibrary', \{ sessionId \}\)/)
  assert.match(source, /call\('getDocumentDetail', \{ sessionId, document_id: documentId \}\)/)
  assert.match(source, /call\('saveDocument', payload\)/)
  assert.match(source, /call\('setDocumentShares', \{/)
  assert.match(source, /call\('saveDocumentFolder', payload\)/)
  assert.match(source, /'deleteDocumentFolder'/)
  assert.match(source, /tabId === 'documents'\) return renderDocuments\(\)/)
  assert.match(source, /documentsOwnerHint/)
  assert.match(source, /documentsDeleteFolderConfirmText/)
  assert.match(source, /if \(documentForm\) \{\n\s+setDocumentForm\(null\)/)
  assert.match(source, /checked: \(form\.employee_uids \?\? \[\]\)\.includes\(employee\.uid\)/)
  assert.match(source, /documentsAllOwners: '全部员工'/)
  assert.match(source, /documentsAllOwners: 'All employees'/)
  assert.match(source, /function updateDocumentFormOwner\(ownerUid\)/)
  assert.match(source, /const ownerUid = employees\.some\(employee => employee\.uid === documentOwnerUid\) \? documentOwnerUid : ''/)
  assert.match(source, /if \(!ownerUid\) return true/)
  assert.match(source, /if \(document\.owner_uid !== ownerUid\) return false/)
  assert.match(source, /return folderSubtreeIds\.has\(document\.folder_id\)/)
  assert.match(source, /function expandDocumentTreePath\(ownerUid, folderId = '', library = documentLibrary\)/)
  assert.match(source, /function renderDocumentTree\(ownerUid, effectiveFolderId\)/)
  assert.match(source, /function toggleDocumentTreeNode\(key\)/)
  assert.match(source, /const expanded = documentTreeExpanded\[employeeKey\] !== false/)
  assert.match(source, /renderDocumentTree\(ownerUid, effectiveFolderId\)/)
  assert.match(source, /className: 'st-doc-tree-select'/)
  assert.match(source, /st-doc-layout/)
  assert.match(source, /disabled: form\.mode === 'edit' \|\| Boolean\(documentBusy\)/)
  assert.match(source, /function renderMarkdownDocument\(source, labels = \{\}\)/)
  assert.match(source, /renderMarkdownDocument\(detail\.content, \{ taskDone: t\('markdownTaskDone'\), taskOpen: t\('markdownTaskOpen'\) \}\)/)
  assert.match(source, /markdownTaskDone: '已完成'/)
  assert.match(source, /markdownTaskOpen: '未完成'/)
  assert.match(source, /documentsContentHelp: '支持 Markdown/)
  assert.match(source, /const breadcrumbNode = h\('div', \{ className: 'st-doc-breadcrumb' \}/)
  assert.match(source, /const documentMainHead = h\('section'/)
  assert.match(source, /if \(!documentDetail && !documentDetailLoading\) \{\n\s+mainChildren\.push\(documentMainHead\)/)
  assert.match(source, /className: 'st-card st-tool-card st-doc-info'/)
  assert.match(source, /mainChildren\.push\(detail\.content/)
  assert.match(source, /\.st-md\{[^}]*padding:22px 24px/)
  assert.doesNotMatch(source, /\.st-md\{[^}]*max-height:560px/)
  assert.doesNotMatch(source, /dangerouslySetInnerHTML/)
})

test('client exposes a read-only team mailbox viewer with employee and status filters', () => {
  assert.match(source, /tabMailbox: '信箱'/)
  assert.match(source, /tabMailbox: 'Mailbox'/)
  assert.match(source, /const TOP_TAB_IDS = \[[^\]]*'mailbox'/)
  assert.match(source, /function renderMailbox\(\)/)
  assert.match(source, /if \(tabId === 'mailbox'\) return renderMailbox\(\)/)
  assert.match(source, /call\('getMailboxView', \{ sessionId \}\)/)
  assert.match(source, /mailboxEmployeeUid/)
  assert.match(source, /mailboxStatusFilter/)
  assert.match(source, /\{ id: 'unread', label: t\('unread'\)/)
  assert.match(source, /\{ id: 'read', label: t\('read'\)/)
  assert.match(source, /\{ id: 'pending_ack', label: t\('employeeMailNeedsAck'\)/)
  assert.match(source, /\{ id: 'acked', label: t\('employeeMailAcked'\)/)
  assert.match(source, /message\.read_at \? t\('read'\) : t\('unread'\)/)
  assert.match(source, /message\.acked_at \? t\('employeeMailAcked'\) : t\('employeeMailNeedsAck'\)/)
  assert.match(source, /mailboxEmpty/)
  assert.match(source, /mailboxView\?\.totals\?\.total \?\? tabCounts\?\.mail \?\? null/)
})

test('client shows document titles in the directory tree and opens a document directly on the right', () => {
  assert.match(source, /const documentsByFolder = new Map\(\)/)
  assert.match(source, /const renderDocumentNode = \(document, level\) => \{/)
  assert.match(source, /st-doc-tree-row--document/)
  assert.match(source, /h\('span', \{ className: 'st-doc-tree-label' \}, document\.title \|\| document\.id\)/)
  assert.match(source, /\.\.\.folderDocuments\.map\(document => renderDocumentNode\(document, level \+ 1\)\)/)
  assert.match(source, /\.\.\.rootDocuments\.map\(document => renderDocumentNode\(document, 1\)\)/)
  assert.match(source, /documentTreeExpanded\[`folder:\$\{folder\.id\}`\] !== false/)
  assert.match(source, /expandDocumentTreePath\(document\.owner_uid, document\.folder_id \|\| ''\)/)
  assert.match(source, /if \(documentDetail\) breadcrumb\.push\(documentDetail\.title\)/)
  assert.match(source, /mainChildren\.push\(documentMainHead\)\n\s+mainChildren\.push\(documentListSection\)/)
  assert.match(source, /onClick: closeDocumentDetail/)
  assert.match(source, /documentsClose: '返回列表'/)
  assert.match(source, /documentsTreeHelp: '[^']*点击标题在右侧直接阅读正文/)
})

test('client expands mailbox messages to show the full body and stored details', () => {
  assert.match(source, /const \[mailboxExpanded, setMailboxExpanded\] = React\.useState\(\{\}\)/)
  assert.match(source, /function toggleMailboxMessage\(mailId\)/)
  assert.match(source, /const renderMailboxMessage = \(message\) => \{/)
  assert.match(source, /const expanded = mailboxExpanded\[message\.id\] === true/)
  assert.match(source, /mailboxExpand: '展开邮件'/)
  assert.match(source, /mailboxCollapse: '收起邮件'/)
  assert.match(source, /'aria-expanded': expanded/)
  assert.match(source, /onClick: \(\) => toggleMailboxMessage\(message\.id\)/)
  assert.match(source, /const compactSummary = normalizedSummary\.length > 140/)
  assert.match(source, /h\('div', \{ className: 'st-mail-body' \}, message\.summary \|\| '—'\)/)
  assert.match(source, /mailboxDetails/)
  assert.match(source, /JSON\.stringify\(message\.payload, null, 2\)/)
  assert.match(source, /mailboxPayload/)
  assert.match(source, /filtered\.map\(renderMailboxMessage\)/)
})
