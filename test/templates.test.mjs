import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { TeamStore } from '../src/team-store.mjs'
import { apply as applyPreset } from '../preset.js'
import {
  BUILTIN_TEMPLATES,
  TemplateLibrary,
  buildTeamTemplateApplyPlan,
  cloneBuiltinTemplates,
  normalizeTeamTemplate,
  resolveTemplateModelPreferences,
  templateRolesFromSnapshot,
} from '../src/team-templates.mjs'

const PM = {
  name: '项目经理（PM）',
  assignable: false,
  charter: '负责拆解、派发和交付。',
  model: null,
}

function templateRoles() {
  return {
    pm: { ...PM },
    planner: { name: '规划', assignable: true, charter: '负责规划。', model: null },
    developer: { name: '开发', assignable: true, charter: '负责实现。', model: null },
  }
}

test('built-in templates cover full, quick-fix and research risk tiers with valid workflows', () => {
  assert.deepEqual(BUILTIN_TEMPLATES.map((template) => template.id), ['general', 'software-dev', 'game-dev', 'art-team', 'quick-fix', 'research'])
  for (const template of BUILTIN_TEMPLATES) {
    assert.equal(template.builtin, true)
    assert.ok(Object.hasOwn(template.roles, 'pm'))
    assert.equal(template.roles.pm.assignable, false)
    assert.ok(Object.values(template.roles).some((role) => role.assignable))
    for (const step of template.default_steps) assert.equal(template.roles[step].assignable, true)
    assert.equal(template.id.startsWith('custom-'), false)
  }
  assert.deepEqual(BUILTIN_TEMPLATES.find((template) => template.id === 'art-team').default_steps, ['concept-artist', 'production-artist', 'art-reviewer'])
  assert.deepEqual(BUILTIN_TEMPLATES.find((template) => template.id === 'quick-fix').default_steps, ['developer', 'tester'])
  assert.deepEqual(BUILTIN_TEMPLATES.find((template) => template.id === 'research').default_steps, ['planner'])
})

test('custom template library creates, lists, updates and deletes without touching built-ins', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-template-lib-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  const library = new TemplateLibrary({ file: path.join(directory, 'templates.json') })

  assert.deepEqual(await library.listCustom(), [])
  assert.equal((await library.list()).length, 6)
  const created = await library.create({
    name: '我的团队',
    description: '自定义说明',
    roles: {
      pm: { ...PM },
      qa: {
        name: '验收',
        assignable: true,
        charter: '独立检查产物。',
        model: { provider: 'commandcode', model: 'sample-model', reasoning_effort: 'high' },
      },
    },
    default_steps: ['qa'],
  })
  assert.match(created.id, /^custom-/)
  assert.equal(created.builtin, false)
  assert.equal(created.name, '我的团队')
  assert.deepEqual(created.roles.qa.model, { provider: 'commandcode', model: 'sample-model', reasoning_effort: 'high' })
  assert.equal(created.created_at, created.updated_at)
  assert.equal((await library.listCustom()).length, 1)
  assert.equal((await library.get(created.id)).name, '我的团队')
  assert.equal((await library.list()).length, 7)

  const updated = await library.update(created.id, {
    name: '改名的团队',
    description: '更新说明',
    roles: templateRoles(),
    default_steps: ['planner', 'developer'],
  })
  assert.equal(updated.id, created.id)
  assert.equal(updated.name, '改名的团队')
  assert.equal(updated.created_at, created.created_at)
  assert.equal(updated.builtin, false)
  assert.equal((await library.get(created.id)).name, '改名的团队')

  const copy = await library.create({ ...cloneBuiltinTemplates().find((template) => template.id === 'art-team'), name: '美术副本' })
  assert.notEqual(copy.id, 'art-team')
  assert.equal(copy.builtin, false)
  assert.equal(copy.roles['production-artist'].name, '制作 / 出图')

  await assert.rejects(() => library.update('general', { name: 'x', roles: templateRoles(), default_steps: ['planner'] }), (error) => error.code === 'TEMPLATE_BUILTIN_READONLY')
  await assert.rejects(() => library.remove('general'), (error) => error.code === 'TEMPLATE_BUILTIN_READONLY')
  await library.remove(created.id)
  await assert.rejects(() => library.get(created.id), (error) => error.code === 'TEMPLATE_NOT_FOUND')
  assert.equal((await library.list()).length, 7)
})

test('template validation rejects a missing PM, an invalid workflow and malformed stored data', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-template-invalid-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  const library = new TemplateLibrary({ file: path.join(directory, 'templates.json') })
  await assert.rejects(() => library.create({
    name: '没有 PM',
    roles: { planner: { name: '规划', assignable: true, charter: '规划。' } },
    default_steps: ['planner'],
  }), (error) => error.code === 'TEMPLATE_INVALID')
  await assert.rejects(() => library.create({
    name: '坏流程',
    roles: { pm: { ...PM }, planner: { name: '规划', assignable: false, charter: '规划。' } },
    default_steps: ['planner'],
  }), (error) => error.code === 'TEMPLATE_INVALID')
  assert.throws(() => normalizeTeamTemplate({
    id: 'custom-bad',
    name: 'PM 可执行',
    roles: { pm: { ...PM, assignable: true }, planner: { name: '规划', assignable: true, charter: '规划。' } },
    default_steps: ['planner'],
  }), (error) => error.code === 'TEMPLATE_INVALID')

  await fs.writeFile(library.file, '{broken', 'utf8')
  await assert.rejects(() => library.listCustom(), (error) => error.code === 'TEMPLATE_STORE_INVALID')
  await fs.writeFile(library.file, JSON.stringify({ version: 1, templates: { general: cloneBuiltinTemplates()[0] } }), 'utf8')
  await assert.rejects(() => library.listCustom(), (error) => error.code === 'TEMPLATE_STORE_INVALID')
  await fs.writeFile(library.file, JSON.stringify({ version: 1, templates: {} }), 'utf8')
  await assert.rejects(() => library.get('constructor'), (error) => error.code === 'TEMPLATE_NOT_FOUND')
  await assert.rejects(() => library.update('constructor', { name: 'x', roles: templateRoles(), default_steps: ['planner'] }), (error) => error.code === 'TEMPLATE_NOT_FOUND')
  await assert.rejects(() => library.remove('constructor'), (error) => error.code === 'TEMPLATE_NOT_FOUND')
  await assert.rejects(() => library.get('__proto__'), (error) => error.code === 'TEMPLATE_INVALID')
})

test('template application plan replaces a task-free roster and only merges an existing project', () => {
  const currentRoles = {
    pm: { ...PM },
    planner: { name: '旧规划', assignable: true, charter: '旧职责', model: { provider: 'mine', model: 'planner-route' } },
    developer: { name: '开发', assignable: true, charter: '实现。', model: { provider: 'mine', model: 'dev-route' } },
    tester: { name: '测试', assignable: true, charter: '测试。', model: null },
  }
  const art = cloneBuiltinTemplates().find((template) => template.id === 'art-team')
  const replaced = buildTeamTemplateApplyPlan({
    template: art,
    currentRoles,
    currentDefaultSteps: ['planner', 'developer'],
    tasks: [],
  })
  assert.equal(replaced.mode, 'replace')
  assert.deepEqual(Object.keys(replaced.next_roles), ['pm', 'art-director', 'concept-artist', 'production-artist', 'art-reviewer'])
  assert.deepEqual(replaced.roles_removed.sort(), ['developer', 'planner', 'tester'])
  assert.deepEqual(replaced.next_default_steps, ['concept-artist', 'production-artist', 'art-reviewer'])
  assert.deepEqual(replaced.roles_added, ['art-director', 'concept-artist', 'production-artist', 'art-reviewer'])

  const template = normalizeTeamTemplate({
    id: 'custom-merge',
    name: '合并模板',
    roles: {
      pm: { ...PM },
      planner: { name: '新规划', assignable: true, charter: '新职责', model: { provider: 'template', model: 'planner-template' } },
      developer: { name: '开发', assignable: false, charter: '新实现职责。', model: { provider: 'template', model: 'dev-template' } },
      writer: { name: '文案', assignable: true, charter: '写文案。', model: { provider: 'template', model: 'writer-template' } },
    },
    default_steps: ['planner', 'writer'],
  }, { builtin: false })
  const tasks = [
    { id: 'T0001', status: 'pending', steps: ['developer'] },
    { id: 'T0002', status: 'delivered', steps: ['tester'] },
  ]
  const merged = buildTeamTemplateApplyPlan({ template, currentRoles, currentDefaultSteps: ['planner', 'developer'], tasks })
  assert.equal(merged.mode, 'merge')
  assert.equal(merged.task_count, 2)
  assert.deepEqual(merged.roles_added, ['writer'])
  assert.deepEqual(merged.roles_kept, ['tester'])
  assert.equal(merged.roles_removed.length, 0)
  assert.equal(merged.next_roles.planner.name, '新规划')
  assert.deepEqual(merged.next_roles.planner.model, { provider: 'mine', model: 'planner-route' })
  assert.equal(merged.next_roles.developer.assignable, true, 'a role referenced by an undelivered task must remain assignable')
  assert.deepEqual(merged.next_roles.developer.model, { provider: 'mine', model: 'dev-route' })
  assert.deepEqual(merged.next_roles.writer.model, { provider: 'template', model: 'writer-template' })
  assert.deepEqual(merged.assignment_warnings, [{ role: 'developer', task_ids: ['T0001'] }])
  assert.ok(merged.roles_updated.some((entry) => entry.role === 'planner' && entry.fields.includes('name') && entry.fields.includes('charter') && !entry.fields.includes('model')))
  assert.ok(merged.roles_updated.some((entry) => entry.role === 'developer' && entry.fields.includes('charter')))
  assert.deepEqual(merged.next_default_steps, ['planner', 'writer'])
  assert.deepEqual(tasks[0].steps, ['developer'])
})

test('template model preferences resolve only against the live DSH model catalog', async () => {
  const template = normalizeTeamTemplate({
    id: 'custom-model',
    name: '模型模板',
    roles: {
      pm: { ...PM },
      writer: { name: '文案', assignable: true, charter: '写作。', model: { provider: 'commandcode', model: 'sample-model', reasoning_effort: 'high' } },
    },
    default_steps: ['writer'],
  })
  const availableCtx = { get: (name) => name === 'llm' ? { isModelInCatalog: async () => true } : undefined }
  const available = await resolveTemplateModelPreferences(availableCtx, template)
  assert.deepEqual(available.fallbacks, [])
  assert.deepEqual(available.template.roles.writer.model, { provider: 'commandcode', model: 'sample-model', reasoning_effort: 'high' })

  const unavailableCtx = { get: (name) => name === 'llm' ? { isModelInCatalog: async () => false } : undefined }
  const unavailable = await resolveTemplateModelPreferences(unavailableCtx, template)
  assert.equal(unavailable.template.roles.writer.model, null)
  assert.deepEqual(unavailable.fallbacks, [{ role: 'writer', provider: 'commandcode', model: 'sample-model', reasoning_effort: 'high' }])

  const missing = await resolveTemplateModelPreferences({ get: () => undefined }, template)
  assert.equal(missing.template.roles.writer.model, null)
  assert.equal(missing.fallbacks.length, 1)
  assert.equal(template.roles.writer.model.model, 'sample-model', 'the original template must not be mutated')
})

test('store applies a built-in template to a fresh project, keeps old memory files and replaces the roster', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-template-store-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-a' })
  const art = cloneBuiltinTemplates().find((template) => template.id === 'art-team')
  const result = await store.applyTeamTemplate({ sessionId: 'pm-a', template: art })
  const snapshot = await store.panelSnapshot({ sessionId: 'pm-a' })
  assert.equal(result.mode, 'replace')
  assert.deepEqual(snapshot.roles.map((role) => role.role), ['pm', 'art-director', 'concept-artist', 'production-artist', 'art-reviewer'])
  assert.deepEqual(snapshot.default_steps, ['concept-artist', 'production-artist', 'art-reviewer'])
  assert.deepEqual(snapshot.tasks, [])
  await fs.access(path.join(root, '.super-team', 'roles', 'concept-artist', 'memory.md'))
  await fs.access(path.join(root, '.super-team', 'roles', 'planner', 'memory.md'))
  assert.deepEqual(result.roles_removed.sort(), ['auditor', 'balance', 'developer', 'planner', 'tester'])
  const events = (await fs.readFile(path.join(root, '.super-team', 'events.jsonl'), 'utf8')).trim().split('\n').map((line) => JSON.parse(line))
  assert.ok(events.some((event) => event.event === 'team_template_applied' && event.templateId === 'art-team'))
})

test('store merges into an existing project without changing task steps or existing models', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-template-merge-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-a' })
  await store.configureRole({
    sessionId: 'pm-a',
    action: 'set',
    role: 'planner',
    name: '旧规划',
    charter: '旧职责',
    assignable: true,
    model: { provider: 'commandcode', model: 'mine-route' },
  })
  const created = await store.taskCreate({
    sessionId: 'pm-a',
    title: 'Existing task',
    objective: 'Keep steps.',
    acceptance: 'Steps remain unchanged.',
    steps: ['developer', 'tester'],
  })
  const template = normalizeTeamTemplate({
    id: 'custom-merge-store',
    name: '合并模板',
    roles: {
      pm: { ...PM },
      planner: { name: '新规划', assignable: true, charter: '新职责', model: { provider: 'template', model: 'template-route' } },
      developer: { name: '开发', assignable: true, charter: '开发。', model: null },
      writer: { name: '文案', assignable: true, charter: '写文案。', model: null },
    },
    default_steps: ['planner', 'developer'],
  })
  const result = await store.applyTeamTemplate({ sessionId: 'pm-a', template })
  const snapshot = await store.panelSnapshot({ sessionId: 'pm-a' })
  assert.equal(result.mode, 'merge')
  assert.equal(snapshot.roles.find((role) => role.role === 'planner').name, '新规划')
  assert.deepEqual(snapshot.roles.find((role) => role.role === 'planner').model, { provider: 'commandcode', model: 'mine-route' })
  assert.ok(snapshot.roles.some((role) => role.role === 'writer'))
  assert.ok(snapshot.roles.some((role) => role.role === 'artist') === false)
  assert.deepEqual(snapshot.default_steps, ['planner', 'developer'])
  assert.deepEqual(snapshot.tasks.find((task) => task.id === created.task_id).steps, ['developer', 'tester'])
  await fs.access(path.join(root, '.super-team', 'roles', 'writer', 'memory.md'))
})

test('store keeps an assignable role when an undelivered task still references it', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-template-guard-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-a' })
  const task = await store.taskCreate({
    sessionId: 'pm-a',
    title: 'References developer',
    objective: 'Do not break the flow.',
    acceptance: 'Developer stays assignable.',
    steps: ['developer'],
  })
  const template = normalizeTeamTemplate({
    id: 'custom-guard',
    name: '冲突模板',
    roles: {
      pm: { ...PM },
      planner: { name: '规划', assignable: true, charter: '规划。', model: null },
      developer: { name: '开发', assignable: false, charter: '不再执行。', model: null },
    },
    default_steps: ['planner'],
  })
  const result = await store.applyTeamTemplate({ sessionId: 'pm-a', template })
  const snapshot = await store.panelSnapshot({ sessionId: 'pm-a' })
  assert.deepEqual(result.assignment_warnings, [{ role: 'developer', task_ids: [task.task_id] }])
  assert.equal(snapshot.roles.find((role) => role.role === 'developer').assignable, true)
  assert.equal(snapshot.roles.find((role) => role.role === 'developer').charter, '不再执行。')
  assert.deepEqual(snapshot.default_steps, ['planner'])
})

test('templateRolesFromSnapshot preserves role order, models and default flow', () => {
  const source = templateRolesFromSnapshot({
    roles: [
      { role: 'pm', name: 'PM', assignable: false, charter: '管理。', model: null },
      { role: 'writer', name: '文案', assignable: true, charter: '写作。', model: { provider: 'commandcode', model: 'write-model' } },
    ],
    default_steps: ['writer'],
  })
  assert.deepEqual(Object.keys(source.roles), ['pm', 'writer'])
  assert.deepEqual(source.default_steps, ['writer'])
  assert.deepEqual(source.roles.writer.model, { provider: 'commandcode', model: 'write-model' })
})

test('PM team template tool lists, previews, applies and saves the current team', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-template-tool-'))
  const profileDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-template-tool-profile-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  t.after(() => fs.rm(profileDirectory, { recursive: true, force: true }))
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  const tools = new Map()
  const ctx = {
    workingDirectory: { ensure: async () => root },
    tools: { register: (tool) => tools.set(tool.name, tool) },
    effect: (effect) => effect(),
    inject: (services, callback) => {
      if (services.includes('subagents')) callback({ tools: ctx.tools, effect: ctx.effect, subagents: { startActivation: async () => ({ name: 'unused' }) } })
    },
    get: () => undefined,
  }
  applyPreset(ctx, { templateFile: path.join(profileDirectory, 'templates.json') })
  const tool = tools.get('superteam_team_template')
  assert.ok(tool, 'the PM preset should register the team template tool')
  const exec = { agent: { session: { id: 'pm-session' } } }
  const list = await tool.execute({ action: 'list' }, exec)
  assert.deepEqual(list.templates.map((template) => template.id), ['general', 'software-dev', 'game-dev', 'art-team', 'quick-fix', 'research'])
  const preview = await tool.execute({ action: 'preview', template_id: 'art-team' }, exec)
  assert.equal(preview.mode, 'replace')
  assert.deepEqual(preview.roles_added, ['art-director', 'concept-artist', 'production-artist', 'art-reviewer'])
  assert.deepEqual(preview.roles_removed.sort(), ['auditor', 'balance', 'developer', 'planner', 'tester'])
  const applied = await tool.execute({ action: 'apply', template_id: 'art-team' }, exec)
  assert.equal(applied.mode, 'replace')
  assert.equal(applied.title_applied, false)
  const snapshot = await store.panelSnapshot({ sessionId: 'pm-session' })
  assert.ok(snapshot.roles.some((role) => role.role === 'concept-artist'))
  assert.equal(snapshot.roles.some((role) => role.role === 'developer'), false)
  const saved = await tool.execute({ action: 'save_current', name: '我的美术团队' }, exec)
  assert.equal(saved.saved, true)
  assert.match(saved.template.id, /^custom-/)
  assert.equal(saved.template.builtin, false)
  assert.ok(saved.template.roles.some((role) => role.role === 'production-artist'))
})
