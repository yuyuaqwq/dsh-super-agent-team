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
       viewDetails: '查看详情',
       back: '返回岗位列表',
       overview: '概况',
       records: '工作记录',
       memory: '长期记忆',
       activity: '活动摘要',
       activityWorking: '工作中',
       activityWaiting: '等待中',
       activityIdle: '暂无活动',
       taskCount: '任务总数',
       openTaskCount: '未完成任务',
       currentWork: '当前工作',
       recentWork: '最近任务',
       noActivity: '暂无活动记录',
       lastActivity: '最近活动',
       detailLoading: '正在读取岗位详情…',
       detailLoadFailed: '岗位详情读取失败，请检查错误并重试。',
       noRecords: '暂无工作记录',
       noMemory: '暂无长期记忆',
       loadMore: '读取更多',
       noMore: '已加载全部',
       memoryChars: '记忆长度',
       evidence: '证据',
       risks: '风险/后续',
       deleteRole: '删除岗位',
       deleteRoleConfirm: '确认删除岗位',
       deleteRoleWarning: '删除后岗位配置会移除，已保存的记忆、工作记录和历史文件会保留。',
       deleteRoleKeepHistory: '记忆与历史将保留',
       deleteRoleCancel: '取消删除',
       deleteRoleConfirmButton: '确认删除',
       deleteRolePmProtected: '项目经理岗位受保护，不能删除。',
       deleteRoleReadOnly: '只有主 PM 会话可以删除岗位。',
       roleDeleted: '岗位已删除。记忆与工作历史已保留。',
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
       viewDetails: 'View details',
       back: 'Back to roles',
       overview: 'Overview',
       records: 'Work records',
       memory: 'Long-term memory',
       activity: 'Activity summary',
       activityWorking: 'Working',
       activityWaiting: 'Waiting',
       activityIdle: 'No recent activity',
       taskCount: 'Total tasks',
       openTaskCount: 'Open tasks',
       currentWork: 'Current work',
       recentWork: 'Recent tasks',
       noActivity: 'No activity yet',
       lastActivity: 'Last activity',
       detailLoading: 'Reading role details…',
       detailLoadFailed: 'Could not read role details. Review the error and try again.',
       noRecords: 'No work records yet',
       noMemory: 'No long-term memory yet',
       loadMore: 'Load more',
       noMore: 'All items loaded',
       memoryChars: 'Memory length',
       evidence: 'Evidence',
       risks: 'Risks / follow-up',
       deleteRole: 'Delete role',
       deleteRoleConfirm: 'Confirm role deletion',
       deleteRoleWarning: 'The role configuration will be removed. Saved memory, work records, and history files will be kept.',
       deleteRoleKeepHistory: 'Memory and history will be kept',
       deleteRoleCancel: 'Cancel deletion',
       deleteRoleConfirmButton: 'Delete role',
       deleteRolePmProtected: 'The project manager role is protected and cannot be deleted.',
       deleteRoleReadOnly: 'Only the primary PM session can delete roles.',
       roleDeleted: 'Role deleted. Memory and work history were kept.',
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
        padding: '24px',
        background: `radial-gradient(ellipse at 50% 0%, color-mix(in srgb, ${C.accent} 15%, transparent), transparent 58%), color-mix(in srgb, ${C.base} 68%, transparent)`,
        backdropFilter: 'blur(12px)',
      },
      dialog: {
        width: 'min(1080px, 96vw)', maxHeight: '92vh', overflowY: 'auto',
        background: `linear-gradient(145deg, color-mix(in srgb, ${C.accent} 5%, ${C.overlay}), ${C.overlay} 38%, color-mix(in srgb, ${C.surface} 62%, ${C.overlay}))`,
        color: C.text, border: `1px solid color-mix(in srgb, ${C.accent} 24%, ${C.border})`, borderRadius: '20px',
        padding: '26px', boxSizing: 'border-box', fontFamily: 'inherit',
        boxShadow: `0 28px 90px color-mix(in srgb, ${C.base} 35%, transparent), 0 3px 14px color-mix(in srgb, ${C.accent} 10%, transparent)`,
      },
      headerMain: { minWidth: 0, flex: 1 },
      headerActions: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
      header: {
        display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '16px', flexWrap: 'wrap',
        margin: '-26px -26px 22px', padding: '18px 26px 16px',
        borderBottom: `1px solid color-mix(in srgb, ${C.accent} 18%, ${C.border})`,
        background: `linear-gradient(105deg, color-mix(in srgb, ${C.accent} 10%, ${C.overlay}), ${C.overlay} 60%)`,
        position: 'sticky', top: 0, zIndex: 3,
      },
      title: { fontSize: '21px', lineHeight: 1.2, letterSpacing: '-0.02em', fontWeight: 700, margin: 0 },
      brandMark: {
        width: '36px', height: '36px', display: 'grid', placeItems: 'center', flex: '0 0 auto',
        borderRadius: '12px', border: `1px solid color-mix(in srgb, ${C.accent} 38%, ${C.border})`,
        color: C.accent, background: `linear-gradient(145deg, color-mix(in srgb, ${C.accent} 20%, ${C.surface}), color-mix(in srgb, ${C.accent} 7%, ${C.surface2}))`,
        fontSize: '13px', fontWeight: 800, letterSpacing: '-0.04em',
      },
      headingGroup: { display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0 },
      h3: { fontSize: '15px', lineHeight: 1.35, letterSpacing: '-0.01em', fontWeight: 700, margin: '0 0 12px' },
      muted: { fontSize: '13px', color: C.sub, lineHeight: 1.65 },
      section: {
        border: `1px solid color-mix(in srgb, ${C.accent} 13%, ${C.border})`,
        background: `linear-gradient(145deg, color-mix(in srgb, ${C.accent} 4%, ${C.surface}), ${C.surface} 58%, color-mix(in srgb, ${C.success} 3%, ${C.surface}))`,
        borderRadius: '16px', padding: '18px', marginTop: '16px', minWidth: 0,
        boxShadow: `0 5px 18px color-mix(in srgb, ${C.base} 8%, transparent)`,
      },
      row: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap', padding: '11px 2px', borderBottom: `1px solid color-mix(in srgb, ${C.accent} 9%, ${C.border})`, minWidth: 0 },
      badge: { display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '3px 9px', borderRadius: '999px', border: `1px solid color-mix(in srgb, ${C.accent} 16%, ${C.border})`, background: `color-mix(in srgb, ${C.accent} 6%, ${C.surface})`, fontSize: '11px', fontWeight: 600, color: C.sub },
      btn: {
        border: `1px solid ${C.borderStrong}`, borderRadius: '9px', background: C.surface,
        color: C.text, minHeight: '36px', padding: '7px 13px', fontSize: '13px', fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
      },
      btnAccent: {
        border: `1px solid color-mix(in srgb, ${C.accent} 72%, ${C.border})`, borderRadius: '9px',
        background: `linear-gradient(135deg, color-mix(in srgb, ${C.accent} 19%, ${C.surface}), color-mix(in srgb, ${C.accent} 10%, ${C.surface2}))`,
        color: C.accent, minHeight: '36px', padding: '7px 14px', fontSize: '13px', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit',
      },
      btnDanger: {
        border: `1px solid color-mix(in srgb, ${C.error} 45%, ${C.border})`, borderRadius: '9px',
        background: `color-mix(in srgb, ${C.error} 10%, ${C.surface})`, color: C.error,
        minHeight: '36px', padding: '7px 14px', fontSize: '13px', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit',
      },
      input: {
        width: '100%', boxSizing: 'border-box', border: `1px solid ${C.borderStrong}`, borderRadius: '6px',
        background: C.surface2, color: C.text, padding: '5px 8px', fontSize: '12px', fontFamily: 'inherit',
      },
      label: { display: 'block', fontSize: '12px', fontWeight: 600, color: C.sub, marginBottom: '5px' },
      field: { marginBottom: '10px' },
      formGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '12px' },
      notice: { border: `1px solid color-mix(in srgb, ${C.error} 45%, ${C.border})`, background: `color-mix(in srgb, ${C.error} 8%, ${C.surface})`, color: C.error, borderRadius: '10px', padding: '10px 12px', fontSize: '13px', margin: '10px 0', whiteSpace: 'pre-wrap' },
      info: { border: `1px solid color-mix(in srgb, ${C.accent} 20%, ${C.border})`, background: `linear-gradient(110deg, color-mix(in srgb, ${C.accent} 8%, ${C.surface}), ${C.surface2})`, borderRadius: '12px', padding: '13px 15px', fontSize: '13px', margin: '12px 0', color: C.text, lineHeight: 1.65, minWidth: 0, overflowWrap: 'anywhere' },
      summaryGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(115px, 1fr))', gap: '9px', margin: '10px 0 14px' },
      summaryItem: { border: `1px solid ${C.border}`, borderRadius: '11px', background: C.surface, padding: '10px 12px', minWidth: 0 },
      summaryValue: { fontSize: '21px', lineHeight: 1.2, fontWeight: 750, marginTop: '3px' },
      kv: { display: 'grid', gridTemplateColumns: 'minmax(0, 110px) minmax(0, 1fr)', gap: '6px 12px', fontSize: '12px', lineHeight: 1.6, minWidth: 0, overflowWrap: 'anywhere' },
      roleGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))', gap: '12px', marginTop: '14px' },
      roleCard: { border: `1px solid color-mix(in srgb, ${C.accent} 17%, ${C.border})`, borderLeft: `3px solid ${C.sub}`, borderRadius: '13px', background: `linear-gradient(145deg, ${C.surface}, color-mix(in srgb, ${C.accent} 4%, ${C.surface2}))`, padding: '15px', minWidth: 0, boxShadow: `0 5px 16px color-mix(in srgb, ${C.base} 7%, transparent)` },
      roleCardHeader: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '8px' },
      roleCardTitle: { fontSize: '15px', lineHeight: 1.35, fontWeight: 700, minWidth: 0, overflowWrap: 'anywhere' },
      roleCardMeta: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '7px', marginTop: '10px' },
      modelLine: { marginTop: '12px', padding: '8px 10px', borderRadius: '8px', background: `color-mix(in srgb, ${C.accent} 5%, ${C.surface2})`, border: `1px solid color-mix(in srgb, ${C.accent} 10%, ${C.border})`, fontSize: '12px', color: C.sub, overflowWrap: 'anywhere' },
      activityDot: { width: '8px', height: '8px', borderRadius: '50%', background: C.sub, display: 'inline-block', boxShadow: `0 0 0 3px color-mix(in srgb, ${C.sub} 14%, transparent)` },
      activityDotWorking: { background: C.success },
      activityDotWaiting: { background: C.warn },
      cardAction: { marginTop: '14px', paddingTop: '12px', borderTop: `1px solid color-mix(in srgb, ${C.accent} 12%, ${C.border})`, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' },
      detailHeader: { display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap', margin: '-26px -26px 18px', padding: '16px 26px', borderBottom: `1px solid color-mix(in srgb, ${C.accent} 18%, ${C.border})`, background: `linear-gradient(105deg, color-mix(in srgb, ${C.accent} 9%, ${C.overlay}), ${C.overlay} 62%)`, position: 'sticky', top: 0, zIndex: 3 },
      detailHeaderMain: { minWidth: 0, flex: 1 },
      detailTitle: { fontSize: '20px', lineHeight: 1.25, fontWeight: 700, margin: 0, overflowWrap: 'anywhere' },
      detailTabs: { display: 'flex', gap: '7px', flexWrap: 'wrap', borderBottom: `1px solid color-mix(in srgb, ${C.accent} 14%, ${C.border})`, paddingBottom: '10px', marginBottom: '16px' },
      tab: { border: `1px solid transparent`, borderRadius: '10px', background: 'transparent', color: C.sub, padding: '8px 13px', fontSize: '13px', fontWeight: 650, cursor: 'pointer', fontFamily: 'inherit' },
      tabActive: { borderColor: `color-mix(in srgb, ${C.accent} 30%, ${C.border})`, color: C.accent, background: `color-mix(in srgb, ${C.accent} 12%, ${C.surface})`, boxShadow: `inset 0 -2px 0 ${C.accent}` },
      detailBlock: { border: `1px solid color-mix(in srgb, ${C.accent} 14%, ${C.border})`, borderRadius: '14px', background: `linear-gradient(145deg, ${C.surface}, color-mix(in srgb, ${C.accent} 3%, ${C.surface2}))`, padding: '16px', marginBottom: '12px', minWidth: 0, boxShadow: `0 4px 14px color-mix(in srgb, ${C.base} 6%, transparent)` },
      statGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(145px, 1fr))', gap: '10px', margin: '12px 0' },
      stat: { border: `1px solid color-mix(in srgb, ${C.accent} 12%, ${C.border})`, borderRadius: '11px', background: `color-mix(in srgb, ${C.accent} 5%, ${C.surface2})`, padding: '12px', minWidth: 0 },
      statValue: { fontSize: '20px', fontWeight: 700, marginTop: '3px' },
      record: { borderTop: `1px solid color-mix(in srgb, ${C.accent} 12%, ${C.border})`, padding: '12px 2px', minWidth: 0 },
      recordTop: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '8px' },
      pre: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: '12px', lineHeight: 1.55, color: C.text, margin: '6px 0 0' },
      memoryContent: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', background: `linear-gradient(150deg, color-mix(in srgb, ${C.accent} 5%, ${C.surface2}), ${C.surface2})`, border: `1px solid color-mix(in srgb, ${C.accent} 12%, ${C.border})`, borderRadius: '11px', padding: '15px', fontSize: '13px', lineHeight: 1.75, minHeight: '110px' },
      detailFooter: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap', marginTop: '14px' },
    }
      const localCss = [
      '.superteam-panel-dialog{overflow-wrap:anywhere}',
      '.superteam-panel-dialog button{transition:transform 140ms ease,border-color 140ms ease,background-color 140ms ease,box-shadow 140ms ease}',
      '.superteam-panel-dialog button:not(:disabled):hover{transform:translateY(-1px);box-shadow:0 5px 12px color-mix(in srgb,var(--dsw-alias-brand-primary) 14%,transparent)}',
      '.superteam-panel-dialog button:disabled{opacity:.56;cursor:not-allowed}',
      '.superteam-panel-dialog button:focus-visible,.superteam-panel-dialog input:focus-visible,.superteam-panel-dialog textarea:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}',
      '.superteam-panel-dialog [data-section-title]{display:flex;align-items:center;gap:9px}',
      '.superteam-panel-dialog [data-section-title]:before{content:"";width:4px;height:18px;border-radius:9px;background:var(--dsw-alias-brand-primary);box-shadow:0 0 12px color-mix(in srgb,var(--dsw-alias-brand-primary) 30%,transparent)}',
      '.superteam-panel-dialog [data-role-grid]>div{transition:transform 160ms ease,border-color 160ms ease,box-shadow 160ms ease}',
      '.superteam-panel-dialog [data-role-grid]>div:hover{transform:translateY(-2px);border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 38%,var(--dsw-alias-border-l1));box-shadow:0 12px 24px color-mix(in srgb,var(--dsw-alias-brand-primary) 10%,transparent)}',
      '.superteam-panel-dialog [data-role-grid]{align-items:stretch}',
      '@media (max-width:560px){.superteam-panel-dialog{width:calc(100vw - 20px)!important;max-height:92vh!important;padding:13px!important;border-radius:10px!important}.superteam-panel-dialog [data-role-grid]{grid-template-columns:minmax(0,1fr)!important}.superteam-panel-dialog [data-kv]{grid-template-columns:minmax(0,1fr)!important}.superteam-panel-dialog [data-detail-header-actions]{flex-wrap:wrap}.superteam-panel-dialog [data-detail-block]{padding:9px}.superteam-panel-dialog [data-record-range]{overflow-wrap:anywhere}}',
    ].join('')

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
         const [detailRoleId, setDetailRoleId] = React.useState(null)
         const [detailTab, setDetailTab] = React.useState('overview')
         const [detailData, setDetailData] = React.useState(null)
         const [detailLoading, setDetailLoading] = React.useState(false)
         const [detailLoadingMore, setDetailLoadingMore] = React.useState('')
         const [detailError, setDetailError] = React.useState('')
         const [deleteConfirmRole, setDeleteConfirmRole] = React.useState(null)
         const panelRef = React.useRef(null)
         const openButtonRef = React.useRef(null)
         const wasOpenRef = React.useRef(false)
         const loadRequestRef = React.useRef(0)
         const detailRequestRef = React.useRef(0)
         const detailFetchRef = React.useRef(null)
         const detailFetchSequenceRef = React.useRef(0)
         const detailRoleRef = React.useRef(null)
         const detailTitleRef = React.useRef(null)
         const detailReturnFocusRef = React.useRef(null)
         const roleDetailButtonRefs = React.useRef({})
         const restoreDetailFocusRef = React.useRef(false)
         const editFocusRef = React.useRef(null)
         const restoreEditFocusRef = React.useRef(false)
         const formFirstInputRef = React.useRef(null)
         const tabRefs = React.useRef({})
         const tabFocusTargetRef = React.useRef(null)
         const deleteErrorRef = React.useRef(null)
         const [deleteError, setDeleteError] = React.useState('')
         const currentSessionRef = React.useRef(sessionId)
         const panelDataRef = React.useRef(null)
         const detailDataRef = React.useRef(null)
         currentSessionRef.current = sessionId
         panelDataRef.current = panelDataState
         detailDataRef.current = detailData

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
               if (detailRoleRef.current?.roleId) closeRoleDetail()
               else closePanel()
               event.stopPropagation()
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
           restoreEditFocusRef.current = false
           setEditing(false)
           setEditingRole(null)
           setAdoptConfirm(false)
           detailRequestRef.current += 1
           detailFetchRef.current = null
           detailRoleRef.current = null
           setDetailRoleId(null)
           setDetailTab('overview')
           setDetailData(null)
           setDetailLoading(false)
           setDetailLoadingMore('')
           setDetailError('')
           setDeleteError('')
           setDeleteConfirmRole(null)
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

         React.useEffect(() => {
           if (open && detailRoleId) detailTitleRef.current?.focus()
         }, [open, detailRoleId])

          React.useEffect(() => {
            if (!detailRoleId && restoreDetailFocusRef.current) {
              restoreDetailFocusRef.current = false
              const roleId = detailReturnFocusRef.current?.roleId
              const trigger = roleId ? roleDetailButtonRefs.current[roleId] : null
              const focusTarget = trigger?.isConnected ? trigger : panelRef.current
              focusTarget?.focus?.()
            }
          }, [detailRoleId])

         React.useEffect(() => {
           if (editing) formFirstInputRef.current?.focus()
           else if (restoreEditFocusRef.current) {
             restoreEditFocusRef.current = false
             editFocusRef.current?.focus?.()
           }
         }, [editing])

         React.useEffect(() => {
           if (tabFocusTargetRef.current) {
             const target = tabFocusTargetRef.current
             tabFocusTargetRef.current = null
             tabRefs.current[target]?.focus?.()
           }
         }, [detailTab])

         React.useEffect(() => {
           if (deleteError) deleteErrorRef.current?.focus?.()
         }, [deleteError])

        const data = panelDataState?.session_id === sessionId ? panelDataState : null

         function openPanel() {
           setOpen(true)
           setNotice('')
         }

         function closePanel() {
           detailRequestRef.current += 1
           detailFetchRef.current = null
           detailRoleRef.current = null
           setOpen(false)
           setDetailRoleId(null)
           setDetailData(null)
           setDetailLoading(false)
           setDetailLoadingMore('')
           setDeleteError('')
         }

          function openRoleDetail(role) {
            if (!role?.role) return
            const roleId = role.role
            detailReturnFocusRef.current = {
              roleId,
              node: roleDetailButtonRefs.current[roleId] ?? document.activeElement,
            }
           detailFetchRef.current = null
           detailRoleRef.current = { roleId, requestId: ++detailRequestRef.current }
           setDetailRoleId(roleId)
           setDetailTab('overview')
           setDetailData(null)
           setDetailError('')
           setDeleteError('')
           setDeleteConfirmRole(null)
           void loadRoleDetail(roleId, { requestId: detailRoleRef.current.requestId })
         }

         function closeRoleDetail() {
           detailRequestRef.current += 1
           detailFetchRef.current = null
           detailRoleRef.current = null
           restoreDetailFocusRef.current = true
           setDetailRoleId(null)
           setDetailData(null)
           setDetailError('')
           setDeleteError('')
           setDetailLoading(false)
           setDetailLoadingMore('')
           setDeleteConfirmRole(null)
         }

         function detailRequestIsCurrent(roleId, requestId) {
           return requestId === detailRequestRef.current
             && currentSessionRef.current === sessionId
             && detailRoleRef.current?.roleId === roleId
             && detailRoleRef.current?.requestId === requestId
         }

         function detailResultWithOffsets(result) {
           return {
             ...result,
             records: result.records ? {
               ...result.records,
               next_offset: (result.records.offset ?? 0) + (result.records.items?.length ?? 0),
             } : result.records,
             memory: result.memory ? {
               ...result.memory,
               next_offset: (result.memory.offset ?? 0) + (result.memory.content?.length ?? 0),
             } : result.memory,
           }
         }

         async function loadRoleDetail(roleId, options = {}) {
           if (!sessionId || !roleId) return
           if (detailFetchRef.current) return
           const requestId = options.requestId ?? detailRoleRef.current?.requestId ?? ++detailRequestRef.current
           const appendRecords = options.appendRecords === true
           const appendMemory = options.appendMemory === true
           const currentDetail = detailDataRef.current
           const recordsOffset = options.recordsOffset ?? (appendRecords ? currentDetail?.records?.next_offset ?? ((currentDetail?.records?.offset ?? 0) + (currentDetail?.records?.items?.length ?? 0)) : 0)
           const memoryOffset = options.memoryOffset ?? (appendMemory ? currentDetail?.memory?.next_offset ?? ((currentDetail?.memory?.offset ?? 0) + (currentDetail?.memory?.content?.length ?? 0)) : 0)
           const fetchId = ++detailFetchSequenceRef.current
           detailFetchRef.current = { roleId, requestId, fetchId }
           if (!appendRecords && !appendMemory) {
             setDetailLoading(true)
             setDetailError('')
           } else {
             setDetailLoadingMore(appendRecords ? 'records' : 'memory')
             setDetailError('')
           }
           try {
             const result = await call('getRoleDetail', {
               sessionId,
               role: roleId,
               records_offset: recordsOffset,
               records_limit: 20,
               memory_offset: memoryOffset,
               memory_limit: 12000,
             })
             if (!detailRequestIsCurrent(roleId, requestId) || detailFetchRef.current?.fetchId !== fetchId) return
             const normalizedResult = detailResultWithOffsets(result)
             if (appendRecords && currentDetail) {
               const seenRecordIds = new Set((currentDetail.records?.items ?? []).map((record) => record.id))
               const appendedRecords = (normalizedResult.records?.items ?? []).filter((record) => !seenRecordIds.has(record.id))
               setDetailData({
                 ...normalizedResult,
                 records: {
                   ...normalizedResult.records,
                   items: [...(currentDetail.records?.items ?? []), ...appendedRecords],
                   offset: currentDetail.records?.offset ?? 0,
                   next_offset: normalizedResult.records?.next_offset ?? recordsOffset,
                 },
                 memory: currentDetail.memory,
               })
             } else if (appendMemory && currentDetail) {
               setDetailData({
                 ...currentDetail,
                 ...normalizedResult,
                 records: currentDetail.records,
                 memory: {
                   ...normalizedResult.memory,
                   content: `${currentDetail.memory?.content ?? ''}${normalizedResult.memory?.content ?? ''}`,
                   offset: 0,
                   next_offset: normalizedResult.memory?.next_offset ?? memoryOffset,
                 },
               })
             } else {
               setDetailData(normalizedResult)
             }
           } catch (err) {
             if (detailRequestIsCurrent(roleId, requestId)) setDetailError(err instanceof Error ? err.message : String(err))
           } finally {
             if (detailRequestIsCurrent(roleId, requestId) && detailFetchRef.current?.fetchId === fetchId) {
               if (!appendRecords && !appendMemory) setDetailLoading(false)
               setDetailLoadingMore('')
               detailFetchRef.current = null
             }
           }
         }

          async function deleteRole(roleId) {
           if (!sessionId || !roleId) return
           setBusy('deleteRole')
            setError('')
            setNotice('')
            setDeleteError('')
           try {
             const result = await call('deleteRole', { sessionId, role: roleId })
             if (currentSessionRef.current !== sessionId) return
             setData(result.panel)
             closeRoleDetail()
             setNotice(t('roleDeleted'))
            } catch (err) {
              if (currentSessionRef.current === sessionId) setDeleteError(err instanceof Error ? err.message : String(err))
           } finally {
             if (currentSessionRef.current === sessionId) setBusy('')
           }
         }

         function changeField(key, value) {
           setForm((previous) => ({ ...previous, [key]: value }))
         }

         function beginEdit(role) {
           editFocusRef.current = document.activeElement
           restoreEditFocusRef.current = false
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
           editFocusRef.current = document.activeElement
           restoreEditFocusRef.current = false
           setEditing(true)
          setEditingRole(null)
          setError('')
          setNotice('')
          setAdoptConfirm(false)
           setForm({ role: '', name: '', charter: '', assignable: true, inherit: true, provider: '', modelId: '', effort: '' })
         }

         function cancelEditing() {
           restoreEditFocusRef.current = true
           setEditing(false)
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
             restoreEditFocusRef.current = true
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

         function activityLabel(activity) {
           switch (activity?.status) {
             case 'working': return t('activityWorking')
             case 'waiting': return t('activityWaiting')
             default: return t('activityIdle')
           }
         }

         function dateLabel(value) {
           if (!value) return '-'
           try { return new Date(value).toLocaleString() } catch { return String(value) }
         }

         const detailRole = detailData?.role ?? data?.roles?.find((role) => role.role === detailRoleId)

         const body = []
          body.push(h('div', { style: detailRoleId ? styles.detailHeader : styles.header },
            detailRoleId
              ? h('div', { style: styles.detailHeaderMain },
                h('button', { type: 'button', style: styles.btn, onClick: closeRoleDetail, disabled: Boolean(busy) }, `← ${t('back')}`),
                h('h2', { ref: detailTitleRef, tabIndex: -1, style: styles.detailTitle }, detailRole?.name ?? detailRoleId),
                h('div', { style: styles.muted }, detailRoleId))
             : h('div', { style: styles.headingGroup },
                 h('div', { style: styles.brandMark, 'aria-hidden': true }, 'ST'),
                 h('div', { style: styles.headerMain },
                   h('h2', { style: styles.title }, t('title')),
                   h('div', { style: styles.muted }, data?.initialized ? `${t('project')}: ${data.project?.name ?? '-'} · ${t('workspace')}: ${data.workspace ?? '-'}` : (data?.workspace ?? '')))),
            h('div', { style: styles.headerActions, 'data-detail-header-actions': true },
              detailRoleId
                ? h('button', { type: 'button', style: styles.btn, onClick: () => { if (detailRoleId) { const requestId = ++detailRequestRef.current; detailRoleRef.current = { roleId: detailRoleId, requestId }; void loadRoleDetail(detailRoleId, { requestId }) } }, disabled: Boolean(busy) || detailLoading || Boolean(detailLoadingMore) }, t('refresh'))
                : h('button', { type: 'button', style: styles.btn, onClick: () => { void load() }, disabled: Boolean(busy) || loading }, t('refresh')),
              h('button', { type: 'button', style: styles.btn, onClick: closePanel }, t('close')))))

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

         if (detailRoleId) {
          const activity = detailData?.activity ?? detailRole?.activity ?? {}
          const records = detailData?.records ?? { items: [], total: 0, has_more: false }
          const memory = detailData?.memory ?? { content: '', chars: 0, has_more: false }
          const activeTaskItems = [...(activity.current_tasks ?? []), ...(activity.recent_tasks ?? [])]
          const uniqueTasks = activeTaskItems.filter((task, index, all) => task?.id && all.findIndex((candidate) => candidate?.id === task.id) === index)
          const currentTasks = activity.current_tasks ?? []
           const detailTabIds = ['overview', 'records', 'memory']
           function moveDetailTab(event, tabId) {
             if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
             event.preventDefault()
             const currentIndex = detailTabIds.indexOf(tabId)
             const nextIndex = event.key === 'Home'
               ? 0
               : event.key === 'End'
                 ? detailTabIds.length - 1
                 : (currentIndex + (event.key === 'ArrowRight' ? 1 : -1) + detailTabIds.length) % detailTabIds.length
             const nextTab = detailTabIds[nextIndex]
             tabFocusTargetRef.current = nextTab
             setDetailTab(nextTab)
           }
           body.push(h('div', { style: styles.detailTabs, role: 'tablist', 'aria-label': detailRole?.name ?? detailRoleId },
             ...[
               ['overview', t('overview')],
               ['records', t('records')],
               ['memory', t('memory')],
             ].map(([tabId, label]) => h('button', {
               key: tabId,
               type: 'button',
               role: 'tab',
               id: `superteam-${detailRoleId}-${tabId}-tab`,
               ref: (node) => { tabRefs.current[tabId] = node },
               tabIndex: detailTab === tabId ? 0 : -1,
               'aria-selected': detailTab === tabId,
               'aria-controls': `superteam-${detailRoleId}-${tabId}-panel`,
               style: detailTab === tabId ? { ...styles.tab, ...styles.tabActive } : styles.tab,
               onClick: () => { setDetailTab(tabId); setDetailError('') },
               onKeyDown: (event) => moveDetailTab(event, tabId),
             }, label))))
          if (detailLoading) body.push(h('div', { style: styles.muted }, t('detailLoading')))
          if (detailError) body.push(h('div', { style: styles.notice, role: 'alert' }, detailError))
          if (!detailLoading && detailError && !detailData) body.push(h('div', { style: styles.detailFooter },
            h('button', { type: 'button', style: styles.btnAccent, onClick: () => { const requestId = ++detailRequestRef.current; detailRoleRef.current = { roleId: detailRoleId, requestId }; void loadRoleDetail(detailRoleId, { requestId }) } }, t('refresh'))))

          if (detailTab === 'overview' && detailData) {
            const dotStyle = activity.status === 'working'
              ? { ...styles.activityDot, ...styles.activityDotWorking }
              : activity.status === 'waiting' ? { ...styles.activityDot, ...styles.activityDotWaiting } : styles.activityDot
             const currentTaskViews = currentTasks.length === 0
              ? h('div', { style: styles.muted }, t('noActivity'))
              : currentTasks.map((task) => h('div', { key: task.id, style: styles.record },
                h('div', { style: styles.recordTop },
                  h('strong', { style: { fontSize: '12px', overflowWrap: 'anywhere' } }, `${task.id} · ${task.title}`),
                  h('span', { style: styles.badge }, statusLabel(task.status))),
                h('div', { style: styles.muted }, task.active_worker?.name ?? '')))
            const recentTaskViews = uniqueTasks.length === 0
              ? h('div', { style: styles.muted }, t('noActivity'))
              : uniqueTasks.slice(0, 10).map((task) => h('div', { key: task.id, style: styles.record },
                h('div', { style: styles.recordTop },
                  h('strong', { style: { fontSize: '12px', overflowWrap: 'anywhere' } }, `${task.id} · ${task.title}`),
                  h('span', { style: styles.badge }, statusLabel(task.status))),
                h('div', { style: styles.muted }, `${dateLabel(task.updated_at)} · ${task.current_role ? displayName(task.current_role) : '-'}`)))
             body.push(h('div', { id: `superteam-${detailRoleId}-overview-panel`, role: 'tabpanel', tabIndex: 0, 'aria-labelledby': `superteam-${detailRoleId}-overview-tab`, style: styles.detailBlock },
               h('div', { style: styles.roleCardMeta }, h('span', { style: dotStyle }), h('span', { style: styles.badge }, activityLabel(activity)), detailRole?.assignable ? h('span', { style: styles.badge }, t('assignable')) : null),
               h('div', { style: styles.statGrid },
                 h('div', { style: styles.stat }, h('div', { style: styles.muted }, t('taskCount')), h('div', { style: styles.statValue }, String(activity.task_count ?? 0))),
                 h('div', { style: styles.stat }, h('div', { style: styles.muted }, t('openTaskCount')), h('div', { style: styles.statValue }, String(activity.open_task_count ?? 0))),
                 h('div', { style: styles.stat }, h('div', { style: styles.muted }, t('lastActivity')), h('div', { style: { ...styles.muted, marginTop: '4px', overflowWrap: 'anywhere' } }, dateLabel(activity.last_activity_at)))),
               h('h3', { style: styles.h3 }, t('charter')),
               h('div', { style: styles.pre }, detailRole?.charter ?? '-'),
               h('h3', { style: { ...styles.h3, marginTop: '18px' } }, t('currentWork')),
               currentTaskViews,
               h('h3', { style: styles.h3 }, t('recentWork')),
               recentTaskViews))
          }

          if (detailTab === 'records' && detailData) {
              body.push(h('div', { id: `superteam-${detailRoleId}-records-panel`, role: 'tabpanel', tabIndex: 0, 'aria-labelledby': `superteam-${detailRoleId}-records-tab`, style: styles.detailBlock },
              h('div', { style: styles.detailFooter }, h('h3', { style: { ...styles.h3, margin: 0 } }, `${t('records')} · ${records.total ?? records.items?.length ?? 0}`), h('span', { style: styles.muted, 'data-record-range': true }, `0–${Math.min(records.items?.length ?? 0, records.total ?? records.items?.length ?? 0)}`)),
              records.items?.length ? records.items.map((record) => h('div', { key: `${record.id ?? record.task_id}-${record.at}-${record.step_index}`, style: styles.record },
                h('div', { style: styles.recordTop }, h('strong', { style: { fontSize: '12px', overflowWrap: 'anywhere' } }, `${record.task_id ?? '-'} · ${record.task_title ?? ''}`), h('span', { style: styles.badge }, record.outcome ?? record.task_status ?? '-')),
                h('div', { style: styles.muted }, `${dateLabel(record.at)} · ${record.role ?? detailRoleId}`),
                record.summary ? h('div', { style: styles.pre }, record.summary) : null,
                record.evidence ? h('div', { style: { ...styles.muted, marginTop: '4px', overflowWrap: 'anywhere' } }, `${t('evidence')}: ${record.evidence}`) : null,
                record.risks ? h('div', { style: { ...styles.muted, marginTop: '4px', overflowWrap: 'anywhere' } }, `${t('risks')}: ${record.risks}`) : null)) : h('div', { style: styles.muted }, t('noRecords')),
              records.has_more ? h('button', { type: 'button', style: styles.btn, onClick: () => { void loadRoleDetail(detailRoleId, { requestId: detailRoleRef.current?.requestId, appendRecords: true }) }, disabled: detailLoading || Boolean(detailLoadingMore) }, detailLoadingMore === 'records' ? t('loading') : t('loadMore')) : h('div', { style: styles.muted, marginTop: '8px' }, t('noMore'))))
          }

          if (detailTab === 'memory' && detailData) {
            body.push(h('div', { id: `superteam-${detailRoleId}-memory-panel`, role: 'tabpanel', tabIndex: 0, 'aria-labelledby': `superteam-${detailRoleId}-memory-tab`, style: styles.detailBlock },
              h('div', { style: styles.detailFooter }, h('h3', { style: { ...styles.h3, margin: 0 } }, t('memory')), h('span', { style: styles.muted }, `${t('memoryChars')}: ${memory.chars ?? 0}`)),
              memory.content ? h('div', { style: styles.memoryContent }, memory.content) : h('div', { style: styles.muted }, t('noMemory')),
              memory.has_more ? h('button', { type: 'button', style: { ...styles.btn, marginTop: '8px' }, onClick: () => { void loadRoleDetail(detailRoleId, { requestId: detailRoleRef.current?.requestId, appendMemory: true }) }, disabled: detailLoading || Boolean(detailLoadingMore) }, detailLoadingMore === 'memory' ? t('loading') : t('loadMore')) : h('div', { style: { ...styles.muted, marginTop: '8px' } }, t('noMore'))))
          }

          if (detailRoleId === 'pm') body.push(h('div', { style: styles.info }, t('deleteRolePmProtected')))
          else if (!data?.can_write) body.push(h('div', { style: styles.info }, t('deleteRoleReadOnly')))
            else body.push(h('div', { style: styles.detailFooter },
              !deleteConfirmRole ? h('button', { type: 'button', style: styles.btnDanger, onClick: () => setDeleteConfirmRole(detailRoleId), disabled: Boolean(busy) }, t('deleteRole'))
               : h('div', { style: styles.detailBlock },
                 h('strong', {}, t('deleteRoleConfirm')),
                 h('div', { style: styles.muted, marginTop: '5px' }, t('deleteRoleWarning')),
                 h('div', { style: { ...styles.muted, marginTop: '5px' } }, t('deleteRoleKeepHistory')),
                 deleteError ? h('div', { ref: deleteErrorRef, tabIndex: -1, style: styles.notice, role: 'alert' }, deleteError) : null,
                 h('div', { style: { display: 'flex', gap: '6px', marginTop: '8px', flexWrap: 'wrap' } },
                   h('button', { type: 'button', style: styles.btnDanger, onClick: () => { void deleteRole(detailRoleId) }, disabled: Boolean(busy) }, busy === 'deleteRole' ? t('saving') : t('deleteRoleConfirmButton')),
                  h('button', { type: 'button', style: styles.btn, onClick: () => setDeleteConfirmRole(null), disabled: Boolean(busy) }, t('deleteRoleCancel'))))))
        } else if (data && !data.initialized) {
          body.push(h('div', { style: styles.section },
            h('div', { style: styles.muted }, t('notInitialized')),
            h('div', { style: { ...styles.muted, marginTop: '6px' } }, data.session_preset === 'superteam' ? t('initHintSuperteam') : t('initHintOther')),
            data.can_bind ? h('div', { style: { marginTop: '10px' } },
              h('button', { type: 'button', style: styles.btnAccent, onClick: () => { void bindSession() }, disabled: Boolean(busy) }, busy === 'bind' ? t('saving') : t('bind'))) : null))
        } else if (data && data.initialized) {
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
             h('h3', { style: styles.h3, 'data-section-title': true }, `${t('project')} · ${data.project?.name ?? '-'}`),
             h('div', { style: styles.kv, 'data-kv': true },
              h('span', { style: styles.muted }, t('goal')),
              h('span', {}, goals),
              h('span', { style: styles.muted }, t('workspace')),
              h('span', {}, data.workspace ?? '-'))))

           body.push(h('div', { style: styles.section },
             h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' } },
               h('h3', { style: styles.h3, 'data-section-title': true }, t('roles')),
               canWrite ? h('button', { type: 'button', style: styles.btnAccent, onClick: beginNew, disabled: Boolean(busy) || editing }, t('addRole')) : null),
            h('div', { style: styles.muted, marginBottom: '6px' }, t('saveHint')),
            editing ? h('div', { style: { ...styles.info, background: C.surface } },
              h('div', { style: styles.formGrid },
                h('div', { style: styles.field },
                  h('label', { style: styles.label }, t('roleId'),
                    h('input', { ref: editingRole === null ? formFirstInputRef : undefined, type: 'text', style: styles.input, value: form.role, disabled: editingRole !== null, onChange: (event) => changeField('role', event.target.value), placeholder: 'planner' }))),
                h('div', { style: styles.field },
                  h('label', { style: styles.label }, t('name'),
                    h('input', { ref: editingRole !== null ? formFirstInputRef : undefined, type: 'text', style: styles.input, value: form.name, onChange: (event) => changeField('name', event.target.value) }))),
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
                 h('button', { type: 'button', style: styles.btn, onClick: cancelEditing, disabled: Boolean(busy) }, t('cancel')))) : null,
            data.roles.length === 0 ? h('div', { style: styles.muted }, t('noRoles')) : null,
             data.roles.length > 0 ? h('div', { style: styles.roleGrid, 'data-role-grid': true }, ...data.roles.map((role) => {
              const activity = role.activity ?? {}
              const dotStyle = activity.status === 'working'
                ? { ...styles.activityDot, ...styles.activityDotWorking }
                : activity.status === 'waiting' ? { ...styles.activityDot, ...styles.activityDotWaiting } : styles.activityDot
              const actions = h('div', { style: styles.cardAction },
                 h('button', { ref: (node) => { roleDetailButtonRefs.current[role.role] = node }, type: 'button', style: styles.btn, onClick: () => openRoleDetail(role), disabled: Boolean(busy) }, t('viewDetails')),
                canWrite ? h('button', { type: 'button', style: styles.btn, disabled: Boolean(busy) || editing, onClick: () => beginEdit(role) }, t('edit')) : null)
               const railColor = activity.status === 'working' ? C.success : activity.status === 'waiting' ? C.warn : C.sub
               return h('div', { key: role.role, style: { ...styles.roleCard, borderLeftColor: railColor } },
                 h('div', { style: styles.roleCardHeader },
                   h('div', { style: styles.roleCardTitle }, role.name, ' ', h('span', { style: styles.badge }, role.role)),
                   h('span', { style: styles.badge }, role.assignable ? t('assignable') : t('role'))),
                h('div', { style: styles.roleCardMeta },
                  h('span', { style: dotStyle }),
                  h('span', { style: styles.muted }, activityLabel(activity)),
                  h('span', { style: styles.badge }, `${activity.open_task_count ?? 0} ${t('openTaskCount')}`)),
                 h('div', { style: styles.modelLine }, role.model ? `${role.model.provider} / ${role.model.model}${role.model.reasoning_effort ? ` · ${role.model.reasoning_effort}` : ''}` : t('modelInherited')),
                 actions)
            })) : null))

          const tick = data.office?.tick
          const live = data.tick_live
          const tickLabel = live
            ? (live.status === 'paused' ? t('tickPaused') : t('tickActive'))
            : (tick ? t('tickUnknown') : t('tickNone'))
          const tickSeconds = live?.every_seconds ?? tick?.everySeconds
           body.push(h('div', { style: styles.section },
             h('h3', { style: styles.h3, 'data-section-title': true }, t('tick')),
             h('div', { style: styles.kv, 'data-kv': true },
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
             h('h3', { style: styles.h3, 'data-section-title': true }, t('tasks')),
             h('div', { style: styles.summaryGrid },
             ...['pending', 'active', 'delivering', 'ready_delivery', 'needs_human', 'delivered'].map((key) => h('div', { key, style: styles.summaryItem },
               h('div', { style: styles.muted }, statusLabel(key)),
               h('div', { style: { ...styles.summaryValue, color: key === 'active' ? C.accent : key === 'needs_human' ? C.warn : key === 'delivered' ? C.success : C.text } }, String(summary[key] ?? 0)))),
            data.tasks.length === 0 ? h('div', { style: styles.muted }, t('noTasks')) : null,
            ...data.tasks.slice().reverse().slice(0, 12).map((task) => h('div', { key: task.id, style: styles.row },
              h('div', {},
                h('div', { style: { fontSize: '12px' } }, `${task.id} · ${task.title}`),
                h('div', { style: styles.muted }, `${statusLabel(task.status)} · ${t('taskCurrentRole')}: ${task.current_role ? displayName(task.current_role) : '-'}`)),
               task.question ? h('div', { style: { ...styles.muted, maxWidth: '45%' } }, task.question) : null)))))
        }
        const dialog = h('div', {
          style: styles.backdrop,
          onMouseDown: (event) => { if (event.target === event.currentTarget) closePanel() },
        }, h('div', {
          ref: panelRef,
          role: 'dialog',
          'aria-modal': true,
          'aria-label': t('title'),
          tabIndex: -1,
             className: 'superteam-panel-dialog',
             style: styles.dialog,
          onMouseDown: (event) => event.stopPropagation(),
         }, h('style', { key: 'superteam-panel-local-style' }, localCss), ...body))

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
