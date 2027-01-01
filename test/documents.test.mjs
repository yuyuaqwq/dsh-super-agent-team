import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { TeamStore } from '../src/team-store.mjs'
import { apply as applyWorker } from '../worker.js'
import { runEmployeeWakeScan } from '../index.js'

async function makeStore(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-documents-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const store = new TeamStore(root)
  await store.status({ sessionId: 'pm-session' })
  return { root, store }
}

function makeWorkerTools(root) {
  const tools = new Map()
  const ctx = {
    workingDirectory: { ensure: async () => root },
    tools: { register: (tool) => tools.set(tool.name, tool), guard: () => {} },
    on: () => {},
    effect: (effect) => effect(),
  }
  applyWorker(ctx)
  return tools
}

function idleAgent() {
  return {
    status: 'idle',
    followups: [],
    followup(message) {
      this.followups.push(message)
      this.status = 'running'
    },
  }
}

test('documents belong to employees and support nested folders, CRUD and paged reads', async (t) => {
  const { store } = await makeStore(t)
  await store.bindEmployeeChat({ employee_uid: 'E0002', sessionId: 'chat-e2' })
  const content = '0123456789\n保留换行。😊'

  const rootFolder = await store.documents({ sessionId: 'chat-e2', action: 'folder_create', name: '项目资料' })
  const design = await store.documents({
    sessionId: 'chat-e2',
    action: 'folder_create',
    name: '设计',
    parent_folder_id: rootFolder.folder.id,
  })
  assert.equal(rootFolder.folder.owner_uid, 'E0002')
  assert.equal(design.folder.folder_path_text, '项目资料 / 设计')
  assert.equal(design.folder.depth, 2)
  await assert.rejects(
    () => store.documents({ sessionId: 'chat-e2', action: 'folder_create', name: ' 设计 ', parent_folder_id: rootFolder.folder.id }),
    error => error.code === 'DOCUMENT_FOLDER_NAME_IN_USE',
  )

  const created = await store.documents({
    sessionId: 'chat-e2',
    action: 'create',
    title: '接口约定',
    content,
    folder_id: design.folder.id,
  })
  const documentId = created.document.id
  assert.equal(created.document.owner_uid, 'E0002')
  assert.equal(created.document.folder_path_text, '项目资料 / 设计')
  assert.equal(created.document.version, 1)
  assert.equal(created.document.content_chars, Array.from(content).length)
  await assert.rejects(
    () => store.documents({ sessionId: 'chat-e2', action: 'create', title: '接口约定', content: 'x', folder_id: design.folder.id }),
    error => error.code === 'DOCUMENT_TITLE_IN_USE',
  )

  const rootList = await store.documents({ sessionId: 'chat-e2', action: 'list' })
  assert.equal(rootList.folder_id, '')
  assert.deepEqual(rootList.folders.map(folder => folder.name), ['项目资料'])
  assert.equal(rootList.documents.length, 0)
  const folderList = await store.documents({ sessionId: 'chat-e2', action: 'list', folder_id: design.folder.id })
  assert.equal(folderList.folder.folder_path_text, '项目资料 / 设计')
  assert.equal(folderList.documents.length, 1)
  assert.equal(folderList.documents[0].title, '接口约定')
  assert.deepEqual(folderList.documents[0].shared_with, [])

  const firstPage = await store.documents({ sessionId: 'chat-e2', action: 'read', document_id: documentId, max_chars: 5 })
  assert.equal(firstPage.content, '01234')
  assert.equal(firstPage.next_offset, 5)
  const secondPage = await store.documents({ sessionId: 'chat-e2', action: 'read', document_id: documentId, offset: 5, max_chars: 5 })
  assert.equal(secondPage.content, '56789')
  const fullRead = await store.documents({ sessionId: 'chat-e2', action: 'read', document_id: documentId, max_chars: 40000 })
  assert.equal(fullRead.content, content)
  assert.equal(fullRead.next_offset, null)

  const updated = await store.documents({
    sessionId: 'chat-e2',
    action: 'update',
    document_id: documentId,
    title: '接口约定 v2',
    content: '更新后的正文',
    folder_id: rootFolder.folder.id,
  })
  assert.equal(updated.document.version, 2)
  assert.equal(updated.document.folder_path_text, '项目资料')
  assert.equal(updated.document.content_chars, '更新后的正文'.length)
  assert.equal(updated.notified, 0)
  const unchanged = await store.documents({
    sessionId: 'chat-e2',
    action: 'update',
    document_id: documentId,
    title: '接口约定 v2',
    content: '更新后的正文',
    folder_id: rootFolder.folder.id,
  })
  assert.equal(unchanged.changed, false)
  assert.equal(unchanged.document.version, 2)

  let deepest = design.folder.id
  for (const name of ['层级3', '层级4', '层级5']) {
    const child = await store.documents({ sessionId: 'chat-e2', action: 'folder_create', name, parent_folder_id: deepest })
    deepest = child.folder.id
  }
  await assert.rejects(
    () => store.documents({ sessionId: 'chat-e2', action: 'folder_create', name: '层级6', parent_folder_id: deepest }),
    error => error.code === 'DOCUMENT_FOLDER_DEPTH_EXCEEDED',
  )
  await assert.rejects(
    () => store.documents({ sessionId: 'chat-e2', action: 'folder_update', folder_id: rootFolder.folder.id, parent_folder_id: deepest }),
    error => error.code === 'DOCUMENT_FOLDER_CYCLE',
  )
  const movedFolder = await store.documents({
    sessionId: 'chat-e2',
    action: 'folder_update',
    folder_id: design.folder.id,
    name: '设计资料',
    parent_folder_id: '',
  })
  assert.equal(movedFolder.folder.name, '设计资料')
  assert.equal(movedFolder.folder.parent_folder_id, '')

  await assert.rejects(
    () => store.documents({ sessionId: 'chat-e2', action: 'folder_delete', folder_id: rootFolder.folder.id }),
    error => error.code === 'DOCUMENT_FOLDER_NOT_EMPTY',
  )
  const deletedDocument = await store.documents({ sessionId: 'chat-e2', action: 'delete', document_id: documentId })
  assert.equal(deletedDocument.deleted, true)
  const deletedFolder = await store.documents({ sessionId: 'chat-e2', action: 'folder_delete', folder_id: rootFolder.folder.id })
  assert.equal(deletedFolder.deleted, true)
})

test('shared documents stay read-only, notify by mailbox reference, and do not wake on digest alone', async (t) => {
  const { root, store } = await makeStore(t)
  await store.bindEmployeeChat({ employee_uid: 'E0002', sessionId: 'chat-e2' })
  await store.bindEmployeeChat({ employee_uid: 'E0003', sessionId: 'chat-e3' })
  await store.configureEmployee({
    sessionId: 'pm-session',
    action: 'set',
    employee_uid: 'E0003',
    wake_enabled: true,
    wake_every_minutes: 15,
  })
  const folder = await store.documents({ sessionId: 'chat-e2', action: 'folder_create', name: '共享资料' })
  const created = await store.documents({
    sessionId: 'chat-e2',
    action: 'create',
    title: '只读文档',
    content: '秘密正文不可进入邮件',
    folder_id: folder.folder.id,
  })
  const documentId = created.document.id

  await assert.rejects(
    () => store.documents({ sessionId: 'chat-e3', action: 'read', document_id: documentId }),
    error => error.code === 'DOCUMENT_NOT_FOUND',
  )
  await assert.rejects(
    () => store.documents({ sessionId: 'chat-e3', action: 'update', document_id: documentId, title: '偷改' }),
    error => error.code === 'DOCUMENT_NOT_FOUND',
  )

  const shared = await store.documents({ sessionId: 'chat-e2', action: 'share', document_id: documentId, employee_uids: ['E0003'] })
  assert.deepEqual(shared.added, ['E0003'])
  assert.equal(shared.notified, 1)
  assert.equal(shared.shared_with[0].employee_uid, 'E0003')
  let mail = await store.ledger.readEmployeeMail('E0003')
  const sharedMail = mail.find(item => item.type === 'doc_shared')
  assert.ok(sharedMail)
  assert.equal(sharedMail.wakePolicy, 'digest')
  assert.equal(sharedMail.requiresAck, false)
  assert.equal(sharedMail.resourceType, 'document')
  assert.equal(sharedMail.resourceId, documentId)
  assert.match(sharedMail.summary, /只读文档/)
  assert.doesNotMatch(sharedMail.summary, /秘密正文/)
  assert.equal(JSON.stringify(sharedMail.payload).includes('秘密正文'), false)

  const workerTools = makeWorkerTools(root)
  const workerDocuments = workerTools.get('superteam_documents')
  assert.ok(workerDocuments)
  const sharedList = await workerDocuments.execute(
    { action: 'list', scope: 'shared' },
    { agent: { session: { id: 'chat-e3' } } },
  )
  assert.equal(sharedList.documents.length, 1)
  assert.equal(sharedList.documents[0].owner_uid, 'E0002')
  assert.equal(sharedList.documents[0].can_edit, false)
  const sharedRead = await workerDocuments.execute(
    { action: 'read', document_id: documentId },
    { agent: { session: { id: 'chat-e3' } } },
  )
  assert.match(sharedRead.content, /秘密正文/)
  await assert.rejects(
    () => store.documents({ sessionId: 'chat-e3', action: 'update', document_id: documentId, title: '偷改' }),
    error => error.code === 'DOCUMENT_READ_ONLY',
  )
  await assert.rejects(
    () => store.documents({ sessionId: 'chat-e3', action: 'delete', document_id: documentId }),
    error => error.code === 'DOCUMENT_READ_ONLY',
  )
  await assert.rejects(
    () => store.documents({ sessionId: 'chat-e3', action: 'share', document_id: documentId, employee_uids: [] }),
    error => error.code === 'DOCUMENT_READ_ONLY',
  )

  const agent = idleAgent()
  const wakeCtx = {
    agents: { get: (sessionId) => sessionId === 'chat-e3' ? agent : undefined },
    get: (name) => name === 'workspaceRegistry'
      ? {
          list: () => [{ id: 'ws-a', title: 'Team A', defaultEnvironmentId: 'env-a' }],
          environments: { mainDirectory: () => root },
        }
      : undefined,
  }
  const wake = await runEmployeeWakeScan(wakeCtx, new Map(), 1000)
  assert.equal(wake.woke.length, 0, 'digest document notices must not spend a wake')

  const updated = await store.documents({
    sessionId: 'chat-e2',
    action: 'update',
    document_id: documentId,
    title: '只读文档 v2',
    content: '第二版正文仍然不进邮件',
  })
  assert.equal(updated.document.version, 2)
  assert.equal(updated.notified, 1)
  mail = await store.ledger.readEmployeeMail('E0003')
  const updatedMail = mail.find(item => item.type === 'doc_updated')
  assert.ok(updatedMail)
  assert.equal(updatedMail.wakePolicy, 'digest')
  assert.equal(updatedMail.requiresAck, false)
  assert.equal(updatedMail.dedupeKey, `doc_updated:${documentId}:v2:E0003`)
  assert.doesNotMatch(updatedMail.summary, /第二版正文/)
  assert.equal(JSON.stringify(updatedMail.payload).includes('第二版正文'), false)
  const noChange = await store.documents({
    sessionId: 'chat-e2',
    action: 'update',
    document_id: documentId,
    title: '只读文档 v2',
    content: '第二版正文仍然不进邮件',
  })
  assert.equal(noChange.changed, false)
  assert.equal((await store.ledger.readEmployeeMail('E0003')).filter(item => item.type === 'doc_updated').length, 1)

  const sameShare = await store.documents({ sessionId: 'chat-e2', action: 'share', document_id: documentId, employee_uids: ['E0003'] })
  assert.deepEqual(sameShare.added, [])
  assert.equal((await store.ledger.readEmployeeMail('E0003')).filter(item => item.type === 'doc_shared').length, 1)
  const revoked = await store.documents({ sessionId: 'chat-e2', action: 'share', document_id: documentId, employee_uids: [] })
  assert.deepEqual(revoked.removed, ['E0003'])
  await assert.rejects(
    () => store.documents({ sessionId: 'chat-e3', action: 'read', document_id: documentId }),
    error => error.code === 'DOCUMENT_NOT_FOUND',
  )
})

test('primary PM document panel can read and edit documents owned by other employees', async (t) => {
  const { store } = await makeStore(t)
  await store.bindEmployeeChat({ employee_uid: 'E0002', sessionId: 'chat-e2' })
  const folder = await store.documents({ sessionId: 'chat-e2', action: 'folder_create', name: '档案' })
  const created = await store.documents({
    sessionId: 'chat-e2',
    action: 'create',
    title: '员工笔记',
    content: '原始正文',
    folder_id: folder.folder.id,
  })
  const documentId = created.document.id

  const library = await store.getDocumentLibraryView({ sessionId: 'pm-session' })
  assert.equal(library.employees.length, 6)
  assert.equal(library.documents.length, 1)
  assert.equal(library.documents[0].owner_uid, 'E0002')
  assert.equal(library.documents[0].folder_path_text, '档案')
  assert.equal('content' in library.documents[0], false)

  const detail = await store.getDocumentForPanel({ sessionId: 'other-session', document_id: documentId })
  assert.equal(detail.document.content, '原始正文')
  const saved = await store.saveDocumentPanel({
    sessionId: 'pm-session',
    document_id: documentId,
    title: '面板改名',
    content: '面板正文',
  })
  assert.equal(saved.document.owner_uid, 'E0002')
  assert.equal(saved.document.version, 2)
  assert.equal(saved.document_library.documents[0].title, '面板改名')
  assert.equal((await store.documents({ sessionId: 'chat-e2', action: 'read', document_id: documentId })).document.title, '面板改名')
  await assert.rejects(
    () => store.saveDocumentPanel({ sessionId: 'other-session', document_id: documentId, title: '无权修改' }),
    error => error.code === 'NOT_PRIMARY_PM',
  )

  const panelDocument = await store.saveDocumentPanel({
    sessionId: 'pm-session',
    owner_uid: 'E0002',
    folder_id: folder.folder.id,
    title: '面板创建',
    content: 'hello',
  })
  assert.equal(panelDocument.document.owner_uid, 'E0002')
  const panelFolder = await store.saveDocumentFolderPanel({
    sessionId: 'pm-session',
    owner_uid: 'E0002',
    name: '面板文件夹',
    parent_folder_id: '',
  })
  assert.equal(panelFolder.folder.owner_uid, 'E0002')
  const shared = await store.setDocumentSharesPanel({
    sessionId: 'pm-session',
    document_id: documentId,
    employee_uids: ['E0003'],
  })
  assert.equal(shared.notified, 1)
  assert.equal(shared.document_library.documents.find(item => item.id === documentId).shared_with[0].employee_uid, 'E0003')
  const deleted = await store.deleteDocumentPanel({ sessionId: 'pm-session', document_id: panelDocument.document.id })
  assert.equal(deleted.deleted, true)
  const deletedFolder = await store.deleteDocumentFolderPanel({ sessionId: 'pm-session', folder_id: panelFolder.folder.id })
  assert.equal(deletedFolder.deleted, true)
})
