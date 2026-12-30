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
  assert.equal(registrations.length, 3)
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
  assert.match(source, /\.st-task-scroll\{max-height:400px;overflow-y:auto/, 'the task list is bounded and scrolls internally')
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
  assert.match(source, /call\('getTeamRoleDetail', \{/)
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
  assert.match(source, /const TOP_TAB_IDS = \['overview', 'team', 'templates', 'watch', 'tasks'\]/)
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
  assert.match(source, /async function openRoleChatSession\(/)
  assert.match(source, /call\('getRoleChat'/)
  assert.match(source, /call\('bindRoleChat'/)
  assert.match(source, /agentPreset: 'superteam-worker'/)
  assert.match(source, /async function openRoleChat\(roleOrId\)/)
  assert.match(source, /async function openRoleChatFromHome\(targetRoleId\)/)
  assert.match(source, /role\.role !== 'pm'/)
  assert.match(source, /t\('roleChat'\)/)
  assert.match(source, /roleChatOpening/)
  assert.match(source, /roleChatOpenFailed/)
  assert.match(source, /roleChatError/)
  assert.match(source, /roleChatBusy/)
  assert.match(source, /if \(lookup\.chat\?\.session_id\)/)
  assert.match(source, /if \(lookup\.activity\?\.working\)/)
  assert.match(source, /function RoleChatGate\(/)
  assert.match(source, /call\('leaveRoleMessage'/)
  assert.match(source, /call\('forceRoleMeeting'/)
  assert.match(source, /roleChatBusyTitle/)
  assert.match(source, /roleMessageSend/)
  assert.match(source, /roleForceConfirmButton/)
})

test('client exposes codename and per-role autonomous wake in the role editor', () => {
  assert.match(source, /roleCodename/)
  assert.match(source, /roleCodenameHelp/)
  assert.match(source, /roleWakeEnabled/)
  assert.match(source, /roleWakeEvery/)
  assert.match(source, /wake_enabled: isPmRole \? false : Boolean\(form\.wakeEnabled\)/)
  assert.match(source, /wake_every_minutes: Number\(form\.wakeMinutes\)/)
  assert.match(source, /roleWakeEveryInvalid/)
  assert.match(source, /codename: form\.codename\.trim\(\)/)
})
