window.__ModuleLoader__.load({
  id: 'dsh-super-agent-team',
  factory(require) {
    const React = require('react')
    const ReactDOM = require('react-dom')
    const h = React.createElement

    const NS = 'superteam.panel'
    const zh = {
      title: '超级团队配置面板',
      open: '超级团队配置',
      close: '关闭',
      refresh: '刷新',
      loading: '正在读取项目配置…',
       loadFailed: '项目配置读取失败，请检查错误并重试。',
       refreshFailedStale: '刷新失败，下面显示上次成功读取的配置。',
      error: '错误',
      notInitialized: '这个工作区还没有团队账本。',
      initHintSuperteam: '可以把当前会话初始化为本项目的长期 PM 指挥台，然后配置岗位与模型。',
      initHintOther: '当前会话不是「超级团队」预设。请新建一次「超级团队」会话并选择项目目录，再使用面板绑定。',
      bind: '将当前会话设为 PM 指挥台',
      adopt: '接管为项目指挥台',
      adoptConfirm: '确认接管指挥台',
      adoptCancel: '取消接管',
      adoptHint: '当前项目已有主 PM 会话。确认后会把项目指挥台迁移到当前会话；有活跃任务时会被拒绝。',
      primary: '当前会话是项目主 PM 指挥台。',
      notPrimary: '当前会话不是这个项目的主 PM 指挥台。',
      readOnly: '只读',
      readOnlyHint: '只有项目主 PM 会话才能在这里修改岗位、模型和值班。请回到 PM 指挥台会话，或在下方确认接管。',
      project: '项目',
      workspace: '工作区',
      goal: '项目目标',
      noGoal: '（未设置）',
      primaryPm: '主 PM 会话',
      currentSession: '当前会话',
      preset: '预设',
      roles: '岗位与模型',
      role: '岗位',
      name: '名称',
      charter: '职责与边界',
      assignable: '可作为步骤执行',
      model: '模型',
      inheritModel: '继承 PM 模型',
      provider: 'Provider 路由',
      modelId: 'Model id',
      effort: '推理强度（可选）',
      edit: '编辑',
      addRole: '新增岗位',
      save: '保存',
      saving: '保存中…',
      cancel: '取消',
      roleId: '岗位 id',
      requiredRole: '请填写岗位 id、名称和职责，role id 只能用小写字母、数字、- 或 _。',
      invalidRoleId: '岗位 id 只能用小写字母开头，包含小写字母、数字、- 或 _。',
      requiredModel: '请填写 provider 和 model，或勾选继承 PM 模型。',
      modelInherited: '继承 PM 模型',
      modelSet: '指定模型',
      saveHint: '模型只影响之后领取/启动的 worker；已经在运行的不变。model 必须是 DSH Models 中已配置可用的路由。',
      noRoles: '暂无岗位',
      tick: '长期值班',
      tickNone: '尚未开启长期值班',
      tickActive: '运行中',
      tickPaused: '已暂停',
      tickUnknown: '状态暂不可用',
      tickNext: '下次触发',
      tickEvery: '间隔（分钟）',
      tickEnable: '启用/更新值班',
      tickPause: '暂停',
      tickDisable: '取消值班',
      tickUnavailable: 'DSH 定时服务当前不可用。',
      tickHint: '值班只会在 DSH 运行时触发；没有待办时 PM 只做极简收尾。',
      minutesInvalid: '值班间隔必须是 1–10080 的整数。',
      tasks: '任务队列',
      pending: '待开始',
      active: '进行中',
      delivering: '正在交付',
      readyDelivery: '待交付',
      needsHuman: '待你决定',
      delivered: '已交付',
      noTasks: '暂无任务',
      taskCurrentRole: '当前岗位',
      yes: '是',
      no: '否',
      sessionMissing: '无法确定当前会话。',
      operationError: '操作失败',
      titleNotApplied: '已保存，但会话标题未能更新；这不影响配置。',
    }
    const en = {
      title: 'Superteam configuration',
      open: 'Superteam config',
      close: 'Close',
      refresh: 'Refresh',
      loading: 'Reading project configuration…',
       loadFailed: 'Could not read project configuration. Review the error and try again.',
       refreshFailedStale: 'Refresh failed. The panel below shows the last successfully read configuration.',
      error: 'Error',
      notInitialized: 'This workspace has no team ledger yet.',
      initHintSuperteam: 'Bind this session as the project long-term PM headquarters, then configure roles and models.',
      initHintOther: 'This session is not using the superteam preset. Create a new session with the superteam preset in the project folder, then bind it from this panel.',
      bind: 'Use this session as PM headquarters',
      adopt: 'Take over as PM headquarters',
      adoptConfirm: 'Confirm takeover',
      adoptCancel: 'Cancel',
      adoptHint: 'This project already has a primary PM session. Confirm to move the headquarters to this session; active tasks reject the move.',
      primary: 'This session is the project primary PM headquarters.',
      notPrimary: 'This session is not the project primary PM headquarters.',
      readOnly: 'Read only',
      readOnlyHint: 'Only the primary PM session can change roles, models, and the watch here. Return to the PM session, or confirm takeover below.',
      project: 'Project',
      workspace: 'Workspace',
      goal: 'Project goal',
      noGoal: '(not set)',
      primaryPm: 'Primary PM session',
      currentSession: 'Current session',
      preset: 'Preset',
      roles: 'Roles and models',
      role: 'Role',
      name: 'Name',
      charter: 'Responsibilities and boundaries',
      assignable: 'Assignable as a task step',
      model: 'Model',
      inheritModel: 'Inherit PM model',
      provider: 'Provider route',
      modelId: 'Model id',
      effort: 'Reasoning effort (optional)',
      edit: 'Edit',
      addRole: 'Add role',
      save: 'Save',
      saving: 'Saving…',
      cancel: 'Cancel',
      roleId: 'Role id',
      requiredRole: 'Enter a role id, name and charter. Role id uses lowercase letters, digits, - or _.',
      invalidRoleId: 'Role id must start with a lowercase letter and use only lowercase letters, digits, - or _.',
      requiredModel: 'Enter provider and model, or choose to inherit the PM model.',
      modelInherited: 'Inherits PM model',
      modelSet: 'Explicit model',
      saveHint: 'Model changes apply to later claims and workers; a running worker keeps its model. provider/model must be configured and usable in DSH Models.',
      noRoles: 'No roles yet',
      tick: 'Long-term watch',
      tickNone: 'No long-term watch enabled',
      tickActive: 'Active',
      tickPaused: 'Paused',
      tickUnknown: 'Status unavailable',
      tickNext: 'Next run',
      tickEvery: 'Interval (minutes)',
      tickEnable: 'Enable / update watch',
      tickPause: 'Pause',
      tickDisable: 'Remove watch',
      tickUnavailable: 'The DSH schedule service is currently unavailable.',
      tickHint: 'The watch only fires while DSH is running; with no queued work the PM closes briefly.',
      minutesInvalid: 'The watch interval must be an integer from 1 through 10080.',
      tasks: 'Task queue',
      pending: 'Pending',
      active: 'Active',
      delivering: 'Delivering',
      readyDelivery: 'Ready for delivery',
      needsHuman: 'Needs your decision',
      delivered: 'Delivered',
      noTasks: 'No tasks yet',
      taskCurrentRole: 'Current role',
      yes: 'Yes',
      no: 'No',
      sessionMissing: 'The current session could not be determined.',
      operationError: 'Operation failed',
      titleNotApplied: 'Saved, but the session title could not be updated; configuration is unaffected.',
    }

    const C = {
      text: 'var(--dsw-alias-label-primary)',
      sub: 'var(--dsw-alias-label-secondary)',
      border: 'var(--dsw-alias-border-l1)',
      borderStrong: 'var(--dsw-alias-border-l2)',
      surface: 'var(--dsw-alias-bg-layer-1)',
      surface2: 'var(--dsw-alias-bg-layer-2)',
      overlay: 'var(--dsw-alias-bg-overlay)',
      base: 'var(--dsw-alias-bg-base)',
      accent: 'var(--dsw-alias-brand-primary)',
      error: 'var(--dsw-alias-state-error-primary)',
      success: 'var(--dsw-alias-state-success-primary)',
      warn: 'var(--dsw-alias-state-warn-primary)',
    }

    const styles = {
      dock: {
        display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap',
        padding: '4px 2px 0', fontSize: '12px', color: C.sub,
      },
      pill: {
        border: `1px solid ${C.border}`, borderRadius: '999px', background: C.surface,
        color: C.text, padding: '3px 10px', fontSize: '12px', cursor: 'pointer', fontFamily: 'inherit',
      },
      backdrop: {
        position: 'fixed', inset: 0, zIndex: 10000, display: 'flex', alignItems: 'center', justifyContent: 'center',
        padding: '20px', background: `color-mix(in srgb, ${C.base} 60%, transparent)`,
      },
      dialog: {
        width: 'min(820px, 95vw)', maxHeight: '88vh', overflowY: 'auto',
        background: C.overlay, color: C.text, border: `1px solid ${C.border}`, borderRadius: '12px',
        padding: '18px', boxSizing: 'border-box', fontFamily: 'inherit',
      },
      header: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '12px', marginBottom: '12px' },
      title: { fontSize: '16px', fontWeight: 600, margin: 0 },
      h3: { fontSize: '13px', fontWeight: 600, margin: '16px 0 8px' },
      muted: { fontSize: '12px', color: C.sub, lineHeight: 1.6 },
      section: { borderTop: `1px solid ${C.border}`, paddingTop: '10px', marginTop: '12px' },
      row: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', padding: '7px 0', borderBottom: `1px solid ${C.border}` },
      badge: { display: 'inline-block', padding: '1px 6px', borderRadius: '999px', border: `1px solid ${C.border}`, fontSize: '11px', color: C.sub },
      btn: {
        border: `1px solid ${C.border}`, borderRadius: '6px', background: C.surface,
        color: C.text, padding: '5px 10px', fontSize: '12px', cursor: 'pointer', fontFamily: 'inherit',
      },
      btnAccent: {
        border: `1px solid ${C.accent}`, borderRadius: '6px', background: C.surface,
        color: C.accent, padding: '5px 10px', fontSize: '12px', cursor: 'pointer', fontFamily: 'inherit',
      },
      input: {
        width: '100%', boxSizing: 'border-box', border: `1px solid ${C.borderStrong}`, borderRadius: '6px',
        background: C.surface2, color: C.text, padding: '5px 8px', fontSize: '12px', fontFamily: 'inherit',
      },
      label: { display: 'block', fontSize: '11px', color: C.sub, marginBottom: '3px' },
      field: { marginBottom: '8px' },
      formGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '8px' },
      notice: { border: `1px solid ${C.error}`, color: C.error, borderRadius: '6px', padding: '7px 9px', fontSize: '12px', margin: '8px 0', whiteSpace: 'pre-wrap' },
      info: { border: `1px solid ${C.border}`, background: C.surface2, borderRadius: '6px', padding: '8px 10px', fontSize: '12px', margin: '8px 0', color: C.sub, lineHeight: 1.6 },
      summaryGrid: { display: 'flex', flexWrap: 'wrap', gap: '6px', margin: '6px 0 10px' },
      kv: { display: 'grid', gridTemplateColumns: '110px 1fr', gap: '4px 10px', fontSize: '12px', lineHeight: 1.6 },
    }

    function apply(ctx) {
      const fallbackText = (key) => zh[key] ?? en[key] ?? key

      async function call(endpoint, payload) {
        const result = await ctx.connection.rpc.call('/superteam', endpoint, payload)
        if (!result || result.ok !== true) {
          throw new Error(result?.error?.message ?? 'superteam RPC failed')
        }
        return result.value
      }

      function PanelDock(props) {
        const sessionId = props.sessionId
        const t = typeof props.t === 'function' ? props.t : fallbackText
        const [open, setOpen] = React.useState(false)
        const [panelDataState, setData] = React.useState(null)
        const [loading, setLoading] = React.useState(false)
        const [error, setError] = React.useState('')
        const [refreshFailed, setRefreshFailed] = React.useState(false)
        const [busy, setBusy] = React.useState('')
        const [notice, setNotice] = React.useState('')
        const [editing, setEditing] = React.useState(false)
        const [editingRole, setEditingRole] = React.useState(null)
        const [form, setForm] = React.useState({ role: '', name: '', charter: '', assignable: true, inherit: true, provider: '', modelId: '', effort: '' })
        const [minutes, setMinutes] = React.useState(60)
        const [adoptConfirm, setAdoptConfirm] = React.useState(false)
        const panelRef = React.useRef(null)
        const openButtonRef = React.useRef(null)
        const wasOpenRef = React.useRef(false)
        const loadRequestRef = React.useRef(0)
        const currentSessionRef = React.useRef(sessionId)
        const panelDataRef = React.useRef(null)
        currentSessionRef.current = sessionId
        panelDataRef.current = panelDataState

        const load = React.useCallback(async () => {
          if (!sessionId) {
            setError(t('sessionMissing'))
            return
          }
          const requestId = ++loadRequestRef.current
          const requestedSessionId = sessionId
          setLoading(true)
          setError('')
          setRefreshFailed(false)
          try {
            const result = await call('getPanel', { sessionId: requestedSessionId })
            if (requestId !== loadRequestRef.current || currentSessionRef.current !== requestedSessionId) return
            setData(result)
            const seconds = result.office?.tick?.everySeconds ?? result.tick_live?.every_seconds
            if (seconds) setMinutes(Math.round(seconds / 60))
            else if (!result.office?.tick) setMinutes(60)
          } catch (err) {
            if (requestId === loadRequestRef.current && currentSessionRef.current === requestedSessionId) {
              setError(err instanceof Error ? err.message : String(err))
              setRefreshFailed(Boolean(panelDataRef.current))
            }
          } finally {
            if (requestId === loadRequestRef.current) setLoading(false)
          }
        }, [sessionId])

        React.useEffect(() => {
          if (!open) return undefined
          const onKeyDown = (event) => {
            if (event.key === 'Escape') {
              setOpen(false)
              return
            }
            if (event.key !== 'Tab') return
            const focusable = panelRef.current?.querySelectorAll(
              'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
            )
            if (!focusable?.length) {
              event.preventDefault()
              panelRef.current?.focus()
              return
            }
            const first = focusable[0]
            const last = focusable[focusable.length - 1]
            const active = document.activeElement
            const outside = !panelRef.current?.contains(active)
            if (event.shiftKey && (active === first || active === panelRef.current || outside)) {
              event.preventDefault()
              last.focus()
            } else if (!event.shiftKey && (active === last || active === panelRef.current || outside)) {
              event.preventDefault()
              first.focus()
            }
          }
          window.addEventListener('keydown', onKeyDown)
          return () => window.removeEventListener('keydown', onKeyDown)
        }, [open])

        React.useEffect(() => {
          loadRequestRef.current += 1
          setData(null)
          setError('')
          setLoading(false)
          setRefreshFailed(false)
          setBusy('')
          setNotice('')
          setEditing(false)
          setEditingRole(null)
          setAdoptConfirm(false)
        }, [sessionId])

        React.useEffect(() => {
          if (open) void load()
        }, [open, load])

        React.useEffect(() => {
          if (!open) {
            if (wasOpenRef.current) {
              wasOpenRef.current = false
              openButtonRef.current?.focus()
            }
            return undefined
          }
          wasOpenRef.current = true
          panelRef.current?.focus()
          return undefined
        }, [open])

        const data = panelDataState?.session_id === sessionId ? panelDataState : null

        function openPanel() {
          setOpen(true)
          setNotice('')
        }

        function changeField(key, value) {
          setForm((previous) => ({ ...previous, [key]: value }))
        }

        function beginEdit(role) {
          setEditing(true)
          setEditingRole(role.role)
          setError('')
          setNotice('')
          setAdoptConfirm(false)
          setForm({
            role: role.role,
            name: role.name,
            charter: role.charter,
            assignable: role.assignable,
            inherit: !role.model,
            provider: role.model?.provider ?? '',
            modelId: role.model?.model ?? '',
            effort: role.model?.reasoning_effort ?? '',
          })
        }

        function beginNew() {
          setEditing(true)
          setEditingRole(null)
          setError('')
          setNotice('')
          setAdoptConfirm(false)
          setForm({ role: '', name: '', charter: '', assignable: true, inherit: true, provider: '', modelId: '', effort: '' })
        }

        async function saveRole() {
          if (!sessionId) { setError(t('sessionMissing')); return }
          const roleId = form.role.trim()
          if (!/^[a-z][a-z0-9_-]{0,31}$/.test(roleId)) { setError(t('invalidRoleId')); return }
          if (!form.name.trim() || !form.charter.trim()) { setError(t('requiredRole')); return }
          const isPmRole = roleId === 'pm'
          const payload = {
            sessionId,
            role: roleId,
            name: form.name.trim(),
            charter: form.charter.trim(),
            assignable: isPmRole ? false : Boolean(form.assignable),
          }
          if (form.inherit) {
            payload.clear_model = true
          } else {
            const provider = form.provider.trim()
            const modelId = form.modelId.trim()
            if (!provider || !modelId) { setError(t('requiredModel')); return }
            payload.model = {
              provider,
              model: modelId,
              ...(form.effort.trim() ? { reasoning_effort: form.effort.trim() } : {}),
            }
            payload.clear_model = false
          }
          setBusy('saveRole')
          setError('')
          setNotice('')
          try {
            const result = await call('saveRole', payload)
            if (currentSessionRef.current !== sessionId) return
            setData(result.panel)
            setEditing(false)
            if (result.title && result.title.applied === false) setNotice(t('titleNotApplied'))
          } catch (err) {
            if (currentSessionRef.current === sessionId) setError(err instanceof Error ? err.message : String(err))
          } finally {
            if (currentSessionRef.current === sessionId) setBusy('')
          }
        }

        async function bindSession() {
          if (!sessionId) { setError(t('sessionMissing')); return }
          setBusy('bind')
          setError('')
          setNotice('')
          try {
            const result = await call('bind', { sessionId })
            if (currentSessionRef.current !== sessionId) return
            setData(result.panel)
          } catch (err) {
            if (currentSessionRef.current === sessionId) setError(err instanceof Error ? err.message : String(err))
          } finally {
            if (currentSessionRef.current === sessionId) setBusy('')
          }
        }

        async function adoptSession() {
          if (!sessionId) { setError(t('sessionMissing')); return }
          setBusy('adopt')
          setError('')
          setNotice('')
          try {
            const result = await call('adopt', { sessionId, confirm: true })
            if (currentSessionRef.current !== sessionId) return
            setData(result.panel)
            setAdoptConfirm(false)
          } catch (err) {
            if (currentSessionRef.current === sessionId) setError(err instanceof Error ? err.message : String(err))
          } finally {
            if (currentSessionRef.current === sessionId) setBusy('')
          }
        }

        async function tickAction(action) {
          if (!sessionId) { setError(t('sessionMissing')); return }
          const payload = { sessionId, action }
          if (action === 'ensure') {
            const n = Number(minutes)
            if (!Number.isInteger(n) || n < 1 || n > 10080) { setError(t('minutesInvalid')); return }
            payload.every_minutes = n
          }
          setBusy('tick')
          setError('')
          setNotice('')
          try {
            const result = await call('setTick', payload)
            if (currentSessionRef.current !== sessionId) return
            setData(result.panel)
          } catch (err) {
            if (currentSessionRef.current === sessionId) setError(err instanceof Error ? err.message : String(err))
          } finally {
            if (currentSessionRef.current === sessionId) setBusy('')
          }
        }

        const trigger = h('div', { style: styles.dock, 'aria-hidden': open ? 'true' : undefined },
          h('button', {
            ref: openButtonRef,
            type: 'button',
            style: styles.pill,
            onClick: openPanel,
            disabled: open,
            'aria-haspopup': 'dialog',
            'aria-expanded': open,
          }, t('open')))
        if (!open) return trigger

        function statusLabel(status) {
          switch (status) {
            case 'pending': return t('pending')
            case 'active': return t('active')
            case 'delivering': return t('delivering')
            case 'ready_delivery': return t('readyDelivery')
            case 'needs_human': return t('needsHuman')
            case 'delivered': return t('delivered')
            default: return status
          }
        }

        function nextRunLabel(value) {
          if (!value) return '-'
          try { return new Date(value).toLocaleString() } catch { return String(value) }
        }

        function displayName(roleId) {
          const role = data?.roles?.find((candidate) => candidate.role === roleId)
          return role ? role.name : (roleId ?? '-')
        }

        const body = []
        body.push(h('div', { style: styles.header },
          h('div', {},
            h('h2', { style: styles.title }, t('title')),
            h('div', { style: styles.muted }, data?.initialized ? `${t('project')}: ${data.project?.name ?? '-'} · ${t('workspace')}: ${data.workspace ?? '-'}` : (data?.workspace ?? ''))),
          h('div', { style: { display: 'flex', gap: '6px' } },
            h('button', { type: 'button', style: styles.btn, onClick: () => { void load() }, disabled: Boolean(busy) || loading }, t('refresh')),
            h('button', { type: 'button', style: styles.btn, onClick: () => setOpen(false) }, t('close')))))

        if (loading) body.push(h('div', { style: styles.muted }, t('loading')))
        if (error) body.push(h('div', { style: styles.notice, role: 'alert' }, error))
        if (!data && !loading && error) body.push(h('div', { style: styles.muted }, t('loadFailed')))
        if (refreshFailed && data) body.push(h('div', { style: styles.info, role: 'status' }, t('refreshFailedStale')))
        if (notice) body.push(h('div', { style: styles.info }, notice))

        const roleModelFields = form.inherit ? null : [
          h('div', { key: 'provider', style: styles.field },
            h('label', { style: styles.label }, t('provider'),
              h('input', { type: 'text', style: styles.input, value: form.provider, onChange: (event) => changeField('provider', event.target.value), placeholder: 'commandcode' }))),
          h('div', { key: 'model', style: styles.field },
            h('label', { style: styles.label }, t('modelId'),
              h('input', { type: 'text', style: styles.input, value: form.modelId, onChange: (event) => changeField('modelId', event.target.value), placeholder: 'deepseek/deepseek-v4.1-flash' }))),
          h('div', { key: 'effort', style: styles.field },
            h('label', { style: styles.label }, t('effort'),
              h('input', { type: 'text', style: styles.input, value: form.effort, onChange: (event) => changeField('effort', event.target.value), placeholder: 'high' }))),
        ]

        if (data && !data.initialized) {
          body.push(h('div', { style: styles.section },
            h('div', { style: styles.muted }, t('notInitialized')),
            h('div', { style: { ...styles.muted, marginTop: '6px' } }, data.session_preset === 'superteam' ? t('initHintSuperteam') : t('initHintOther')),
            data.can_bind ? h('div', { style: { marginTop: '10px' } },
              h('button', { type: 'button', style: styles.btnAccent, onClick: () => { void bindSession() }, disabled: Boolean(busy) }, busy === 'bind' ? t('saving') : t('bind'))) : null))
        }

        if (data && data.initialized) {
          const isPrimary = Boolean(data.office?.is_primary_pm)
          const canWrite = Boolean(data.can_write)
          body.push(h('div', { style: styles.info },
            h('div', {}, isPrimary ? t('primary') : t('notPrimary')),
            h('div', {}, `${t('primaryPm')}: ${data.office?.title ?? '-'} · ${data.office?.pm_session_id ?? '-'}`),
            h('div', {}, `${t('currentSession')}: ${data.session_id ?? '-'} · ${t('preset')}: ${data.session_preset ?? '-'}`),
            canWrite ? null : h('div', { style: { marginTop: '4px' } }, `${t('readOnly')}: ${t('readOnlyHint')}`)))

          if (data.can_bind) {
            body.push(h('div', { style: { margin: '6px 0' } },
              h('button', { type: 'button', style: styles.btnAccent, onClick: () => { void bindSession() }, disabled: Boolean(busy) }, busy === 'bind' ? t('saving') : t('bind'))))
          }
          if (data.can_adopt) {
            body.push(h('div', { style: styles.info },
              h('div', {}, t('adoptHint')),
              !adoptConfirm
                ? h('button', { type: 'button', style: styles.btn, onClick: () => setAdoptConfirm(true), disabled: Boolean(busy) }, t('adopt'))
                : h('div', { style: { display: 'flex', gap: '6px', marginTop: '6px' } },
                  h('button', { type: 'button', style: styles.btnAccent, onClick: () => { void adoptSession() }, disabled: Boolean(busy) }, busy === 'adopt' ? t('saving') : t('adoptConfirm')),
                  h('button', { type: 'button', style: styles.btn, onClick: () => setAdoptConfirm(false), disabled: Boolean(busy) }, t('adoptCancel')))))
          }

          const goals = data.project?.goal ? data.project.goal : t('noGoal')
          body.push(h('div', { style: styles.section },
            h('h3', { style: styles.h3 }, `${t('project')} · ${data.project?.name ?? '-'}`),
            h('div', { style: styles.kv },
              h('span', { style: styles.muted }, t('goal')),
              h('span', {}, goals),
              h('span', { style: styles.muted }, t('workspace')),
              h('span', {}, data.workspace ?? '-'))))

          body.push(h('div', { style: styles.section },
            h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' } },
              h('h3', { style: styles.h3 }, t('roles')),
              canWrite ? h('button', { type: 'button', style: styles.btn, onClick: beginNew, disabled: Boolean(busy) || editing }, t('addRole')) : null),
            h('div', { style: styles.muted, marginBottom: '6px' }, t('saveHint')),
            editing ? h('div', { style: { ...styles.info, background: C.surface } },
              h('div', { style: styles.formGrid },
                h('div', { style: styles.field },
                  h('label', { style: styles.label }, t('roleId'),
                    h('input', { type: 'text', style: styles.input, value: form.role, disabled: editingRole !== null, onChange: (event) => changeField('role', event.target.value), placeholder: 'planner' }))),
                h('div', { style: styles.field },
                  h('label', { style: styles.label }, t('name'),
                    h('input', { type: 'text', style: styles.input, value: form.name, onChange: (event) => changeField('name', event.target.value) }))),
                h('div', { style: { ...styles.field, gridColumn: '1 / -1' } },
                  h('label', { style: styles.label }, t('charter'),
                    h('textarea', { style: { ...styles.input, minHeight: '58px', resize: 'vertical' }, value: form.charter, onChange: (event) => changeField('charter', event.target.value) }))),
                h('div', { style: styles.field },
                  h('label', { style: { ...styles.label, display: 'flex', alignItems: 'center', gap: '6px', color: C.text } },
                    h('input', { type: 'checkbox', checked: Boolean(form.assignable), disabled: form.role.trim() === 'pm', onChange: (event) => changeField('assignable', event.target.checked) }),
                    t('assignable'))),
                h('div', { style: { ...styles.field, gridColumn: '1 / -1' } },
                  h('label', { style: { ...styles.label, display: 'flex', alignItems: 'center', gap: '6px', color: C.text } },
                    h('input', { type: 'checkbox', checked: Boolean(form.inherit), onChange: (event) => changeField('inherit', event.target.checked) }),
                    t('inheritModel'))),
                roleModelFields),
              h('div', { style: { display: 'flex', gap: '6px', marginTop: '6px' } },
                h('button', { type: 'button', style: styles.btnAccent, onClick: () => { void saveRole() }, disabled: Boolean(busy) }, busy === 'saveRole' ? t('saving') : t('save')),
                h('button', { type: 'button', style: styles.btn, onClick: () => setEditing(false), disabled: Boolean(busy) }, t('cancel')))) : null,
            data.roles.length === 0 ? h('div', { style: styles.muted }, t('noRoles')) : null,
            ...data.roles.map((role) => h('div', { key: role.role, style: styles.row },
              h('div', { style: { minWidth: 0 } },
                h('div', { style: { fontSize: '13px' } }, `${role.name} `, h('span', { style: styles.badge }, role.role)),
                h('div', { style: { ...styles.muted, marginTop: '2px' } }, role.model ? `${role.model.provider} / ${role.model.model}${role.model.reasoning_effort ? ` · ${role.model.reasoning_effort}` : ''}` : t('modelInherited')),
                h('div', { style: { ...styles.muted, marginTop: '2px' } }, role.assignable ? t('yes') : t('no'))),
              h('button', { type: 'button', style: styles.btn, disabled: !canWrite || Boolean(busy), onClick: () => beginEdit(role) }, t('edit'))))))

          const tick = data.office?.tick
          const live = data.tick_live
          const tickLabel = live
            ? (live.status === 'paused' ? t('tickPaused') : t('tickActive'))
            : (tick ? t('tickUnknown') : t('tickNone'))
          const tickSeconds = live?.every_seconds ?? tick?.everySeconds
          body.push(h('div', { style: styles.section },
            h('h3', { style: styles.h3 }, t('tick')),
            h('div', { style: styles.kv },
              h('span', { style: styles.muted }, t('tick')),
              h('span', {}, tickLabel),
              tickSeconds ? h('span', { style: styles.muted }, t('tickEvery')) : null,
              tickSeconds ? h('span', {}, String(Math.round(tickSeconds / 60))) : null,
              live?.next_occurrence ? h('span', { style: styles.muted }, t('tickNext')) : null,
              live?.next_occurrence ? h('span', {}, nextRunLabel(live.next_occurrence)) : null),
            h('div', { style: styles.muted, marginTop: '4px' }, t('tickHint')),
            data.tick_error ? h('div', { style: styles.notice }, data.tick_error) : null,
            data.schedule_available === false ? h('div', { style: styles.notice }, t('tickUnavailable')) : null,
            canWrite && data.schedule_available !== false ? h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', marginTop: '8px' } },
              h('label', { style: styles.label }, t('tickEvery'),
                h('input', { type: 'number', min: 1, max: 10080, style: { ...styles.input, width: '90px' }, value: minutes, onChange: (event) => setMinutes(event.target.value) })),
              h('button', { type: 'button', style: styles.btnAccent, onClick: () => { void tickAction('ensure') }, disabled: Boolean(busy) }, t('tickEnable')),
              h('button', { type: 'button', style: styles.btn, onClick: () => { void tickAction('pause') }, disabled: Boolean(busy) }, t('tickPause')),
              h('button', { type: 'button', style: styles.btn, onClick: () => { void tickAction('disable') }, disabled: Boolean(busy) }, t('tickDisable'))) : null))

          const summary = data.summary ?? {}
          body.push(h('div', { style: styles.section },
            h('h3', { style: styles.h3 }, t('tasks')),
            h('div', { style: styles.summaryGrid },
            ...['pending', 'active', 'delivering', 'ready_delivery', 'needs_human', 'delivered'].map((key) => h('span', { key, style: styles.badge }, `${statusLabel(key)} ${summary[key] ?? 0}`))),
            data.tasks.length === 0 ? h('div', { style: styles.muted }, t('noTasks')) : null,
            ...data.tasks.slice().reverse().slice(0, 12).map((task) => h('div', { key: task.id, style: styles.row },
              h('div', {},
                h('div', { style: { fontSize: '12px' } }, `${task.id} · ${task.title}`),
                h('div', { style: styles.muted }, `${statusLabel(task.status)} · ${t('taskCurrentRole')}: ${task.current_role ? displayName(task.current_role) : '-'}`)),
              task.question ? h('div', { style: { ...styles.muted, maxWidth: '45%' } }, task.question) : null))))
        }
        const dialog = h('div', {
          style: styles.backdrop,
          onMouseDown: (event) => { if (event.target === event.currentTarget) setOpen(false) },
        }, h('div', {
          ref: panelRef,
          role: 'dialog',
          'aria-modal': true,
          'aria-label': t('title'),
          tabIndex: -1,
          style: styles.dialog,
          onMouseDown: (event) => event.stopPropagation(),
        }, ...body))

        return h(React.Fragment, null, trigger, ReactDOM.createPortal(dialog, document.body))
      }

      ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'superteam-panel.locale')
      ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
        name: 'conversation.composer.dock', id: 'superteam-panel', order: 30, locale: NS,
      }, PanelDock))
    }

    return {
      inject: ['slots', 'connection', 'locale'],
      apply,
    }
  },
})
