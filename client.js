window.__ModuleLoader__.load({
  id: 'dsh-super-agent-team',
  factory(require) {
    const React = require('react')
    const ReactDOM = require('react-dom')
    const h = React.createElement
    function renderMarkdownDocument(source, labels = {}) {
      const taskDoneLabel = labels.taskDone || 'Completed'
      const taskOpenLabel = labels.taskOpen || 'Not completed'
      let keyCounter = 0
      const nextKey = prefix => `${prefix}-${keyCounter++}`
      const elementChildren = element => {
        const children = element?.props?.children
        if (children === undefined || children === null) return []
        return Array.isArray(children) ? children : [children]
      }
      const listPattern = /^(\s*)([-*+]|\d{1,9}[.)])(\s+)(.*)$/
      const wordChar = /[\p{L}\p{N}_]/u
      const isBlank = line => !line || !line.trim()
      const indentOf = line => (line.match(/^\s*/) ?? [''])[0].length
      const unquote = value => {
        const text = String(value ?? '').trim()
        if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'")) || (text.startsWith('(') && text.endsWith(')'))) return text.slice(1, -1)
        return text
      }
      const parseTarget = value => {
        const text = String(value ?? '').trim()
        if (!text) return { url: '', title: '' }
        if (text.startsWith('<')) {
          const end = text.indexOf('>')
          if (end !== -1) {
            const rest = text.slice(end + 1).trim()
            return { url: text.slice(1, end), title: rest ? unquote(rest) : '' }
          }
        }
        const match = text.match(/^(\S+)(?:\s+([\s\S]+))?$/)
        if (!match) return { url: text, title: '' }
        return { url: match[1], title: match[2] ? unquote(match[2]) : '' }
      }
      const safeUrl = value => {
        const text = String(value ?? '').trim()
        if (!text) return ''
        if (text.startsWith('#')) return /^#[^\s]*$/.test(text) ? text : ''
        if (!/^(https?:\/\/|mailto:)/i.test(text)) return ''
        try {
          const parsed = new URL(text)
          return ['http:', 'https:', 'mailto:'].includes(parsed.protocol) ? parsed.href : ''
        } catch {
          return ''
        }
      }
      const safeImageUrl = value => {
        const url = safeUrl(value)
        return /^https?:\/\//i.test(url) ? url : ''
      }
      const findClosing = (text, start, open, close) => {
        let depth = 0
        for (let i = start; i < text.length; i++) {
          const ch = text[i]
          if (ch === '\\') {
            i += 1
            continue
          }
          if (ch === '`') {
            let run = 1
            while (text[i + run] === '`') run += 1
            const fence = '`'.repeat(run)
            const end = text.indexOf(fence, i + run)
            if (end !== -1) {
              i = end + run - 1
              continue
            }
          }
          if (ch === open) depth += 1
          else if (ch === close) {
            depth -= 1
            if (depth === 0) return i
          }
        }
        return -1
      }
      const findEmphasisClose = (text, from, marker) => {
        let search = from
        while (search < text.length) {
          const candidate = text.indexOf(marker, search)
          if (candidate === -1) return -1
          const before = candidate > 0 ? text[candidate - 1] : ''
          const after = text[candidate + marker.length] ?? ''
          if (candidate > 0 && text[candidate - 1] === '\\') {
            search = candidate + marker.length
            continue
          }
          if (marker[0] === '_' && (wordChar.test(before) || wordChar.test(after))) {
            search = candidate + marker.length
            continue
          }
          if (/\s/.test(before)) {
            search = candidate + marker.length
            continue
          }
          return candidate
        }
        return -1
      }
      const renderInline = textInput => {
        const text = String(textInput ?? '')
        const nodes = []
        let buffer = ''
        const flush = () => {
          if (buffer) {
            nodes.push(buffer)
            buffer = ''
          }
        }
        const add = node => {
          flush()
          nodes.push(node)
        }
        let i = 0
        while (i < text.length) {
          const ch = text[i]
          if (ch === '\n') {
            if (buffer.endsWith('  ')) {
              buffer = buffer.slice(0, -2)
              add(h('br', { key: nextKey('md-br') }))
            } else if (buffer.endsWith('\\')) {
              buffer = buffer.slice(0, -1)
              add(h('br', { key: nextKey('md-br') }))
            } else {
              buffer += ' '
            }
            i += 1
            continue
          }
          if (ch === '\\' && i + 1 < text.length && /[\\`*_{}\[\]()#+\-.!>~|]/.test(text[i + 1])) {
            buffer += text[i + 1]
            i += 2
            continue
          }
          if (ch === '`') {
            let run = 1
            while (text[i + run] === '`') run += 1
            const fence = '`'.repeat(run)
            const end = text.indexOf(fence, i + run)
            if (end !== -1) {
              let code = text.slice(i + run, end)
              if (code.length >= 2 && code.startsWith(' ') && code.endsWith(' ') && code.trim() !== '') code = code.slice(1, -1)
              add(h('code', { key: nextKey('md-code'), className: 'st-md-code' }, code))
              i = end + run
              continue
            }
          }
          if (ch === '!' && text[i + 1] === '[') {
            const labelEnd = findClosing(text, i + 1, '[', ']')
            if (labelEnd !== -1 && text[labelEnd + 1] === '(') {
              const targetEnd = findClosing(text, labelEnd + 1, '(', ')')
              if (targetEnd !== -1) {
                const alt = text.slice(i + 2, labelEnd)
                const target = parseTarget(text.slice(labelEnd + 2, targetEnd))
                const url = safeImageUrl(target.url)
                if (url) {
                  add(h('img', {
                    key: nextKey('md-img'),
                    src: url,
                    alt,
                    title: target.title || undefined,
                    className: 'st-md-image',
                    loading: 'lazy',
                    referrerPolicy: 'no-referrer',
                  }))
                } else {
                  add(h('span', { key: nextKey('md-img-alt'), className: 'st-md-image-fallback' }, alt || target.url))
                }
                i = targetEnd + 1
                continue
              }
            }
          }
          if (ch === '[') {
            const labelEnd = findClosing(text, i, '[', ']')
            if (labelEnd !== -1 && text[labelEnd + 1] === '(') {
              const targetEnd = findClosing(text, labelEnd + 1, '(', ')')
              if (targetEnd !== -1) {
                const label = text.slice(i + 1, labelEnd)
                const target = parseTarget(text.slice(labelEnd + 2, targetEnd))
                const url = safeUrl(target.url)
                if (url) {
                  const external = !url.startsWith('#')
                  add(h('a', {
                    key: nextKey('md-a'),
                    href: url,
                    title: target.title || undefined,
                    className: 'st-md-link',
                    target: external ? '_blank' : undefined,
                    rel: external ? 'noreferrer noopener' : undefined,
                  }, ...renderInline(label)))
                } else {
                  add(h('span', { key: nextKey('md-link-text'), className: 'st-md-link-text' }, ...renderInline(label)))
                }
                i = targetEnd + 1
                continue
              }
            }
          }
          if (ch === '<') {
            const rest = text.slice(i)
            const auto = rest.match(/^<((?:https?:\/\/|mailto:)[^<>\s]+)>/)
            if (auto) {
              const url = safeUrl(auto[1])
              if (url) add(h('a', { key: nextKey('md-a'), href: url, className: 'st-md-link', target: '_blank', rel: 'noreferrer noopener' }, auto[1]))
              else buffer += auto[0]
              i += auto[0].length
              continue
            }
            const email = rest.match(/^<([A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)>/)
            if (email) {
              add(h('a', { key: nextKey('md-a'), href: `mailto:${email[1]}`, className: 'st-md-link' }, email[1]))
              i += email[0].length
              continue
            }
          }
          if (ch === '*' || ch === '_' || ch === '~') {
            if (ch === '~') {
              if (text[i + 1] !== '~' || !text[i + 2] || /\s/.test(text[i + 2])) {
                buffer += ch
                i += 1
                continue
              }
              const end = findEmphasisClose(text, i + 2, '~~')
              if (end !== -1) {
                add(h('del', { key: nextKey('md-del') }, ...renderInline(text.slice(i + 2, end))))
                i = end + 2
                continue
              }
              buffer += ch
              i += 1
              continue
            }
            if (ch === '_' && wordChar.test(text[i - 1] ?? '')) {
              buffer += ch
              i += 1
              continue
            }
            const triple = ch.repeat(3)
            let handled = false
            if (text.startsWith(triple, i)) {
              const end = findEmphasisClose(text, i + 3, triple)
              if (end !== -1) {
                add(h('strong', { key: nextKey('md-strong') }, h('em', { key: nextKey('md-em') }, ...renderInline(text.slice(i + 3, end)))))
                i = end + 3
                handled = true
              }
            }
            if (handled) continue
            const count = text[i + 1] === ch ? 2 : 1
            const marker = ch.repeat(count)
            if (!text[i + count] || /\s/.test(text[i + count])) {
              buffer += ch
              i += 1
              continue
            }
            const end = findEmphasisClose(text, i + count, marker)
            if (end !== -1) {
              const tag = count === 2 ? 'strong' : 'em'
              add(h(tag, { key: nextKey(`md-${tag}`) }, ...renderInline(text.slice(i + count, end))))
              i = end + count
              continue
            }
            buffer += ch
            i += 1
            continue
          }
          buffer += ch
          i += 1
        }
        flush()
        return nodes
      }
      const splitTableRow = line => {
        let value = String(line ?? '').trim()
        if (value.startsWith('|')) value = value.slice(1)
        if (value.endsWith('|') && !value.endsWith('\\|')) value = value.slice(0, -1)
        const cells = []
        let current = ''
        let inCode = false
        for (let i = 0; i < value.length; i++) {
          const ch = value[i]
          if (ch === '\\' && i + 1 < value.length) {
            current += ch + value[++i]
            continue
          }
          if (ch === '`') inCode = !inCode
          if (ch === '|' && !inCode) {
            cells.push(current.trim())
            current = ''
            continue
          }
          current += ch
        }
        cells.push(current.trim())
        return cells
      }
      const isTableStart = (lines, index) => {
        const header = lines[index]
        const separator = lines[index + 1]
        if (!header || !separator || !header.includes('|') || !separator.includes('|')) return false
        const headerCells = splitTableRow(header)
        const separatorCells = splitTableRow(separator)
        return headerCells.length > 0 && headerCells.length === separatorCells.length && separatorCells.every(cell => /^:?-{3,}:?$/.test(cell.trim()))
      }
      const isBlockStart = (lines, index) => {
        const line = lines[index]
        if (isBlank(line)) return true
        if (/^ {0,3}(`{3,}|~{3,})/.test(line)) return true
        if (/^ {0,3}#{1,6}[ \t]+/.test(line)) return true
        if (/^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/.test(line)) return true
        if (/^ {0,3}>/.test(line)) return true
        if (listPattern.test(line)) return true
        return isTableStart(lines, index)
      }
      const parseBlocks = lines => {
        const blocks = []
        let i = 0
        while (i < lines.length) {
          const line = lines[i]
          if (isBlank(line)) {
            i += 1
            continue
          }
          const fence = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/)
          if (fence) {
            const fenceMarker = fence[1]
            const fenceChar = fenceMarker[0]
            const fenceLength = fenceMarker.length
            const language = fence[2].trim().split(/\s+/)[0] || ''
            const code = []
            i += 1
            while (i < lines.length) {
              const close = lines[i].match(/^ {0,3}(`{3,}|~{3,})[ \t]*$/)
              if (close && close[1][0] === fenceChar && close[1].length >= fenceLength) {
                i += 1
                break
              }
              code.push(lines[i])
              i += 1
            }
            blocks.push(h('pre', { key: nextKey('md-pre'), className: 'st-md-pre' },
              h('code', { key: nextKey('md-codeblock'), className: language ? `language-${language}` : undefined }, code.join('\n'))))
            continue
          }
          const heading = line.match(/^ {0,3}(#{1,6})[ \t]+(.*)$/)
          if (heading) {
            const level = heading[1].length
            const content = heading[2].replace(/[ \t]+#+[ \t]*$/, '').trim()
            blocks.push(h(`h${level}`, { key: nextKey(`md-h${level}`), className: `st-md-h st-md-h${level}` }, ...renderInline(content)))
            i += 1
            continue
          }
          if (/^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/.test(line)) {
            blocks.push(h('hr', { key: nextKey('md-hr'), className: 'st-md-hr' }))
            i += 1
            continue
          }
          if (/^ {0,3}>/.test(line)) {
            const quoted = []
            while (i < lines.length) {
              const quote = lines[i].match(/^ {0,3}> ?(.*)$/)
              if (!quote) break
              quoted.push(quote[1])
              i += 1
            }
            blocks.push(h('blockquote', { key: nextKey('md-blockquote'), className: 'st-md-blockquote' }, ...parseBlocks(quoted)))
            continue
          }
          const listMatch = line.match(listPattern)
          if (listMatch) {
            const baseIndent = listMatch[1].length
            const ordered = /^\d/.test(listMatch[2])
            const startNumber = ordered ? Number.parseInt(listMatch[2], 10) : 1
            const items = []
            let hasTasks = false
            while (i < lines.length) {
              const itemMatch = lines[i].match(listPattern)
              if (!itemMatch) break
              const indent = itemMatch[1].length
              if (indent !== baseIndent) break
              if (/^\d/.test(itemMatch[2]) !== ordered) break
              const marker = itemMatch[2]
              const contentIndent = indent + marker.length + itemMatch[3].length
              const itemLines = [itemMatch[4]]
              i += 1
              while (i < lines.length) {
                const next = lines[i]
                if (isBlank(next)) {
                  let j = i + 1
                  while (j < lines.length && isBlank(lines[j])) j += 1
                  if (j >= lines.length) {
                    i = j
                    break
                  }
                  const nextIndent = indentOf(lines[j])
                  const nextList = lines[j].match(listPattern)
                  if (nextList && nextIndent === baseIndent) {
                    i = j
                    break
                  }
                  if (nextIndent > baseIndent) {
                    itemLines.push('')
                    i += 1
                    continue
                  }
                  i = j
                  break
                }
                const nextIndent = indentOf(next)
                const nextList = next.match(listPattern)
                if (nextList && nextIndent === baseIndent) break
                if (nextIndent <= baseIndent) break
                itemLines.push(next.slice(Math.min(nextIndent, contentIndent)))
                i += 1
              }
              items.push(itemLines)
            }
            const itemNodes = items.map(itemLines => {
              let task = null
              let linesForItem = itemLines
              if (itemLines.length > 0) {
                const taskMatch = itemLines[0].match(/^\[([ xX])\][ \t]+(.*)$/)
                if (taskMatch) {
                  task = taskMatch[1].toLowerCase() === 'x'
                  hasTasks = true
                  linesForItem = [taskMatch[2], ...itemLines.slice(1)]
                }
              }
              const contentBlocks = parseBlocks(linesForItem)
              const firstBlock = contentBlocks[0]
              const content = firstBlock && firstBlock.type === 'p'
                ? [...elementChildren(firstBlock), ...contentBlocks.slice(1)]
                : contentBlocks
              return h('li', { key: nextKey('md-li'), className: task === null ? undefined : 'st-md-task' },
                task === null ? null : h('input', {
                  key: nextKey('md-task-box'),
                  type: 'checkbox',
                  checked: task,
                  readOnly: true,
                  'aria-label': task ? taskDoneLabel : taskOpenLabel,
                }),
                ...content)
            })
            blocks.push(h(ordered ? 'ol' : 'ul', {
              key: nextKey('md-list'),
              className: `st-md-list${hasTasks ? ' st-md-task-list' : ''}`,
              ...(ordered && startNumber > 1 ? { start: startNumber } : {}),
            }, ...itemNodes))
            continue
          }
          if (isTableStart(lines, i)) {
            const header = splitTableRow(lines[i])
            const alignments = splitTableRow(lines[i + 1]).map(cell => {
              const value = cell.trim()
              if (value.startsWith(':') && value.endsWith(':')) return 'center'
              if (value.endsWith(':')) return 'right'
              if (value.startsWith(':')) return 'left'
              return undefined
            })
            i += 2
            const rows = []
            while (i < lines.length && !isBlank(lines[i]) && lines[i].includes('|')) {
              const cells = splitTableRow(lines[i])
              while (cells.length < header.length) cells.push('')
              rows.push(cells.slice(0, header.length))
              i += 1
            }
            blocks.push(h('div', { key: nextKey('md-table-wrap'), className: 'st-md-table-wrap' },
              h('table', { key: nextKey('md-table'), className: 'st-md-table' },
                h('thead', { key: nextKey('md-thead') },
                  h('tr', { key: nextKey('md-tr') }, ...header.map((cell, index) => h('th', {
                    key: nextKey('md-th'),
                    style: alignments[index] ? { textAlign: alignments[index] } : undefined,
                  }, ...renderInline(cell))))),
                rows.length > 0
                  ? h('tbody', { key: nextKey('md-tbody') },
                      ...rows.map(row => h('tr', { key: nextKey('md-tr') }, ...row.map((cell, index) => h('td', {
                        key: nextKey('md-td'),
                        style: alignments[index] ? { textAlign: alignments[index] } : undefined,
                      }, ...renderInline(cell))))))
                  : null)))
            continue
          }
          const paragraph = []
          while (i < lines.length && !isBlank(lines[i]) && (paragraph.length === 0 || !isBlockStart(lines, i))) {
            paragraph.push(lines[i])
            i += 1
          }
          if (paragraph.length > 0) {
            blocks.push(h('p', { key: nextKey('md-p') }, ...renderInline(paragraph.join('\n'))))
          } else {
            i += 1
          }
        }
        return blocks
      }
      const lines = String(source ?? '').replace(/\r\n?/g, '\n').split('\n')
      return h('div', { key: nextKey('md-root'), className: 'st-md', role: 'article' }, ...parseBlocks(lines))
    }

    const NS = 'superteam.panel'
    const zh = {
      title: '超级团队配置面板',
      panelTitle: '超级团队',
      panelSubtitle: '项目指挥台',
      open: '超级团队配置',
      close: '关闭',
      refresh: '刷新',
      loading: '正在读取项目配置…',
      refreshing: '正在刷新…',
      loadingMore: '正在读取更多…',
      loadFailed: '项目配置读取失败，请检查错误并重试。',
      refreshFailedStale: '刷新失败，下面显示上次成功读取的配置。',
      error: '错误',
      notInitialized: '这个工作区还没有团队账本。',
      initHintSuperteam: '可以把当前会话初始化为本项目的长期 PM 指挥台，然后配置岗位与模型。',
      initHintOther: '当前会话不是「超级团队」预设。可以点下面的「快速创建团队」：系统会新建一个「超级团队」会话，并把它设为这个项目的长期 PM 指挥台。',
      quickCreateTeam: '快速创建团队',
      quickCreateTeamHint: '新建一个「超级团队」会话，并把该会话设为这个项目的长期 PM 指挥台。',
      creatingTeam: '正在创建团队…',
      createTeamFailed: '创建团队失败：',
      bind: '将当前会话设为 PM 指挥台',
      adopt: '接管为项目指挥台',
      adoptConfirm: '确认接管指挥台',
      adoptCancel: '取消接管',
      adoptHint: '当前项目已有主 PM 会话。确认后会把项目指挥台迁移到当前会话；有活跃任务时会被拒绝。',
      primary: '当前会话是项目主 PM 指挥台。',
      notPrimary: '当前会话不是这个项目的主 PM 指挥台。',
      readOnly: '只读',
      readOnlyHint: '只有项目主 PM 会话才能在这里修改岗位、模型和值班。',
      readOnlyAdoptHint: '请回到 PM 指挥台会话，或在「概况」里确认接管。',
      readOnlyNoAdoptHint: '请回到项目主 PM 会话，或使用「超级团队」预设的新会话。',
      hq: '项目指挥台',
      hqBadge: '主 PM 指挥台',
      unboundBadge: '待绑定',
      hqUnboundTitle: '尚未绑定项目指挥台',
      hqUnboundHint: '把这个「超级团队」会话设为该项目的长期 PM 指挥台，之后就在这里持续派活。',
      noHq: '未绑定',
      project: '项目',
      workspace: '工作区',
      goal: '项目目标',
      noGoal: '（未设置）',
      primaryPm: '主 PM 会话',
      currentSession: '当前会话',
      preset: '预设',
      roles: '岗位与员工',
      employees: '员工',
      employee: '员工',
      addEmployee: '新增员工',
      newEmployeeTitle: '新增员工',
      editEmployeeTitle: '编辑员工',
      employeeUid: '员工 UID',
      employeeUidAuto: '创建后自动分配',
      employeeUidHelp: 'UID 全局唯一且永不复用，改名或换岗位都不变。',
      employeeNameHelp: '姓名在团队内唯一（忽略大小写和首尾空格）。',
      employeeRoles: '所属岗位（可多选）',
      employeeRolesHelp: '同一员工可以跨岗位；流程步骤仍按岗位能力寻找员工。',
      employeeEnabled: '启用状态',
      employeeEnabledHelp: '启用后可以领取任务与开启直聊',
      employeePrimaryPmHelp: '主 PM 员工必须先选择其他主 PM 才能停用。',
      employeeNoRoles: '未分配岗位',
      employeeDisabled: '已停用',
      employeeCount: '名员工',
      noEmployees: '该岗位还没有员工。',
      employeeRosterHint: '岗位只代表能力与分组；员工才拥有 UID、姓名、职责、模型、唤醒、记忆、直聊和信箱。',
      employeeNameInUse: '这个员工姓名已经被使用，请换一个名字。',
      employeeRolesRequired: '请至少选择一个岗位。',
      employeeProfile: '员工档案',
      employeeMailbox: '信箱',
      employeeMailNeedsAck: '待确认',
      employeeMailAcked: '已处理',
      employeeMailboxEmpty: '没有邮件。',
      employeeUnreadMail: '条未读邮件',
      read: '已读',
      unread: '未读',
      role: '岗位',
      name: '名称',
      charter: '职责与边界',
      assignable: '可作为步骤执行',
      assignableShort: '可执行',
      nonAssignableShort: '不可执行',
      pmRole: 'PM',
      model: '模型',
      inheritModel: '继承 PM 模型',
      effort: '推理强度（可选）',
      edit: '编辑',
      addRole: '新增岗位',
      newRoleTitle: '新增岗位',
      editRoleTitle: '编辑岗位',
      roleIdLocked: '创建后不可修改',
      roleManageTitle: '岗位管理',
      roleManageHint: '岗位只是能力标签与分组；职责、模型、唤醒、记忆、直聊和信箱都在员工上配置。删除岗位前须先把持有它的员工改到其他岗位，并确保没有未交付任务引用它。',
      roleSaved: '岗位已保存。',
      rolePmExists: 'pm 岗位已存在，不能重复创建。',
      requiredRoleName: '请填写岗位名称。',
      save: '保存',
      saving: '保存中…',
      deleting: '正在删除…',
      binding: '正在绑定…',
      adopting: '正在接管…',
      applying: '正在应用…',
      removing: '正在取消…',
      cancel: '取消',
      roleId: '岗位 id',
      requiredRole: '请填写岗位 id、名称和职责，role id 只能用小写字母、数字、- 或 _。',
      invalidRoleId: '岗位 id 只能用小写字母开头，包含小写字母、数字、- 或 _。',
      requiredModel: '请选择一个模型，或勾选继承 PM 模型。',
      modelInherited: '继承 PM 模型',
      modelSet: '指定模型',
      saveHint: '模型只影响之后领取/启动的 worker；已经在运行的不变。model 必须是 DSH Models 中已配置可用的路由。',
      noRoles: '暂无岗位',
      teamIntro: '维护员工名册；员工可以跨岗位，岗位本身在「岗位」页签管理。',
      defaultFlow: '默认流程',
      tick: '长期值班',
      tickNone: '尚未开启长期值班',
      tickActive: '运行中',
      tickPaused: '已暂停',
      tickUnknown: '状态暂不可用',
      tickNext: '下次触发',
      tickEvery: '间隔（分钟）',
      tickUnit: '分钟',
      tickInterval: '检查间隔',
      tickSchedule: '调度',
      tickStart: '开启值班',
      tickResume: '恢复值班',
      tickUpdate: '更新间隔',
      tickEnable: '启用/更新值班',
      tickPause: '暂停',
      tickDisable: '取消值班',
      tickUnavailable: 'DSH 定时服务当前不可用。',
      tickHint: '值班只会在 DSH 运行时触发；没有待办时 PM 只做极简收尾。',
      minutesInvalid: '值班间隔必须是 1–10080 的整数。',
      tasks: '工单列表',
      taskQueue: '工单列表',
      pending: '待开始',
      active: '进行中',
      delivering: '正在交付',
      readyDelivery: '待交付',
      needsHuman: '待你决定',
      delivered: '已交付',
      noTasks: '暂无工单',
      noTasksHint: '在 PM 会话里派活后，工单会出现在这里。',
      taskSearchLabel: '搜索工单',
      taskSearchPlaceholder: '搜索工单标题、ID 或问题…',
      taskStatusFilterLabel: '按状态筛选',
      allStatuses: '全部状态',
      clearFilters: '清除筛选',
      visibleTasks: '显示',
      noMatchingTasks: '没有匹配的工单',
      noMatchingTasksHint: '换个关键词或清除筛选条件试试。',
      taskCurrentRole: '当前岗位',
      taskCurrentEmployee: '当前员工',
      priorityHigh: '高优先级',
      priorityLow: '低优先级',
      priorityNormal: '普通',
      retries: '重试',
      yes: '是',
      no: '否',
      sessionMissing: '无法确定当前会话。',
      operationError: '操作失败',
      titleNotApplied: '已保存，但会话标题未能更新；这不影响配置。',
      viewDetails: '查看详情',
      back: '返回岗位列表',
      backShort: '返回',
      overview: '概况',
      tabOverview: '概况',
      tabTeam: '员工',
      tabRoles: '岗位',
      tabRepos: '仓库',
      reposTitle: '仓库管理',
      reposHint: '项目根目录是共享账本区；成员 git 仓库放在项目根目录内。每张工单可属于一个或多个仓库，版本可聚合多个仓库的工单。',
      reposEmpty: '尚未注册成员仓库。',
      reposAdd: '添加仓库',
      reposId: '仓库 ID',
      reposName: '显示名称',
      reposPath: '相对路径',
      reposIntegrationCommand: '集成/回归命令（可选）',
      reposTimeout: '超时（毫秒）',
      reposEnabled: '启用',
      reposMain: '主仓库',
      reposRelease: '发版仓库',
      reposSetRelease: '设为发版仓库',
      reposSave: '保存仓库',
      reposCancel: '取消',
      reposEdit: '编辑',
      reposRemove: '删除',
      reposRemoveConfirm: '确认删除仓库',
      reposRequired: '请填写仓库 ID 和相对路径。',
      reposSaved: '仓库已保存。',
      reposRemoved: '仓库已删除。',
      reposReleaseSet: '已设为发版仓库。',
      reposAccessRead: '可读岗位',
      reposAccessWrite: '可写岗位',
      reposAccessHint: '写权限自动包含读权限；主 PM 对所有仓库默认只读，勾选「可写岗位」才可写。',
      reposAccessDefault: '未设限（沿用默认：所有可执行岗位可读写，主 PM 只读）',
      reposAccessReadLevel: '可读',
      reposAccessWriteLevel: '可写',
      reposAccessNoneLevel: '无权限',
      employeeRepoAccess: '仓库访问权限',
      tabWatch: '值班',
      tabTasks: '工单',
      ticketStatusSummary: '工单状态',
      iteration: '自主迭代',
      iterationOff: '未启用',
      iterationActive: '自主推进中',
      iterationPaused: '已暂停',
      iterationPausedHint: '暂停后新的版本任务不会被领取，正在跑的任务继续。',
      iterationPause: '暂停自主',
      iterationResume: '恢复自主',
      iterationNoPlan: '还没有版本计划。可以在「版本」页新建计划，或在 PM 对话里创建。',
      iterationCurrent: '当前版本',
      iterationQueue: '下一版',
      iterationProgress: '交付进度',
      iterationGate: '发版门禁',
      iterationGateNone: '尚未创建',
      iterationAwaitingApproval: '等待你批准发版',
      iterationNoNext: '没有排下一版',
      iterationNextRelease: '最早发版',
      iterationBudget: '本次授权已用 / 上限',
      iterationPolicy: '策略',
      tabVersions: '版本',
      versionsTitle: '版本发布',
      versionsIntro: '管理版本计划、工单类型与交付进度；版本只引用真实工单，激活不会创建或复制工单。',
      versionsEmpty: '暂无版本计划',
      versionsEmptyHint: '点击上方「新建版本」创建版本计划，或在 PM 对话里让 PM 创建，计划会显示在这里。',
      versionsLoading: '正在读取版本计划…',
      versionsRefresh: '刷新版本',
      versionsActionFailed: '版本操作失败：',
      versionApprove: '批准发版',
      versionApproving: '批准中…',
      versionApprovedNotice: '已记录发版批准；请回到 PM 对话完成发版报告。',
      versionTarget: '目标日期',
      versionNoTarget: '未设置',
      versionOrigin: '来源',
      versionOriginUser: '用户',
      versionItems: '版本项',
      versionItemsTitle: '需求与岗位',
      versionProgressLabel: '交付进度',
      versionGate: '发版门禁',
      versionGateTask: '门禁工单',
      versionApproval: '发版批准',
      versionReleasedAt: '发版时间',
      versionReleaseReport: '发版报告',
      versionReleasePath: '发布记录',
      versionApprovalNotRequired: '无需批准',
      versionApprovalNotRequested: '尚未请求',
      versionApprovalPending: '等待你批准',
      versionApprovalApproved: '已批准',
      versionApprovalRejected: '已拒绝',
      versionsListTitle: '版本列表',
      versionPlanSection: '版本计划',
      versionPlanCreate: '新建版本',
      versionPlanCreateTitle: '新建版本计划',
      versionPlanEdit: '编辑计划',
      versionPlanEditTitle: '编辑版本计划',
      versionPlanSave: '保存计划',
      versionPlanSaving: '正在保存计划…',
      versionPlanCancel: '取消',
      versionPlanLabel: '版本号',
      versionPlanLabelPlaceholder: '例如 v1.5（可选）',
      versionPlanTitleLabel: '版本标题',
      versionPlanTitlePlaceholder: '例如 支付体验优化',
      versionPlanObjective: '版本目标',
      versionPlanObjectivePlaceholder: '这个版本要解决什么问题？',
      versionPlanCriteria: '发版标准',
      versionPlanCriteriaPlaceholder: '满足哪些条件才算可发版？',
      versionPlanHint: '版本只引用真实工单；发版前（含已激活、验收中）都可以增删工单或修改计划。修改范围、目标、标准、标题或标签会让当前发版门禁作废并重新对账；只改目标日期不会重置门禁。',
      versionPlanReadOnly: '已发版或已取消的版本是终态，版本计划只读。',
      versionPlanWriteHint: '只有主 PM 可以修改版本计划。',
      versionPlanGateResetNotice: '版本计划已保存；原发版门禁已作废，并已按新计划重新对账。',
      versionPlanRequired: '请填写版本标题、版本目标和发版标准。',
      versionPlanSavedNotice: '版本计划已保存。',
      versionPlanCreatedNotice: '版本计划已创建。',
      versionItemCreatedNotice: '版本计划已创建。',
      versionItemAdd: '添加需求',
      versionItemEdit: '编辑',
      versionItemRemove: '移除',
      versionItemAddTitle: '添加需求',
      versionItemEditTitle: '编辑需求',
      versionFirstItemTitle: '首个需求',
      versionItemRequirement: '需求',
      versionItemSave: '保存需求',
      versionItemSaving: '正在保存需求…',
      versionItemRequired: '请填写需求标题，并至少选择一个负责岗位。',
      versionItemSavedNotice: '需求已保存到版本计划。',
      versionItemRemoveConfirmTitle: '移除这个需求？',
      versionItemRemoveConfirmText: '只从当前版本计划里移除该需求，不会删除已生成的工单。',
      versionItemRemoveNotice: '需求已从版本计划移除。',
      versionItemLastHint: '版本计划至少需要保留一个需求。',
      versionTicketPickerTitle: '加入工单',
      versionTicketPickerHint: '从真实工单里选择要放进这个版本的工单；需求、缺陷、任务都是工单。',
      versionTicketPickerEmpty: '没有可加入的工单。先在「工单」页新建工单。',
      versionTicketPickerSearch: '搜索待加入的工单…',
      versionTicketPickerAdd: '加入版本',
      versionTicketPickerSelected: '已选',
      versionTicketNoTickets: '还没有关联工单',
      versionTicketNoTicketsHint: '点击「加入工单」从工单列表里选择；激活前至少需要一张工单。',
      versionTicketAddedNotice: '工单已加入版本。',
      versionTicketRemovedNotice: '工单已移出版本，工单本身保留。',
      versionTicketRemove: '移出',
      versionTicketRemoveConfirmTitle: '移出这个工单？',
      versionTicketRemoveConfirmText: '只解除它与当前版本的关联，工单本身不会被删除或取消。',
      versionTicketColumnTicket: '工单',
      versionTicketColumnType: '类型',
      versionTicketColumnStatus: '状态',
      versionTicketColumnAssignee: '负责人',
      versionTicketColumnPriority: '优先级',
      versionTicketColumnActions: '操作',
      versionActivateEmptyHint: '版本还没有关联工单，至少加入一张工单后才能激活。',
      versionTicketFlow: '流程岗位',
      versionCollapse: '收起',
      versionItemTitle: '需求标题',
      versionItemTitlePlaceholder: '用一句话写清要做什么',
      versionItemObjective: '需求说明',
      versionItemObjectivePlaceholder: '补充背景、目标或范围（留空时使用标题）',
      versionItemAcceptance: '验收标准',
      versionItemAcceptancePlaceholder: '写清完成标准（留空使用默认标准）',
      versionItemAcceptanceDefault: '完成开发、测试与验收，并在工单里留下交付记录。',
      versionItemSteps: '负责岗位（制作流程）',
      versionItemStepsHint: '按工单流转顺序勾选；勾选顺序就是执行顺序，取消再勾选可以调整顺序。',
      versionItemStepsEmpty: '至少选择一个负责岗位。',
      versionItemNoTask: '待生成工单',
      versionItemAfterActivate: '激活后生成',
      versionItemTicket: '关联工单',
      versionItemStatus: '工单状态',
      versionItemRoles: '负责岗位（流程）',
      versionItemPriority: '优先级',
      versionItemActions: '操作',
      versionItemReadOnly: '只读',
      versionActivate: '激活版本',
      versionActivating: '正在激活…',
      versionActivateConfirmTitle: '激活这个版本？',
      versionActivateConfirmText: '激活后会按版本策略开始推进引用的工单；不会创建或复制工单。发版前仍可调整计划，改动范围或标准会重新生成发版门禁。',
      versionActivateConfirm: '确认激活',
      versionActivateNotice: '版本已激活，引用的工单开始按版本策略推进。',
      versionActivatePausedHint: '自主推进已暂停，先恢复自主再激活这个版本。',
      versionActivateCurrentHint: '当前版本结束后才能激活下一版。',
      versionActivateBudgetHint: '本次自主授权已用完，需要先更新授权。',
      versionCancelPlan: '取消计划',
      versionCancelPlanConfirmTitle: '取消这个版本计划？',
      versionCancelPlanConfirmText: '版本计划会标记为已取消，只解除与工单的关联并取消未完成的发版门禁；普通工单保留。',
      versionCancelPlanConfirm: '确认取消计划',
      versionCancelPlanNotice: '版本计划已取消。',
      versionCancelPlanReason: '在版本面板取消计划',
      versionCleanup: '清理记录',
      versionCleanupConfirmTitle: '清理这个已取消版本？',
      versionCleanupConfirmText: '版本列表中的这条记录会被移除，终态发版门禁工单会解除版本引用；完整版本快照会保留在审计事件里，但该记录不再出现在列表，无法恢复。',
      versionCleanupConfirm: '确认清理',
      versionCleanupNotice: '已取消版本记录已清理，审计快照已保留。',
      versionCleanupReason: '在版本面板清理已取消版本',
      versionConfirmCancel: '返回',
      versionSelectLabel: '选择要查看的版本',
      versionStatusColumn: '状态',
      versionTargetColumn: '目标日期',
      versionProgressColumn: '交付',
      versionApprovalColumn: '发版批准',
      versionJumpHint: '打开版本计划',
      versionCancelConfirmRequired: '请先确认操作。',
      iterationStatusPlanned: '已排期',
      iterationStatusActive: '进行中',
      iterationStatusVerifying: '发版验收中',
      iterationStatusReleaseReady: '待发版',
      iterationStatusReleased: '已发版',
      iterationStatusCancelled: '已取消',
      taskCancelled: '已取消',
      ticketType: '类型',
      ticketSeverity: '严重级',
      ticketLabels: '标签',
      ticketResolution: '关闭原因',
      ticketTypeFeature: '需求',
      ticketTypeBug: '缺陷',
      ticketTypeTask: '任务',
      ticketTypeResearch: '调研',
      ticketTypeChore: '杂项',
      ticketTypeEpic: '史诗',
      ticketCreate: '新建工单',
      ticketCreateTitle: '新建工单',
      ticketCreateSave: '创建工单',
      ticketCreating: '正在创建工单…',
      ticketCreatedNotice: '工单已创建。',
      ticketCreateRequired: '请填写工单标题、目标和验收标准。',
      ticketRepo: '所属仓库',
      ticketRepoHint: '选择主仓库；需要同时改多个仓库时可勾选额外仓库。版本可以聚合多个仓库的工单。',
      reposAdditional: '同时修改其他仓库',
      ticketTitleLabel: '工单标题',
      ticketTitlePlaceholder: '用一句话写清要做什么',
      ticketCreateObjectivePlaceholder: '要达成什么目标、为什么做',
      ticketCreateAcceptancePlaceholder: '可检查的完成标准',
      ticketReporter: '报告人',
      ticketAssignee: '负责人',
      ticketPrimaryAssignee: '主负责人',
      ticketCoAssignees: '共同负责人',
      ticketCoAssigneesHint: '主负责人由流程当前步骤自动决定；这里勾选的是共同负责岗位，标签会显示岗位及当前任职员工（多人用 / 分隔）。他们会一起出现在负责人列表、筛选和各自岗位名下工单里。',
      ticketCoAssigneesSaved: '共同负责人已保存。',
      ticketCoAssigneesSave: '保存共同负责人',
      ticketCoAssigneesNone: '暂无共同负责人',
      ticketWorkflow: '流程岗位',
      ticketWorkflowHint: '按执行顺序勾选；不勾选时使用该类型的默认流程。',
      ticketTypeManager: '工单类型',
      ticketTypeManagerHint: '类型决定新建工单的默认流程；已经被工单使用的类型不能删除。修改只影响之后新建的工单，已有工单的流程不变。',
      ticketTypeReadOnly: '当前是只读视图；只有主 PM 会话可以新增或修改工单类型。',
      ticketCustomizationHint: '可自定义：工单类型的名称、说明、颜色和默认流程；工单字段可新增自定义字段（文本、数字、日期、勾选、单选及选项颜色）。优先级、严重级、状态和流程执行岗位保持固定语义。',
      toneLabel: '颜色',
      toneNeutral: '灰色',
      toneAccent: '强调色',
      toneSuccess: '绿色',
      toneWarn: '橙色',
      toneError: '红色',
      toneIdle: '蓝灰色',
      toneTeal: '青色',
      toneViolet: '紫色',
      ticketTypeColor: '颜色',
      ticketTypeColorHint: '只保存主题色名，随浅色/深色主题自动适配。',
      ticketFieldOptionColors: '选项颜色',
      ticketFieldOptionColorsHint: '为单选选项指定颜色；不设置时使用中性色。',
      ticketTypeKey: '类型键',
      ticketTypeLabel: '显示名',
      ticketTypeDescription: '说明',
      ticketTypeSteps: '默认流程',
      ticketTypeStepsHint: '按执行顺序勾选岗位；新建该类型工单时默认使用。',
      ticketTypeSave: '保存类型',
      ticketTypeSaving: '正在保存类型…',
      ticketTypeDelete: '删除',
      ticketTypeEdit: '编辑',
      ticketTypeKeyLocked: '类型键创建后不可修改',
      ticketTypeSavedNotice: '工单类型已保存。',
      ticketTypeDeletedNotice: '工单类型已删除。',
      ticketTypesRequired: '请填写类型键和显示名，并至少选择一个流程岗位。',
      ticketTypeEmpty: '暂无工单类型',
      ticketTypeAdd: '新建类型',
      ticketAssignedFilterLabel: '按负责人筛选',
      ticketAllAssignees: '全部负责人',
      ticketReporterFilterLabel: '按报告人筛选',
      ticketStepAssignees: '步骤员工指派（可选）',
      ticketStepAssigneeHelp: '每一步可以指定一名持有该岗位的员工；留空表示同岗位任意启用员工都可领取。',
      ticketStepUnassigned: '不指定，同岗位员工都可领取',
      ticketAssigneeEmployeeFilterLabel: '按负责人（员工）筛选',
      ticketReporterEmployeeFilterLabel: '按报告人（员工）筛选',
      ticketAllAssigneeEmployees: '全部负责人员工',
      ticketAllReporterEmployees: '全部报告人员工',
      ticketAllReporters: '全部报告人',
      ticketMyTickets: '名下工单',
      ticketReportedTickets: '提交的工单',
      ticketNoAssigned: '名下暂无工单',
      ticketNoReported: '暂无提交的工单',
      expandDetails: '展开详情',
      collapseDetails: '收起详情',
      ticketDetailsSummary: '工单详情摘要',
      ticketCreatedAt: '创建时间',
      ticketUpdatedAt: '更新时间',
      ticketDeliveredAt: '交付时间',
      ticketDependencies: '依赖工单',
      ticketSeverityBlocker: '阻塞',
      ticketSeverityCritical: '严重',
      ticketSeverityMajor: '重要',
      ticketSeverityMinor: '次要',
      ticketSeverityTrivial: '轻微',
      ticketResolutionCompleted: '已完成',
      ticketResolutionDuplicate: '重复',
      ticketResolutionWontfix: '不修复',
      ticketResolutionObsolete: '已过期',
      ticketResolutionCancelled: '已取消',
      ticketDetailTitle: '工单详情',
      ticketOpen: '详情',
      ticketLoading: '正在读取工单详情…',
      ticketObjective: '目标',
      ticketAcceptance: '验收标准',
      ticketRelations: '关联',
      ticketBlockedBy: '阻塞依赖',
      ticketParent: '父工单',
      ticketVersion: '所属版本',
      ticketPriority: '优先级',
      ticketActivity: '评论与活动',
      ticketNoActivity: '暂无评论或活动',
      ticketComment: '评论',
      ticketCommentPlaceholder: '写一条评论…',
      ticketSendComment: '发表评论',
      ticketCommenting: '发送中…',
      ticketCommentAdded: '评论已添加',
      ticketReadOnlyNote: '只读视图。发表评论请在主 PM 会话中操作。',
      ticketTypeFilterLabel: '按类型筛选',
      ticketLabelFilterLabel: '按标签筛选',
      ticketAllTypes: '全部类型',
      ticketAllLabels: '全部标签',
      taskLayoutLabel: '任务视图方式',
      taskLayoutList: '列表',
      taskLayoutBoard: '看板',
      savedViews: '已保存视图',
      savedViewsPlaceholder: '选择已保存视图…',
      savedViewsEmpty: '暂无保存视图',
      viewNameLabel: '视图名称',
      viewNamePlaceholder: '视图名称，如：待验收缺陷',
      saveView: '保存视图',
      savingView: '保存中…',
      deleteView: '删除视图',
      viewSaved: '视图已保存',
      viewDeleted: '视图已删除',
      viewNameRequired: '请先填写视图名称',
      boardColumnEmpty: '暂无工单',
      viewActionFailed: '视图操作失败：',
      hostRestartRequired: '正在运行的 Host 插件代码尚未更新：标签/严重级等字段、工单详情、评论与保存视图暂不可用。请重启 DSH 后再打开；账本数据不受影响。',
      ticketMoveLabel: '移动工单',
      ticketMovePlaceholder: '移动到…',
      ticketMoveTo: '移动到',
      ticketMoveHint: '拖动卡片到目标列，或使用下方菜单移动。',
      ticketMoveCloseTitle: '关闭工单',
      ticketMoveCloseHint: '关闭后任务会停止推进，并记录关闭原因；前置工单关闭不会解除依赖。',
      ticketMovePickReason: '选择关闭原因…',
      ticketMoveReason: '关闭原因',
      ticketMoveEscalateTitle: '升级为待决定',
      ticketMoveEscalateHint: '写下需要用户决定的问题；任务会进入「待你决定」。',
      ticketMoveQuestion: '问题',
      ticketMoveQuestionPlaceholder: '需要用户决定什么？',
      ticketMoveQuestionRequired: '请填写问题。',
      ticketMoveOptions: '选项（每行一个，可选）',
      ticketMoveOptionsPlaceholder: '例如：正式语气、轻松语气（每行一个）',
      ticketMoveResumeTitle: '回答并继续',
      ticketMoveResumeHint: '提交回答后，任务会回到下一步继续推进。',
      ticketMoveResumeQuestion: '待决定问题',
      ticketMoveAnswer: '回答',
      ticketMoveAnswerPlaceholder: '写下你的决定或回答…',
      ticketMoveAnswerRequired: '请填写回答。',
      ticketMoveSubmitClose: '关闭工单',
      ticketMoveSubmitEscalate: '提交问题',
      ticketMoveSubmitResume: '提交回答',
      ticketMoveBusy: '处理中…',
      ticketClosedNotice: '工单已关闭。',
      ticketEscalatedNotice: '已提交问题，工单进入待你决定。',
      ticketResumedNotice: '回答已提交，任务继续推进。',
      ticketResumedDeliveryNotice: '回答已提交，任务进入待交付。',
      ticketReopenedNotice: '工单已重新打开。',
      ticketReopenedToHumanNotice: '工单已重新打开，并恢复为待你决定。',
      ticketMoveInvalid: '该工单不能直接移动到这一列；请使用卡片下方的移动菜单，或按团队流程推进。',
      ticketMoveFailed: '移动工单失败：',
      moveViewUp: '上移',
      moveViewDown: '下移',
      viewMoved: '视图顺序已更新。',
      ticketFields: '自定义字段',
      ticketFieldManagerHint: '字段定义在项目中共享。保存后可在此填写或修改字段值；只有待开始或待你决定的普通任务可编辑，全局页只读。',
      ticketFieldNone: '尚未定义自定义字段。',
      ticketFieldKey: '字段键',
      ticketFieldKeyPlaceholder: '小写字母开头，如 customer_tier',
      ticketFieldKeyLocked: '字段键创建后不可修改。',
      ticketFieldLabel: '显示名称',
      ticketFieldLabelPlaceholder: '例如：客户层级',
      ticketFieldType: '类型',
      ticketFieldTypeText: '文本',
      ticketFieldTypeNumber: '数字',
      ticketFieldTypeDate: '日期',
      ticketFieldTypeCheckbox: '勾选',
      ticketFieldTypeSelect: '单选',
      ticketFieldOptions: '选项（每行一个）',
      ticketFieldOptionsPlaceholder: '仅单选字段需要，例如：A 级、B 级',
      ticketFieldDescription: '说明（可选）',
      ticketFieldDescriptionPlaceholder: '给 PM 或用户看的填写提示',
      ticketFieldSave: '保存字段',
      ticketFieldSaving: '保存中…',
      ticketFieldEdit: '编辑',
      ticketFieldDelete: '删除',
      ticketFieldCancelEdit: '取消编辑',
      ticketFieldSaved: '字段定义已保存。',
      ticketFieldDeleted: '字段定义已删除。',
      ticketFieldActionFailed: '字段操作失败：',
      ticketFieldKeyRequired: '请填写字段键。',
      ticketFieldLabelRequired: '请填写显示名称。',
      ticketFieldOptionsRequired: '单选字段至少需要一个选项。',
      ticketFieldValuesHint: '只有待开始或待你决定的普通任务可编辑字段值；留空表示不设置该字段。',
      ticketFieldSelectUnset: '未选择',
      ticketFieldYes: '是',
      ticketFieldNo: '否',
      ticketFieldSaveValues: '保存字段值',
      ticketFieldSavingValues: '保存中…',
      ticketFieldValuesSaved: '自定义字段值已保存。',
      ticketFieldUnset: '未填写',
      ticketFieldFilters: '自定义字段筛选',
      ticketFieldFilterAll: '全部',
      ticketFieldFilterTextPlaceholder: '包含文字…',
      sharedViews: '跨项目共享视图',
      sharedViewsPlaceholder: '选择共享视图…',
      sharedViewsEmpty: '暂无共享视图',
      shareView: '共享当前视图',
      sharingView: '共享中…',
      removeSharedView: '移除共享',
      removingSharedView: '移除中…',
      sharedViewPublished: '视图已共享到当前 profile，可在其他项目只读应用。',
      sharedViewUpdated: '共享视图已更新。',
      sharedViewRemoved: '共享视图已移除。',
      sharedViewActionFailed: '共享视图操作失败：',
      sharedViewRemoveOwnOnly: '仅发起项目可移除该共享视图。',
      records: '工作记录',
      memory: '长期记忆',
      activity: '活动摘要',
      activityWorking: '工作中',
      activityWaiting: '等待中',
      activityIdle: '暂无活动',
      taskCount: '工单总数',
      openTaskCount: '未完成任务',
      currentWork: '当前工作',
      recentWork: '最近任务',
      focus: '当前焦点',
      noFocus: '暂无待处理任务',
      noActivity: '暂无活动记录',
      lastActivity: '最近活动',
      detailLoading: '正在读取岗位详情…',
      detailLoadFailed: '岗位详情读取失败，请检查错误并重试。',
      noRecords: '暂无工作记录',
      noMemory: '暂无长期记忆',
      loadMore: '读取更多',
      noMore: '已加载全部',
      memoryChars: '记忆长度',
      memoryNeedsCompaction: '记忆需压缩',
      evidence: '证据',
      risks: '风险/后续',
      outcomeDone: '通过',
      outcomeChanges: '需修改',
      outcomeBlocked: '阻塞',
      outcomeRetry: '重试',
      outcomeDelivered: '已交付',
      dangerZone: '危险操作',
      deleteRole: '删除岗位',
      deleteRoleConfirm: '确认删除岗位',
      deleteRoleWarning: '删除后岗位配置会从项目管理中移除；持有该岗位的员工必须先把岗位改到别处，未交付任务也不能再引用它。员工的记忆、直聊和工作历史保留。',
      deleteRoleKeepHistory: '记忆与历史将保留',
      deleteRoleCancel: '取消删除',
      deleteRoleConfirmButton: '确认删除',
      deleteRolePmProtected: '项目经理岗位受保护，不能删除。',
      deleteRoleReadOnly: '只有主 PM 会话可以删除岗位。',
      roleDeleted: '岗位已删除。员工、记忆与工作历史已保留。',
      navTitle: '超级团队',
      homeTitle: '超级团队',
      homeSubtitle: '项目列表与基本信息 · 详细操作在 PM 面板',
      homeReadOnlyNote: '这里只展示各项目基本信息。岗位、模型、值班、工单与版本发布等详细操作，请打开对应项目的 PM 面板完成。',
      homeLoading: '正在读取团队项目…',
      homeTeamLoading: '正在读取项目团队数据…',
      homeListFailed: '团队项目列表读取失败，请检查错误并重试。',
      homeTeamLoadFailed: '项目团队数据读取失败，请检查错误并重试。',
      homeRefreshFailed: '刷新失败，下面显示上次成功读取的内容。',
      homePartialErrors: '无法读取的工作区：',
      homeUnavailableTitle: '团队项目暂时无法读取',
      homeProjects: '团队项目',
      homeNoTeams: '还没有超级团队项目',
      homeNoTeamsText: '在一个工作区里新建「超级团队」会话，让 PM 建立项目指挥台后，项目就会出现在这里。',
      homeSelected: '当前项目',
      homeOpenPm: '打开 PM 面板',
      homeOpenPmFailed: '无法打开 PM 面板；请打开对应项目的 PM 会话后重试。',
      homeOpenPmHint: '将进入该项目的 PM 会话，并自动展开「超级团队配置」面板。',
      homeOpenPmDisabledHint: '该项目尚未绑定主 PM 会话，无法打开 PM 面板。',
      homeUpdatedAt: '最近更新',
      homeBasicInfo: '项目基本信息',
      homePmLive: '主 PM 在线',
      homePmNotLive: '主 PM 未在线',
      homePmMissing: '尚未绑定主 PM',
      homeRolesIntro: '按岗位分组查看员工；同一员工可以跨岗位。修改请回到项目主 PM 会话。',
      homeRetry: '重试',
      modelsLoading: '正在读取可选模型…',
      chooseModel: '请选择模型',
      modelsUnavailable: '当前无法读取 DSH 的模型列表；可以选择继承 PM 模型，或稍后重试。',
      modelsEmpty: 'DSH 中还没有可用的模型路由。请先在「设置 → 模型」中配置，或选择继承 PM 模型。',
      modelsRefresh: '刷新可选模型',
      modelsPartialFailed: '部分模型提供方读取失败：',
      modelCurrentUnavailable: '当前配置（模型不可用）',
      effortDefault: '模型默认',
      effortCurrentUnavailable: '当前配置（该推理强度不可用）',
      currentConfigPending: '当前配置（待核对）',
      tabTemplates: '模板',
      tabTools: '工具',
      tabDocuments: '文档',
      tabMailbox: '信箱',
      documentsIntro: '每位员工有自己的文档库：文档和文件夹必须挂在具体员工名下，员工只能管理自己的内容；文档默认私有，可只读分享给其他员工。这里可以用目录树按员工和文件夹浏览，其他会话只读查看。',
      documentsReadOnlyReturn: '文档页只读；员工文档、文件夹和分享只在主 PM 面板修改。',
      documentsRefresh: '刷新文档',
      documentsLoading: '正在读取文档…',
      documentsActionFailed: '文档操作失败：',
      documentsOwner: '所属员工',
      documentsAllOwners: '全部员工',
      documentsOwnerHint: '文档和文件夹必须归属某位员工；新建时可选择归属，创建后归属不可更改。',
      documentsTreeTitle: '目录',
      documentsTreeHelp: '点击员工或文件夹筛选，选中文件夹时包含其子文件夹下的文档；展开节点查看文档标题，点击标题在右侧直接阅读正文。',
      documentsTreeExpand: '展开',
      documentsTreeCollapse: '折叠',
      documentsFolder: '当前文件夹',
      documentsRoot: '根目录',
      documentsNewFolder: '新建文件夹',
      documentsEditFolder: '重命名 / 移动',
      documentsDeleteFolder: '删除文件夹',
      documentsNewDocument: '新建文档',
      documentsListTitle: '文档列表',
      documentsNoDocuments: '当前文件夹没有文档。',
      documentsSharedWith: '共享给',
      documentsSharedNone: '未共享',
      documentsChars: '字符',
      documentsView: '查看',
      documentsClose: '返回列表',
      documentsEdit: '编辑',
      documentsShare: '共享',
      documentsDelete: '删除',
      documentsContentEmpty: '（空文档）',
      markdownTaskDone: '已完成',
      markdownTaskOpen: '未完成',
      documentsTitle: '标题',
      documentsContent: '正文',
      documentsContentHelp: '支持 Markdown（标题、列表、待办、代码块、表格等）；正文上限 120000 字符；文档正文不会放进信箱邮件。',
      documentsFolderName: '文件夹名称',
      documentsFolderParent: '上级文件夹',
      documentsSaveDocument: '保存文档',
      documentsSaveFolder: '保存文件夹',
      documentsShareTitle: '共享文档',
      documentsShareHelp: '勾选可以只读查看这份文档的员工；所有者仍是所属员工。分享或更新会进入对方统一信箱。',
      documentsShareSave: '保存共享',
      documentsDeleteConfirmTitle: '删除这份文档？',
      documentsDeleteConfirmText: '文档和共享列表会被删除，无法恢复。',
      documentsDeleteFolderConfirmTitle: '删除这个文件夹？',
      documentsDeleteFolderConfirmText: '只有空文件夹可以删除；请先移走或删除里面的文档和子文件夹。',
      documentsDeleteConfirm: '确认删除',
      documentsDeletedNotice: '文档已删除。',
      documentsFolderDeletedNotice: '文件夹已删除。',
      documentsSavedNotice: '文档已保存。',
      documentsFolderSavedNotice: '文件夹已保存。',
      documentsSharedNotice: '共享设置已保存。',
      documentsFormTitleNew: '新建文档',
      documentsFormTitleEdit: '编辑文档',
      documentsFolderTitleNew: '新建文件夹',
      documentsFolderTitleEdit: '重命名 / 移动文件夹',
      documentsDetailTitle: '文档详情',
      mailboxIntro: '查看每位员工的统一信箱：用户留言、入职信、工具通知和文档共享通知。可按员工和状态筛选；这里只读查看，不会改变员工的已读或确认状态。',
      mailboxEmployee: '员工',
      mailboxStatus: '状态',
      mailboxAllEmployees: '全部员工',
      mailboxStatusAll: '全部',
      mailboxMessages: '封邮件',
      mailboxEmpty: '没有符合条件的邮件。',
      mailboxLoading: '正在读取信箱…',
      mailboxRefresh: '刷新信箱',
      mailboxActionFailed: '读取信箱失败：',
      mailboxType: '类型',
      mailboxSource: '来源',
      mailboxWakePolicy: '唤醒策略',
      mailboxResource: '关联资源',
      mailboxExpand: '展开邮件',
      mailboxCollapse: '收起邮件',
      mailboxBody: '正文',
      mailboxDetails: '邮件详情',
      mailboxPayload: '附加数据',
      mailboxPreviewHint: '展开查看完整内容',
      toolsIntro: '员工共享工具：工具分脚本（script）和流水线（pipeline）两类，流水线步骤可调用脚本或其他已发布流水线。员工只能看到并调用已发布且已授权给本人的工具；员工可提交草稿，只有你可以审核、编辑、发布、启停和按员工授权。',
      toolsKind: '类型',
      toolsKindScript: '脚本',
      toolsKindPipeline: '流水线',
      toolsKindHelp: '脚本：单文件 Node 脚本；流水线：按顺序调用其他已发布工具，步骤可以套脚本或流水线（最多 5 层嵌套、8 个步骤）。',
      toolsSteps: '流水线步骤',
      toolsAddStep: '添加步骤',
      toolsRemoveStep: '移除',
      toolsStepTool: '工具',
      toolsStepToolPlaceholder: '选择已发布工具',
      toolsStepInput: '输入模板（JSON，可用 {{input.x}} / {{steps.0.summary}}）',
      toolsStepsHint: '最多 8 步；步骤输入模板中的字符串可用 {{input.字段}}、{{steps.0.summary}}、{{steps.0.data.字段}}、{{steps.0.artifacts.0}}。整个字符串只有一个占位符时保留原类型，嵌入文本时按字符串/JSON 拼接。',
      toolsStepsNeedTools: '还没有已发布工具；先发布脚本工具后才能创建流水线。',
      toolsReadOnly: '只有主 PM 会话可以查看和管理共享工具。',
      toolsReadOnlyReturn: '当前不是项目主 PM 会话：可以只读查看工具、源码、授权和运行记录；上传、编辑、发布、启停和授权请在主 PM 会话完成。',
      toolsReadOnlySession: '主 PM 会话：',
      toolsReadOnlyNoPrimary: '项目尚未绑定主 PM 会话；请先在项目主 PM 会话里打开面板。',
      toolsLoading: '正在读取工具…',
      toolsRefresh: '刷新工具',
      toolsUpload: '上传工具',
      toolsDrafts: '待审核草稿',
      toolsDraftsEmpty: '没有待审核草稿。',
      toolsPublished: '已发布工具',
      toolsNone: '还没有已发布工具。你可以上传一个，或让员工用 superteam_tools 提交草稿。',
      toolsRuns: '运行记录',
      toolsNoRuns: '还没有工具运行记录。',
      toolsNewTitle: '上传 / 新建工具草稿',
      toolsEditTitle: '编辑工具草稿',
      toolsToolId: '工具 id',
      toolsToolIdHelp: '小写字母开头，可含数字、_、-；建议发布前定好，避免改名造成混乱。',
      toolsName: '名称',
      toolsDescription: '说明（员工会看到）',
      toolsRisk: '风险级别',
      toolsRiskRead: '只读',
      toolsRiskWrite: '可写入',
      toolsTimeout: '超时（毫秒）',
      toolsInputSchema: '输入 JSON Schema',
      toolsSource: 'Node 脚本源码（单文件 ESM）',
      toolsChooseFile: '从文件读取源码',
      toolsScriptHint: '脚本从 stdin 读取 {"input": {...}, "context": {...}}，向 stdout 打印 {"summary": "...", "data": ..., "artifacts": [...]}；只能使用 Node 内置模块，单次输出不超过 64KB。',
      toolsSaveDraft: '保存草稿',
      toolsDraftBy: '提交人',
      toolsHasPublished: '已有已发布版本；发布后将替换为新版本。',
      toolsPublish: '发布',
      toolsPublishConfirm: '确认发布',
      toolsPublishWarn: '发布后，现有员工授权会立即作用于新版本。请确认源码、说明与输入 schema 都已经审核。',
      toolsEditDraft: '编辑草稿',
      toolsDeleteDraft: '删除草稿',
      toolsDeleteConfirm: '确认删除草稿',
      toolsDeleteWarn: '删除草稿不可恢复；已发布版本不受影响。',
      toolsVersionLabel: '版本',
      toolsStatusPublished: '已发布',
      toolsStatusDisabled: '已禁用',
      toolsDisable: '禁用',
      toolsEnable: '启用',
      toolsGrants: '授权员工',
      toolsGrantsHelp: '勾选即保存；只有被授权的员工可以调用。新员工作用时立即生效，取消勾选立即收回。',
      toolsNoGrants: '尚未授权任何员工。',
      toolsViewSource: '查看源码',
      toolsViewSchema: '查看输入 schema',
      toolsRunSucceeded: '成功',
      toolsRunFailed: '失败',
      toolsRunDenied: '已拒绝',
      toolsRunTimeout: '超时',
      toolsRunSummary: '摘要',
      toolsRunError: '错误',
      toolsCaller: '调用者',
      toolsDuration: '耗时',
      toolsRunArtifacts: '产物',
      toolsRunOutput: '输出预览',
      toolsSavedNotice: '工具草稿已保存。',
      toolsPublishedNotice: '工具已发布。',
      toolsEnabledNotice: '工具已启用。',
      toolsDisabledNotice: '工具已禁用。',
      toolsDeletedNotice: '工具草稿已删除。',
      toolsGrantsSavedNotice: '工具授权已更新。',
      toolsInvalidToolId: '工具 id 需为小写字母开头，仅含小写字母、数字、_ 或 -。',
      toolsMissingFields: '请填写工具 id、名称和说明。',
      toolsInvalidSchema: '输入 schema 必须是有效的 JSON 对象。',
      toolsInvalidSteps: '至少需要一个步骤；每个步骤需要选择工具，并填写有效的 JSON 对象作为输入模板。',
      toolsSourceRequired: '请填写或读取 Node 脚本源码。',
      toolsActionFailed: '工具操作失败：',
      templatesTitle: '团队模板',
      templatesEmpty: '暂无模板',
      templatesIntro: '模板只决定岗位编制、职责和默认流程，不会新增 DSH 预设。套用后项目配置独立演化，之后改模板不会回写已套用的项目。',
      templatesLoading: '正在读取团队模板…',
      templatesLoadFailed: '团队模板读取失败，请检查错误并重试。',
      templatesCustomError: '自定义模板库读取失败：',
      templatesRefresh: '刷新模板',
      templateBuiltin: '内置',
      templateCustom: '自定义',
      templatePreview: '预览',
      templateReviewApply: '预览并套用',
      templateDuplicate: '复制为自定义',
      templateSaveCurrent: '从当前团队新建模板',
      templateEditorNewTitle: '新建自定义模板',
      templateEditorEditTitle: '编辑自定义模板',
      templateEditorIntro: '编辑模板名称、岗位职责和默认流程。保存只改模板库，不改 DSH 预设，也不会回写已经套用的项目。',
      templateName: '模板名称',
      templateDescription: '模板说明（可选）',
      templateNameRequired: '请填写模板名称。',
      templateSaved: '模板已保存。',
      templateDeleted: '模板已删除。',
      templateApplied: '模板已套用，岗位配置已更新。',
      templateCopySuffix: '副本',
      templateDelete: '删除模板',
      templateDeleteConfirm: '确认删除模板',
      templateDeleteWarning: '删除后这个自定义模板会从模板库移除；已套用的项目配置、员工记忆和任务历史不受影响。',
      templateDeleteConfirmButton: '确认删除',
      templateDeleteCancel: '取消删除',
      templateChooseFirst: '先选择团队模板',
      templateCurrentTeamSuffix: '团队',
      templateRoleDuplicate: '模板中已有这个岗位 id，请换一个。',
      backToTemplates: '返回模板列表',
      backToBind: '返回绑定',
      roleChat: '找 TA 聊聊',
      roleChatOpening: '正在打开直聊…',
      roleChatOpenFailed: '无法打开员工直聊：',
      roleChatUiUnavailable: 'DSH 当前无法创建或打开会话，员工直聊不可用。',
      roleChatMissingWorkspace: '无法确定项目工作区，不能创建员工直聊。',
      roleChatBusyTitle: '对方正在工作',
      roleChatBusyPrefix: '正在工作，暂时不能直接聊天。',
      roleChatBusySeat: '（员工自主执行中）',
      roleChatStartedAt: '开始于',
      roleChatBusyHint: '可以留言，不会打断当前步骤；留言会以即时邮件进入统一信箱。员工空闲且开启自主唤醒时，Host 会先唤醒处理；否则之后打开直聊时会读到并回应。强制拉会会中断当前工作、先把账本里的 active 步骤停下来，再打开直聊。',
      roleMessageLabel: '给 TA 的留言',
      roleMessagePlaceholder: '写下你希望员工从信箱看到的话…',
      roleMessageHelp: '留言作为即时邮件进入统一信箱，不会打断运行中的 worker，也不会自动写进员工记忆；员工处理并确认时，只有主动填写 memory_note 才会记下。',
      roleMessageSend: '留言',
      roleMessageEmpty: '请先写下留言内容。',
      roleMessageLeft: '留言已保存为即时邮件。员工空闲且开启自主唤醒时会被唤醒处理，否则之后打开直聊时会读到并回应。',
      roleForceMeeting: '强制拉他开会',
      roleForceStarted: '已中断当前工作，正在打开直聊。',
      roleForceConfirmTitle: '确认强制拉会？',
      roleForceConfirmText: '这会立即中止正在执行的 worker；当前步骤不会算完成，任务会停下来等你决定重试或取消。已经写了一半的文件不会自动撤销。会后请回 PM 指挥台用 superteam_resume 重试或暂停。',
      roleForceConfirmButton: '确认强制拉会',
      roleForceWorking: '正在中断并拉会…',
      roleWorkNoticeTitle: '该岗位正在工作',
      roleWorkBannerPm: '这个岗位正在后台执行任务（PM 派出的子代理）。你现在打开的是员工直聊席位，不是实时 worker；可以直接聊，消息不会实时送达或打断它。要立即打断它并找岗位本人，请点下面的「强制拉他开会」。',
      roleWorkBlockedText: '该岗位的员工自主席位正在执行任务，直接输入已暂停，避免插话打断。请改用留言（作为即时邮件进入统一信箱；员工空闲且开启自主唤醒时会先处理），或强制拉会中断当前步骤。',
      roleWorkCurrent: '当前任务',
      roleWorkStepLabel: '步骤',
      roleWorkLeaveNotice: '留言已保存为即时邮件；当前步骤不会被打断，员工之后会从统一信箱读到。',
      roleWorkForcedNotice: '已中断当前工作，任务已停下等待处理；会后请在 PM 指挥台用 superteam_resume 重试或暂停。',
      meetingButton: '拉会',
      meetingTitle: '拉多个岗位开会',
      meetingHint: '由 PM 主持。每个参会岗位会派一个临时代表，只依据自己的职责、长期记忆和近期工作记录发言；默认不打断在岗工作。',
      meetingTopicLabel: '会议主题 / 要讨论的问题',
      meetingTopicPlaceholder: '例如：第一阶段数值平衡还缺什么？下一步优先做什么？',
      meetingRolesLabel: '选择参会员工（2–5 名）',
      meetingRolesHelp: '最多 5 名员工；每名员工只看到自己的记忆和记录。',
      meetingSelected: '已选',
      meetingMinRoles: '至少选择 2 个岗位。',
      meetingMaxRoles: '最多选择 5 个岗位。',
      meetingTopicRequired: '请先填写会议主题或问题。',
      meetingInterruptLabel: '强制中断在岗岗位后参会',
      meetingInterruptHelp: '被选中且正在工作的岗位，其当前步骤会被中断、任务转 needs_human；半截文件不会自动回滚。会后请在 PM 指挥台用 superteam_resume 重试或暂停。',
      meetingStart: '开始会议',
      meetingStartInterrupt: '确认中断并开会',
      meetingRunning: '正在请各岗位代表发言…',
      meetingRunningHint: '每个岗位会基于自己的长期记忆和近期记录回答；这可能需要一两分钟。',
      meetingResultTitle: '会议发言已收集',
      meetingResultHint: '下面是各岗位代表的原始发言。',
      meetingPmNotified: '已把发言交给 PM 整理会议纪要，整理结果会出现在 PM 指挥台。',
      meetingPmNotNotified: '发言已收集，但没能通知 PM 整理纪要；可以稍后在 PM 指挥台手动查看。',
      meetingOpenPm: '打开 PM 指挥台',
      meetingInterrupted: '已中断在岗岗位',
      meetingInterruptSkipped: '未在岗、无需中断',
      meetingRecord: '会议记录已保存',
      meetingFailedSpeech: '发言失败',
      meetingWorkingTag: '在岗',
      meetingNoRoles: '当前项目没有足够的可参会员工（至少需要 2 名）。',
      meetingError: '会议未能召开：',
      meetingRolePrivateNote: '只带自己的记忆和记录',
      roleReset: '重置上下文&整理记忆',
      roleResetHint: '先让该员工（主 PM 也是员工）整理长期记忆，再新建空白会话并归档旧会话',
      roleResetConfirmTitle: '重置员工会话上下文并整理记忆？',
      roleResetConfirmText: '会先让该员工完整读取并整理自己的长期记忆，再把整理后的全文写回。确认写回后才会新建一个空白会话并改绑到该员工（主 PM 则迁移 PM 指挥台）；旧会话归档保留（不删除），长期记忆、工作记录和信箱都保留。PM 有进行中或交付中的任务时不能重置。',
      roleResetConfirm: '确认整理并重置',
      roleResetPending: '正在整理记忆并重置…',
      roleResetFailed: '重置上下文并整理记忆失败：',
      roleResetDone: '长期记忆已整理，已切换到新的空白会话。',
      roleResetArchiveFailed: '已切换会话，但旧会话归档失败，仍保留在会话列表中。',
      roleStats: '工作统计',
      roleStatsHint: '统计包含该岗位的任务步骤会话和员工直聊会话（含已归档或已重置的历史会话）；Token 来自 DSH 会话日志中的模型上报用量，不是账单。',
      roleWorkTime: '累计工作时长',
      roleWorkSteps: '完成 / 尝试步骤',
      roleModelCalls: '模型调用',
      roleToolCalls: '工具调用',
      roleSessions: '统计会话数',
      roleTokenTotal: 'Token 消耗（累计）',
      usageLoadingNotice: '面板已加载；Token 用量正在后台统计，完成后会自动更新。',
      roleTokenInput: '输入（未缓存）',
      roleTokenOutput: '输出',
      roleTokenCacheRead: '缓存命中',
      roleTokenCacheWrite: '缓存写入',
      roleStatsUnavailable: 'Token 统计暂不可用',
      durationHours: '小时',
      durationMinutes: '分钟',
      durationSeconds: '秒',
      roleCodename: '姓名 / 代号（可选）',
      roleCodenamePlaceholder: '留空则自动生成，例如 青禾',
      roleCodenameHelp: '项目内唯一，用作直聊标题和展示；不改变岗位 id、职能名和任务流程。留空会自动生成新代号。',
      roleWakeEnabled: '允许自主唤醒 / 领活',
      roleWakeEvery: '检查间隔（分钟）',
      roleWakeEveryUnit: '分钟（5–1440；事件优先，间隔只做冷却/补漏）',
      roleWakeHelp: '默认关闭。只有轮到这个员工且有可执行步骤时 Host 才会唤醒，空转不调用模型；保存时会自动创建缺失的员工直聊席位。模型和权限仍只属于该员工。',
      roleWakePm: 'PM 由项目值班管理，不使用员工自主唤醒。',
      roleWakeEveryInvalid: '检查间隔必须是 5–1440 的整数分钟。',
      roleWakeNeedsChat: '无法自动创建员工直聊席位，请先打开一次该员工直聊窗口或检查工作区会话服务。',
      roleDispatchViaChat: '派活到员工会话（不走子代理）',
      roleDispatchHelp: '勾选后，这名员工的待办步骤由 Host 直接发到其直聊席位，由员工在会话里自己领取并完成；PM 不会派出临时子代理。缺少直聊席位时保存会自动创建，无需先手动打开；与自主唤醒独立，可单独开启。',
      roleDispatchBadge: '会话派活',
      roleCodenameInUse: '这个代号已被本项目其他岗位使用，请换一个，或留空自动生成。',
      autonomousBadge: '自主唤醒',
      templateLastAssignable: '模板至少需要保留一个可执行岗位。',
      templateFlowAdd: '添加默认步骤…',
      templateFlowRemove: '从默认流程移除',
      templateMoveUp: '上移',
      templateMoveDown: '下移',
      templateFlowEmpty: '还没有默认步骤，请从下方可执行岗位添加。',
      templateFlowRequired: '模板的默认流程至少需要一个可执行岗位。',
      templatePreviewTitle: '模板预览',
      templatePreviewLoading: '正在读取模板预览…',
      templatePreviewFailed: '模板预览读取失败，请检查错误并重试。',
      templateModeReplace: '替换编制',
      templateModeMerge: '合并补充',
      templateReplaceHint: '这个项目还没有任务：确认后会按模板完整替换岗位编制和默认流程；旧岗位的记忆与历史文件会保留。',
      templateMergeHint: '这个项目已有任务：只新增模板里的新岗位、更新同名岗位的名称/职责/可执行性并设置默认流程；不删除旧岗位、不改已创建任务的步骤，已有同名岗位的模型保持不变。',
      templateDiffAdd: '新增岗位',
      templateDiffUpdate: '更新岗位',
      templateDiffRemove: '移除岗位（仅配置）',
      templateDiffKeep: '保留旧岗位',
      templateDiffNone: '无差异',
      templateModelFallbacks: '这些模板模型偏好当前不可用，将回退为继承 PM 模型（合并模式下已有岗位保留原模型）：',
      templateAssignmentWarnings: '这些岗位仍被未交付任务引用，将保持可执行：',
      templateStepsBefore: '套用前默认流程',
      templateStepsAfter: '套用后默认流程',
      templateTicketTypesAdded: '新增工单类型',
      templateTicketTypesUpdated: '更新工单类型',
      templateTicketTypesRemoved: '移除工单类型',
      templateConfirmApply: '确认套用模板',
    }
    const en = {
      title: 'Superteam configuration',
      panelTitle: 'Superteam',
      panelSubtitle: 'Project command center',
      open: 'Superteam config',
      close: 'Close',
      refresh: 'Refresh',
      loading: 'Reading project configuration…',
      refreshing: 'Refreshing…',
      loadingMore: 'Loading more…',
      loadFailed: 'Could not read project configuration. Review the error and try again.',
      refreshFailedStale: 'Refresh failed. The panel below shows the last successfully read configuration.',
      error: 'Error',
      notInitialized: 'This workspace has no team ledger yet.',
      initHintSuperteam: 'Bind this session as the project long-term PM headquarters, then configure roles and models.',
      initHintOther: 'This session is not using the superteam preset. Use Quick-create team below: it creates a new superteam session and binds it as this project’s long-term PM headquarters.',
      quickCreateTeam: 'Quick-create team',
      quickCreateTeamHint: 'Create a new superteam session and bind it as this project’s long-term PM headquarters.',
      creatingTeam: 'Creating team…',
      createTeamFailed: 'Could not create the team: ',
      bind: 'Use this session as PM headquarters',
      adopt: 'Take over as PM headquarters',
      adoptConfirm: 'Confirm takeover',
      adoptCancel: 'Cancel',
      adoptHint: 'This project already has a primary PM session. Confirm to move the headquarters to this session; active tasks reject the move.',
      primary: 'This session is the project primary PM headquarters.',
      notPrimary: 'This session is not the project primary PM headquarters.',
      readOnly: 'Read only',
      readOnlyHint: 'Only the primary PM session can change roles, models, and the watch here.',
      readOnlyAdoptHint: 'Return to the PM session, or confirm takeover in Overview.',
      readOnlyNoAdoptHint: 'Return to the primary PM session, or use a new session with the Superteam preset.',
      hq: 'Project headquarters',
      hqBadge: 'PM headquarters',
      unboundBadge: 'Not bound',
      hqUnboundTitle: 'No headquarters bound yet',
      hqUnboundHint: 'Bind this Superteam session as the project’s long-term PM headquarters, then keep assigning work here.',
      noHq: 'Not bound',
      project: 'Project',
      workspace: 'Workspace',
      goal: 'Project goal',
      noGoal: '(not set)',
      primaryPm: 'Primary PM session',
      currentSession: 'Current session',
      preset: 'Preset',
      roles: 'Roles and employees',
      employees: 'Employees',
      employee: 'Employee',
      addEmployee: 'Add employee',
      newEmployeeTitle: 'New employee',
      editEmployeeTitle: 'Edit employee',
      employeeUid: 'Employee UID',
      employeeUidAuto: 'Assigned on create',
      employeeUidHelp: 'UID is globally unique and never reused; it survives renames and role changes.',
      employeeNameHelp: 'Names are unique across the team (trimmed, case-insensitive).',
      employeeRoles: 'Roles (choose one or more)',
      employeeRolesHelp: 'One employee may hold multiple roles; workflow steps still select by role capability.',
      employeeEnabled: 'Enabled',
      employeeEnabledHelp: 'Enabled employees can claim work and open a direct chat',
      employeePrimaryPmHelp: 'Choose another primary PM before disabling this employee.',
      employeeNoRoles: 'No roles',
      employeeDisabled: 'Disabled',
      employeeCount: 'employees',
      noEmployees: 'No employees hold this employee yet.',
      employeeRosterHint: 'Roles are capability groups; employees own UID, name, charter, model, wake, memory, direct chat and mailbox.',
      employeeNameInUse: 'That employee name is already in use; choose another name.',
      employeeRolesRequired: 'Choose at least one role.',
      employeeProfile: 'Employee profile',
      employeeMailbox: 'Mailbox',
      employeeMailNeedsAck: 'Needs ack',
      employeeMailAcked: 'Acked',
      employeeMailboxEmpty: 'No mail.',
      employeeUnreadMail: 'unread mail',
      read: 'Read',
      unread: 'Unread',
      role: 'Role',
      name: 'Name',
      charter: 'Responsibilities and boundaries',
      assignable: 'Assignable as a task step',
      assignableShort: 'Assignable',
      nonAssignableShort: 'Not assignable',
      pmRole: 'PM',
      model: 'Model',
      inheritModel: 'Inherit PM model',
      effort: 'Reasoning effort (optional)',
      edit: 'Edit',
      addRole: 'Add role',
      newRoleTitle: 'New role',
      editRoleTitle: 'Edit role',
      roleIdLocked: 'Cannot be changed after creation',
      roleManageTitle: 'Role management',
      roleManageHint: 'Roles are capability groups only; charter, model, wake, memory, direct chat and mailbox live on employees. Before deleting a role, move every employee holding it to another role and make sure no undelivered task references it.',
      roleSaved: 'Role saved.',
      rolePmExists: 'The pm role already exists and cannot be created twice.',
      requiredRoleName: 'Enter a role name.',
      save: 'Save',
      saving: 'Saving…',
      deleting: 'Deleting…',
      binding: 'Binding…',
      adopting: 'Taking over…',
      applying: 'Applying…',
      removing: 'Removing…',
      cancel: 'Cancel',
      roleId: 'Role id',
      requiredRole: 'Enter a role id, name and charter. Role id uses lowercase letters, digits, - or _.',
      invalidRoleId: 'Role id must start with a lowercase letter and use only lowercase letters, digits, - or _.',
      requiredModel: 'Select a model, or choose to inherit the PM model.',
      modelInherited: 'Inherits PM model',
      modelSet: 'Explicit model',
      saveHint: 'Model changes apply to later claims and workers; a running worker keeps its model. provider/model must be configured and usable in DSH Models.',
      noRoles: 'No roles yet',
      teamIntro: 'Manage the employee roster; employees may hold several roles, and roles are managed in the Roles tab.',
      defaultFlow: 'Default workflow',
      tick: 'Long-term watch',
      tickNone: 'No long-term watch enabled',
      tickActive: 'Active',
      tickPaused: 'Paused',
      tickUnknown: 'Status unavailable',
      tickNext: 'Next run',
      tickEvery: 'Interval (minutes)',
      tickUnit: 'minutes',
      tickInterval: 'Check interval',
      tickSchedule: 'Schedule',
      tickStart: 'Start watch',
      tickResume: 'Resume watch',
      tickUpdate: 'Update interval',
      tickEnable: 'Enable / update watch',
      tickPause: 'Pause',
      tickDisable: 'Remove watch',
      tickUnavailable: 'The DSH schedule service is currently unavailable.',
      tickHint: 'The watch only fires while DSH is running; with no queued work the PM closes briefly.',
      minutesInvalid: 'The watch interval must be an integer from 1 through 10080.',
      tasks: 'Ticket list',
      taskQueue: 'Ticket list',
      pending: 'Pending',
      active: 'Active',
      delivering: 'Delivering',
      readyDelivery: 'Ready for delivery',
      needsHuman: 'Needs your decision',
      delivered: 'Delivered',
      noTasks: 'No tickets yet',
      noTasksHint: 'Tickets appear here after you assign work in the PM session.',
      taskSearchLabel: 'Search tickets',
      taskSearchPlaceholder: 'Search ticket title, ID, or question…',
      taskStatusFilterLabel: 'Filter by status',
      allStatuses: 'All statuses',
      clearFilters: 'Clear filters',
      visibleTasks: 'Showing',
      noMatchingTasks: 'No matching tickets',
      noMatchingTasksHint: 'Try another keyword or clear the filters.',
      taskCurrentRole: 'Current role',
      taskCurrentEmployee: 'Current employee',
      priorityHigh: 'High priority',
      priorityLow: 'Low priority',
      priorityNormal: 'Normal',
      retries: 'Retries',
      yes: 'Yes',
      no: 'No',
      sessionMissing: 'The current session could not be determined.',
      operationError: 'Operation failed',
      titleNotApplied: 'Saved, but the session title could not be updated; configuration is unaffected.',
      viewDetails: 'View details',
      back: 'Back to roles',
      backShort: 'Back',
      overview: 'Overview',
      tabOverview: 'Overview',
      tabTeam: 'Employees',
      tabRoles: 'Roles',
      tabRepos: 'Repositories',
      reposTitle: 'Repositories',
      reposHint: 'The project root holds the shared ledger; member git repositories live inside the project root. Each ticket can belong to one or more repositories, and a version can aggregate tickets from several repositories.',
      reposEmpty: 'No member repositories registered yet.',
      reposAdd: 'Add repository',
      reposId: 'Repository ID',
      reposName: 'Display name',
      reposPath: 'Relative path',
      reposIntegrationCommand: 'Integration/regression command (optional)',
      reposTimeout: 'Timeout (ms)',
      reposEnabled: 'Enabled',
      reposMain: 'Main',
      reposRelease: 'Release repository',
      reposSetRelease: 'Use as release repository',
      reposSave: 'Save repository',
      reposCancel: 'Cancel',
      reposEdit: 'Edit',
      reposRemove: 'Remove',
      reposRemoveConfirm: 'Confirm repository removal',
      reposRequired: 'Repository ID and relative path are required.',
      reposSaved: 'Repository saved.',
      reposRemoved: 'Repository removed.',
      reposReleaseSet: 'Set as the release repository.',
      reposAccessRead: 'Read roles',
      reposAccessWrite: 'Write roles',
      reposAccessHint: 'Write includes read. The primary PM is read-only on every repository by default; check Write roles to grant writes.',
      reposAccessDefault: 'Unrestricted (legacy default: every assignable role can read and write; the PM is read-only)',
      reposAccessReadLevel: 'Read',
      reposAccessWriteLevel: 'Write',
      reposAccessNoneLevel: 'No access',
      employeeRepoAccess: 'Repository access',
      tabWatch: 'Watch',
      tabTasks: 'Tickets',
      ticketStatusSummary: 'Ticket status',
      iteration: 'Autonomous iteration',
      iterationOff: 'Off',
      iterationActive: 'Active',
      iterationPaused: 'Paused',
      iterationPausedHint: 'Version tasks stop being claimed when paused; running work continues.',
      iterationPause: 'Pause autonomy',
      iterationResume: 'Resume autonomy',
      iterationNoPlan: 'No version plan yet. Create one from the Versions tab, or use the PM conversation.',
      iterationCurrent: 'Current version',
      iterationQueue: 'Next version',
      iterationProgress: 'Delivery progress',
      iterationGate: 'Release gate',
      iterationGateNone: 'Not created yet',
      iterationAwaitingApproval: 'Awaiting your release approval',
      iterationNoNext: 'No next version planned',
      iterationNextRelease: 'Earliest release',
      iterationBudget: 'Grant used / limit',
      iterationPolicy: 'Policy',
      tabVersions: 'Releases',
      versionsTitle: 'Releases',
      versionsIntro: 'Manage version plans, ticket types, and delivery progress; versions reference real tickets and activation never creates or copies tickets.',
      versionsEmpty: 'No version plans yet',
      versionsEmptyHint: 'Use New version above, or ask the PM in the conversation to create a plan, and it will appear here.',
      versionsLoading: 'Loading version plans…',
      versionsRefresh: 'Refresh releases',
      versionsActionFailed: 'Version action failed: ',
      versionApprove: 'Approve release',
      versionApproving: 'Approving…',
      versionApprovedNotice: 'Release approval recorded; return to the PM conversation to complete the release report.',
      versionTarget: 'Target date',
      versionNoTarget: 'Not set',
      versionOrigin: 'Origin',
      versionOriginUser: 'User',
      versionItems: 'Items',
      versionItemsTitle: 'Requirements and roles',
      versionProgressLabel: 'Delivery progress',
      versionGate: 'Release gate',
      versionGateTask: 'Gate ticket',
      versionApproval: 'Release approval',
      versionReleasedAt: 'Released at',
      versionReleaseReport: 'Release report',
      versionReleasePath: 'Release record',
      versionApprovalNotRequired: 'Not required',
      versionApprovalNotRequested: 'Not requested',
      versionApprovalPending: 'Awaiting your approval',
      versionApprovalApproved: 'Approved',
      versionApprovalRejected: 'Rejected',
      versionsListTitle: 'Version list',
      versionPlanSection: 'Version plan',
      versionPlanCreate: 'New version',
      versionPlanCreateTitle: 'New version plan',
      versionPlanEdit: 'Edit plan',
      versionPlanEditTitle: 'Edit version plan',
      versionPlanSave: 'Save plan',
      versionPlanSaving: 'Saving plan…',
      versionPlanCancel: 'Cancel',
      versionPlanLabel: 'Version label',
      versionPlanLabelPlaceholder: 'e.g. v1.5 (optional)',
      versionPlanTitleLabel: 'Version title',
      versionPlanTitlePlaceholder: 'e.g. Payment experience',
      versionPlanObjective: 'Version goal',
      versionPlanObjectivePlaceholder: 'What should this version solve?',
      versionPlanCriteria: 'Release criteria',
      versionPlanCriteriaPlaceholder: 'What makes this version releasable?',
      versionPlanHint: 'Versions reference real tickets. Before release you can edit the plan (including while active or verifying). Changing tickets, goal, criteria, title, or label invalidates the current release gate and re-reconciles it; changing only the target date keeps the gate.',
      versionPlanReadOnly: 'Released or cancelled versions are final; their plan is read-only.',
      versionPlanWriteHint: 'Only the primary PM can change the version plan.',
      versionPlanGateResetNotice: 'Version plan saved; the previous release gate was retired and reconciliation restarted against the new plan.',
      versionPlanRequired: 'Fill in the version title, goal, and release criteria.',
      versionPlanSavedNotice: 'Version plan saved.',
      versionPlanCreatedNotice: 'Version plan created.',
      versionItemCreatedNotice: 'Version plan created.',
      versionItemAdd: 'Add requirement',
      versionItemEdit: 'Edit',
      versionItemRemove: 'Remove',
      versionItemAddTitle: 'Add requirement',
      versionItemEditTitle: 'Edit requirement',
      versionFirstItemTitle: 'First requirement',
      versionItemRequirement: 'Requirement',
      versionItemSave: 'Save requirement',
      versionItemSaving: 'Saving requirement…',
      versionItemRequired: 'Enter a requirement title and choose at least one role.',
      versionItemSavedNotice: 'Requirement saved to the version plan.',
      versionItemRemoveConfirmTitle: 'Remove this requirement?',
      versionItemRemoveConfirmText: 'This only removes the requirement from the current version plan; generated tickets are not deleted.',
      versionItemRemoveNotice: 'Requirement removed from the version plan.',
      versionItemLastHint: 'A version plan must keep at least one requirement.',
      versionTicketPickerTitle: 'Add tickets',
      versionTicketPickerHint: 'Pick real tickets to include in this version; features, bugs and tasks are all tickets.',
      versionTicketPickerEmpty: 'No tickets available. Create one on the Tickets tab first.',
      versionTicketPickerSearch: 'Search tickets to add…',
      versionTicketPickerAdd: 'Add to version',
      versionTicketPickerSelected: 'selected',
      versionTicketNoTickets: 'No linked tickets yet',
      versionTicketNoTicketsHint: 'Use Add tickets to pick from the ticket list; at least one ticket is required before activation.',
      versionTicketAddedNotice: 'Tickets added to the version.',
      versionTicketRemovedNotice: 'Ticket removed from the version and kept in the ledger.',
      versionTicketRemove: 'Remove',
      versionTicketRemoveConfirmTitle: 'Remove this ticket from the version?',
      versionTicketRemoveConfirmText: 'Only the version reference is removed; the ticket itself is not deleted or closed.',
      versionTicketColumnTicket: 'Ticket',
      versionTicketColumnType: 'Type',
      versionTicketColumnStatus: 'Status',
      versionTicketColumnAssignee: 'Assignee',
      versionTicketColumnPriority: 'Priority',
      versionTicketColumnActions: 'Actions',
      versionActivateEmptyHint: 'This version has no linked tickets. Add at least one before activation.',
      versionTicketFlow: 'Workflow roles',
      versionCollapse: 'Collapse',
      versionItemTitle: 'Requirement title',
      versionItemTitlePlaceholder: 'Describe the work in one sentence',
      versionItemObjective: 'Requirement details',
      versionItemObjectivePlaceholder: 'Add background, scope, or goals (defaults to the title)',
      versionItemAcceptance: 'Acceptance criteria',
      versionItemAcceptancePlaceholder: 'How will this be accepted? (defaults below)',
      versionItemAcceptanceDefault: 'Development, testing, and acceptance are complete, with a delivery record on the ticket.',
      versionItemSteps: 'Responsible roles (workflow)',
      versionItemStepsHint: 'Check roles in execution order; checking order is the workflow order. Uncheck and re-check to reorder.',
      versionItemStepsEmpty: 'Choose at least one responsible role.',
      versionItemNoTask: 'Ticket not created',
      versionItemAfterActivate: 'Created on activation',
      versionItemTicket: 'Ticket',
      versionItemStatus: 'Ticket status',
      versionItemRoles: 'Responsible roles',
      versionItemPriority: 'Priority',
      versionItemActions: 'Actions',
      versionItemReadOnly: 'Read only',
      versionActivate: 'Activate version',
      versionActivating: 'Activating…',
      versionActivateConfirmTitle: 'Activate this version?',
      versionActivateConfirmText: 'Activation starts the referenced tickets under the version policy; no tickets are created or copied. You can still edit the plan before release; changing scope or criteria regenerates the release gate.',
      versionActivateConfirm: 'Activate',
      versionActivateNotice: 'Version activated; its referenced tickets now run under the version policy.',
      versionActivatePausedHint: 'Autonomy is paused; resume it above before activating this version.',
      versionActivateCurrentHint: 'Finish the current version before activating the next one.',
      versionActivateBudgetHint: 'This autonomy grant is exhausted; update the grant first.',
      versionCancelPlan: 'Cancel plan',
      versionCancelPlanConfirmTitle: 'Cancel this version plan?',
      versionCancelPlanConfirmText: 'The plan is marked cancelled: referenced tickets are detached and an unfinished release gate is cancelled; ordinary tickets stay in the ledger.',
      versionCancelPlanConfirm: 'Cancel plan',
      versionCancelPlanNotice: 'Version plan cancelled.',
      versionCancelPlanReason: 'Cancelled from the Versions panel',
      versionCleanup: 'Clean up record',
      versionCleanupConfirmTitle: 'Clean up this cancelled version?',
      versionCleanupConfirmText: 'The record is removed from the version list and terminal release-gate tickets lose their version reference. The full snapshot stays in the audit event, but the record no longer appears and cannot be restored.',
      versionCleanupConfirm: 'Clean up',
      versionCleanupNotice: 'Cancelled version record cleaned up; the audit snapshot was kept.',
      versionCleanupReason: 'Cleaned up from the Versions panel',
      versionConfirmCancel: 'Back',
      versionSelectLabel: 'Select a version to view',
      versionStatusColumn: 'Status',
      versionTargetColumn: 'Target',
      versionProgressColumn: 'Delivered',
      versionApprovalColumn: 'Release approval',
      versionJumpHint: 'Open version plan',
      versionCancelConfirmRequired: 'Confirm the action first.',
      iterationStatusPlanned: 'Planned',
      iterationStatusActive: 'Active',
      iterationStatusVerifying: 'Verifying release',
      iterationStatusReleaseReady: 'Ready to release',
      iterationStatusReleased: 'Released',
      iterationStatusCancelled: 'Cancelled',
      taskCancelled: 'Cancelled',
      ticketType: 'Type',
      ticketSeverity: 'Severity',
      ticketLabels: 'Labels',
      ticketResolution: 'Resolution',
      ticketTypeFeature: 'Feature',
      ticketTypeBug: 'Bug',
      ticketTypeTask: 'Task',
      ticketTypeResearch: 'Research',
      ticketTypeChore: 'Chore',
      ticketTypeEpic: 'Epic',
      ticketCreate: 'New ticket',
      ticketCreateTitle: 'New ticket',
      ticketCreateSave: 'Create ticket',
      ticketCreating: 'Creating ticket…',
      ticketCreatedNotice: 'Ticket created.',
      ticketCreateRequired: 'Fill in the ticket title, objective, and acceptance criteria.',
      ticketRepo: 'Repository',
      ticketRepoHint: 'Pick the primary repository; check additional repositories when the ticket changes several repositories at once. A version can aggregate tickets from several repositories.',
      reposAdditional: 'Also change other repositories',
      ticketTitleLabel: 'Ticket title',
      ticketTitlePlaceholder: 'Describe the work in one sentence',
      ticketCreateObjectivePlaceholder: 'What should be achieved and why',
      ticketCreateAcceptancePlaceholder: 'Concrete, checkable acceptance criteria',
      ticketReporter: 'Reporter',
      ticketAssignee: 'Assignee',
      ticketPrimaryAssignee: 'Primary assignee',
      ticketCoAssignees: 'Co-assignees',
      ticketCoAssigneesHint: 'The primary assignee follows the current workflow step. Co-assignees are selected by role; each label shows the role and its current employees (joined by /). They all appear in the assignee list, filters and their role queues.',
      ticketCoAssigneesSaved: 'Co-assignees saved.',
      ticketCoAssigneesSave: 'Save co-assignees',
      ticketCoAssigneesNone: 'No co-assignees',
      ticketWorkflow: 'Workflow roles',
      ticketWorkflowHint: 'Check roles in execution order; leave empty to use the type default workflow.',
      ticketTypeManager: 'Ticket types',
      ticketTypeManagerHint: 'Types choose the default workflow for new tickets; a type used by any ticket cannot be deleted. Changes apply to new tickets only and do not rewrite existing ticket steps.',
      ticketTypeReadOnly: 'This is a read-only view; only the primary PM session can add or edit ticket types.',
      ticketCustomizationHint: 'Customizable: ticket type name, description, color and default workflow; ticket fields can add custom fields (text, number, date, checkbox, select and option colors). Priority, severity, status and workflow executor roles keep fixed semantics.',
      toneLabel: 'Color',
      toneNeutral: 'Gray',
      toneAccent: 'Accent',
      toneSuccess: 'Green',
      toneWarn: 'Orange',
      toneError: 'Red',
      toneIdle: 'Blue-gray',
      toneTeal: 'Teal',
      toneViolet: 'Purple',
      ticketTypeColor: 'Color',
      ticketTypeColorHint: 'Store a theme tone name so the color adapts to light and dark themes.',
      ticketFieldOptionColors: 'Option colors',
      ticketFieldOptionColorsHint: 'Assign a color to each select option; unset options use the neutral tone.',
      ticketTypeKey: 'Type key',
      ticketTypeLabel: 'Display label',
      ticketTypeDescription: 'Description',
      ticketTypeSteps: 'Default workflow',
      ticketTypeStepsHint: 'Check assignable roles in execution order; new tickets of this type use this workflow by default.',
      ticketTypeSave: 'Save type',
      ticketTypeSaving: 'Saving type…',
      ticketTypeDelete: 'Delete',
      ticketTypeEdit: 'Edit',
      ticketTypeKeyLocked: 'Type key cannot change after creation',
      ticketTypeSavedNotice: 'Ticket type saved.',
      ticketTypeDeletedNotice: 'Ticket type deleted.',
      ticketTypesRequired: 'Fill in the type key and label and choose at least one workflow role.',
      ticketTypeEmpty: 'No ticket types yet',
      ticketTypeAdd: 'New type',
      ticketAssignedFilterLabel: 'Filter by assignee',
      ticketAllAssignees: 'All assignees',
      ticketReporterFilterLabel: 'Filter by reporter',
      ticketStepAssignees: 'Step employee assignment (optional)',
      ticketStepAssigneeHelp: 'Assign an employee holding that role to a step, or leave empty so any enabled employee with the role can claim it.',
      ticketStepUnassigned: 'Unassigned — any employee with the role',
      ticketAssigneeEmployeeFilterLabel: 'Filter by assignee (employee)',
      ticketReporterEmployeeFilterLabel: 'Filter by reporter (employee)',
      ticketAllAssigneeEmployees: 'All assignee employees',
      ticketAllReporterEmployees: 'All reporter employees',
      ticketAllReporters: 'All reporters',
      ticketMyTickets: 'Assigned tickets',
      ticketReportedTickets: 'Reported tickets',
      ticketNoAssigned: 'No assigned tickets',
      ticketNoReported: 'No reported tickets',
      expandDetails: 'Show details',
      collapseDetails: 'Hide details',
      ticketDetailsSummary: 'Ticket details summary',
      ticketCreatedAt: 'Created',
      ticketUpdatedAt: 'Updated',
      ticketDeliveredAt: 'Delivered at',
      ticketDependencies: 'Depends on',
      ticketSeverityBlocker: 'Blocker',
      ticketSeverityCritical: 'Critical',
      ticketSeverityMajor: 'Major',
      ticketSeverityMinor: 'Minor',
      ticketSeverityTrivial: 'Trivial',
      ticketResolutionCompleted: 'Completed',
      ticketResolutionDuplicate: 'Duplicate',
      ticketResolutionWontfix: "Won't fix",
      ticketResolutionObsolete: 'Obsolete',
      ticketResolutionCancelled: 'Cancelled',
      ticketDetailTitle: 'Ticket details',
      ticketOpen: 'Details',
      ticketLoading: 'Loading ticket details…',
      ticketObjective: 'Objective',
      ticketAcceptance: 'Acceptance',
      ticketRelations: 'Relations',
      ticketBlockedBy: 'Blocked by',
      ticketParent: 'Parent',
      ticketVersion: 'Version',
      ticketPriority: 'Priority',
      ticketActivity: 'Comments and activity',
      ticketNoActivity: 'No comments or activity yet',
      ticketComment: 'Comment',
      ticketCommentPlaceholder: 'Write a comment…',
      ticketSendComment: 'Add comment',
      ticketCommenting: 'Sending…',
      ticketCommentAdded: 'Comment added',
      ticketReadOnlyNote: 'Read-only view. Add comments from the primary PM session.',
      ticketTypeFilterLabel: 'Filter by type',
      ticketLabelFilterLabel: 'Filter by label',
      ticketAllTypes: 'All types',
      ticketAllLabels: 'All labels',
      taskLayoutLabel: 'Task view layout',
      taskLayoutList: 'List',
      taskLayoutBoard: 'Board',
      savedViews: 'Saved views',
      savedViewsPlaceholder: 'Choose a saved view…',
      savedViewsEmpty: 'No saved views yet',
      viewNameLabel: 'View name',
      viewNamePlaceholder: 'View name, e.g. Bugs to verify',
      saveView: 'Save view',
      savingView: 'Saving…',
      deleteView: 'Delete view',
      viewSaved: 'View saved',
      viewDeleted: 'View deleted',
      viewNameRequired: 'Enter a name for the view first',
      boardColumnEmpty: 'No tickets',
      viewActionFailed: 'View action failed: ',
      hostRestartRequired: 'The running Host plugin is still on older code: labels/severity, ticket details, comments and saved views are unavailable until DSH restarts. Ledger data is unaffected.',
      ticketMoveLabel: 'Move ticket',
      ticketMovePlaceholder: 'Move to…',
      ticketMoveTo: 'Move to',
      ticketMoveHint: 'Drag the card to a target column, or use the menu below.',
      ticketMoveCloseTitle: 'Close ticket',
      ticketMoveCloseHint: 'Closing stops work on the ticket and records a resolution. Closing a prerequisite does not unblock dependents.',
      ticketMovePickReason: 'Choose a resolution…',
      ticketMoveReason: 'Resolution',
      ticketMoveEscalateTitle: 'Escalate for a decision',
      ticketMoveEscalateHint: 'Write the question the user needs to decide. The ticket moves to Needs human.',
      ticketMoveQuestion: 'Question',
      ticketMoveQuestionPlaceholder: 'What does the user need to decide?',
      ticketMoveQuestionRequired: 'Enter a question.',
      ticketMoveOptions: 'Options (one per line, optional)',
      ticketMoveOptionsPlaceholder: 'e.g. Formal tone / Casual tone (one per line)',
      ticketMoveResumeTitle: 'Answer and continue',
      ticketMoveResumeHint: 'Submitting the answer returns the task to the next step.',
      ticketMoveResumeQuestion: 'Pending question',
      ticketMoveAnswer: 'Answer',
      ticketMoveAnswerPlaceholder: 'Write the decision or answer…',
      ticketMoveAnswerRequired: 'Enter an answer.',
      ticketMoveSubmitClose: 'Close ticket',
      ticketMoveSubmitEscalate: 'Send question',
      ticketMoveSubmitResume: 'Submit answer',
      ticketMoveBusy: 'Working…',
      ticketClosedNotice: 'Ticket closed.',
      ticketEscalatedNotice: 'Question submitted; the ticket is now needs human.',
      ticketResumedNotice: 'Answer submitted; the task continues.',
      ticketResumedDeliveryNotice: 'Answer submitted; the task is ready for delivery.',
      ticketReopenedNotice: 'Ticket reopened.',
      ticketReopenedToHumanNotice: 'Ticket reopened and restored to needs human.',
      ticketMoveInvalid: 'This ticket cannot move to that column directly. Use the move menu on the card or let the team workflow advance it.',
      ticketMoveFailed: 'Could not move the ticket: ',
      moveViewUp: 'Move up',
      moveViewDown: 'Move down',
      viewMoved: 'View order updated.',
      ticketFields: 'Custom fields',
      ticketFieldManagerHint: 'Field definitions are shared across the project. After saving, edit values here in the primary PM panel; only pending or needs-human ordinary tickets are editable, and the global page stays read-only.',
      ticketFieldNone: 'No custom fields defined yet.',
      ticketFieldKey: 'Field key',
      ticketFieldKeyPlaceholder: 'Start with a lowercase letter, e.g. customer_tier',
      ticketFieldKeyLocked: 'The field key cannot be changed after creation.',
      ticketFieldLabel: 'Display label',
      ticketFieldLabelPlaceholder: 'e.g. Customer tier',
      ticketFieldType: 'Type',
      ticketFieldTypeText: 'Text',
      ticketFieldTypeNumber: 'Number',
      ticketFieldTypeDate: 'Date',
      ticketFieldTypeCheckbox: 'Checkbox',
      ticketFieldTypeSelect: 'Select',
      ticketFieldOptions: 'Options (one per line)',
      ticketFieldOptionsPlaceholder: 'Required for select fields, e.g. Tier A, Tier B',
      ticketFieldDescription: 'Description (optional)',
      ticketFieldDescriptionPlaceholder: 'Short help shown to the PM or user',
      ticketFieldSave: 'Save field',
      ticketFieldSaving: 'Saving…',
      ticketFieldEdit: 'Edit',
      ticketFieldDelete: 'Delete',
      ticketFieldCancelEdit: 'Cancel edit',
      ticketFieldSaved: 'Field definition saved.',
      ticketFieldDeleted: 'Field definition deleted.',
      ticketFieldActionFailed: 'Custom field action failed: ',
      ticketFieldKeyRequired: 'Enter a field key.',
      ticketFieldLabelRequired: 'Enter a display label.',
      ticketFieldOptionsRequired: 'A select field needs at least one option.',
      ticketFieldValuesHint: 'Only pending or needs-human ordinary tickets can edit field values; leave a field empty to unset it.',
      ticketFieldSelectUnset: 'Not selected',
      ticketFieldYes: 'Yes',
      ticketFieldNo: 'No',
      ticketFieldSaveValues: 'Save field values',
      ticketFieldSavingValues: 'Saving…',
      ticketFieldValuesSaved: 'Custom field values saved.',
      ticketFieldUnset: 'Not set',
      ticketFieldFilters: 'Custom field filters',
      ticketFieldFilterAll: 'All',
      ticketFieldFilterTextPlaceholder: 'Contains text…',
      sharedViews: 'Shared views',
      sharedViewsPlaceholder: 'Choose a shared view…',
      sharedViewsEmpty: 'No shared views yet',
      shareView: 'Share current view',
      sharingView: 'Sharing…',
      removeSharedView: 'Remove shared',
      removingSharedView: 'Removing…',
      sharedViewPublished: 'View shared to this profile; it can be applied read-only in other projects.',
      sharedViewUpdated: 'Shared view updated.',
      sharedViewRemoved: 'Shared view removed.',
      sharedViewActionFailed: 'Shared view action failed: ',
      sharedViewRemoveOwnOnly: 'Only the originating project can remove this shared view.',
      records: 'Work records',
      memory: 'Long-term memory',
      activity: 'Activity summary',
      activityWorking: 'Working',
      activityWaiting: 'Waiting',
      activityIdle: 'No recent activity',
      taskCount: 'Total tickets',
      openTaskCount: 'Open tasks',
      currentWork: 'Current work',
      recentWork: 'Recent tasks',
      focus: 'Current focus',
      noFocus: 'Nothing in progress',
      noActivity: 'No activity yet',
      lastActivity: 'Last activity',
      detailLoading: 'Reading role details…',
      detailLoadFailed: 'Could not read role details. Review the error and try again.',
      noRecords: 'No work records yet',
      noMemory: 'No long-term memory yet',
      loadMore: 'Load more',
      noMore: 'All items loaded',
      memoryChars: 'Memory length',
      memoryNeedsCompaction: 'Memory needs compaction',
      evidence: 'Evidence',
      risks: 'Risks / follow-up',
      outcomeDone: 'Done',
      outcomeChanges: 'Changes requested',
      outcomeBlocked: 'Blocked',
      outcomeRetry: 'Retry',
      outcomeDelivered: 'Delivered',
      dangerZone: 'Danger zone',
      deleteRole: 'Delete role',
      deleteRoleConfirm: 'Confirm role deletion',
      deleteRoleWarning: 'The role configuration will be removed from the project. Move every employee holding it to another role first, and make sure no undelivered task references it. Employee memory, direct chats and work history are kept.',
      deleteRoleKeepHistory: 'Memory and history will be kept',
      deleteRoleCancel: 'Cancel deletion',
      deleteRoleConfirmButton: 'Delete role',
      deleteRolePmProtected: 'The project manager role is protected and cannot be deleted.',
      deleteRoleReadOnly: 'Only the primary PM session can delete roles.',
      roleDeleted: 'Role deleted. Employees, memory and work history were kept.',
      navTitle: 'Superteam',
      homeTitle: 'Superteam',
      homeSubtitle: 'Projects and basic info · details in the PM panel',
      homeReadOnlyNote: 'This page shows only basic project information. Open the matching project’s PM panel for roles, models, watch, tickets, and releases.',
      homeLoading: 'Reading team projects…',
      homeTeamLoading: 'Reading project team data…',
      homeListFailed: 'Could not read the team project list. Review the error and try again.',
      homeTeamLoadFailed: 'Could not read the project team data. Review the error and try again.',
      homeRefreshFailed: 'Refresh failed. The content below shows the last successfully read state.',
      homePartialErrors: 'Workspaces that could not be read:',
      homeUnavailableTitle: 'Team projects are temporarily unavailable',
      homeProjects: 'Team projects',
      homeNoTeams: 'No Superteam projects yet',
      homeNoTeamsText: 'Create a Superteam session in a workspace and let the PM set up the project command center. The project will then appear here.',
      homeSelected: 'Selected',
      homeOpenPm: 'Open PM panel',
      homeOpenPmFailed: 'Could not open the Superteam panel; open the project’s PM session and try again.',
      homeOpenPmHint: 'Opens this project’s PM session and automatically expands the Superteam panel.',
      homeOpenPmDisabledHint: 'No primary PM session is bound to this project yet, so the PM panel cannot be opened.',
      homeUpdatedAt: 'Last updated',
      homeBasicInfo: 'Project information',
      homePmLive: 'Primary PM live',
      homePmNotLive: 'Primary PM not live',
      homePmMissing: 'No primary PM bound',
      homeRolesIntro: 'Review employees grouped by role; one employee can hold several roles. Edit in the project’s primary PM session.',
      homeRetry: 'Retry',
      modelsLoading: 'Reading available models…',
      chooseModel: 'Select a model',
      modelsUnavailable: 'DSH model routes are unavailable right now. Inherit the PM model, or try again shortly.',
      modelsEmpty: 'No usable model routes in DSH yet. Configure one in Settings → Models, or inherit the PM model.',
      modelsRefresh: 'Refresh models',
      modelsPartialFailed: 'Some model providers could not be loaded:',
      modelCurrentUnavailable: 'current setting (model unavailable)',
      effortDefault: 'Model default',
      effortCurrentUnavailable: 'current setting (effort unavailable)',
      currentConfigPending: 'current setting (pending verification)',
      tabTemplates: 'Templates',
      tabTools: 'Tools',
      tabDocuments: 'Documents',
      tabMailbox: 'Mailbox',
      documentsIntro: 'Each employee has a document library. Documents and folders always belong to one employee; employees manage only their own content. Documents are private by default and may be shared read-only with other employees. Browse employees and folders with the directory tree here; other sessions are read-only.',
      documentsReadOnlyReturn: 'Documents are read-only here; employees, folders and sharing can be changed only from the primary PM panel.',
      documentsRefresh: 'Refresh documents',
      documentsLoading: 'Loading documents…',
      documentsActionFailed: 'Document action failed: ',
      documentsOwner: 'Owner',
      documentsAllOwners: 'All employees',
      documentsOwnerHint: 'Documents and folders must belong to one employee. Choose the owner when creating; ownership cannot be changed later.',
      documentsTreeTitle: 'Directory',
      documentsTreeHelp: 'Select an employee or folder to filter; a selected folder includes documents in its subfolders. Expand nodes to see document titles, then open a title to read it here.',
      documentsTreeExpand: 'Expand',
      documentsTreeCollapse: 'Collapse',
      documentsFolder: 'Current folder',
      documentsRoot: 'Root',
      documentsNewFolder: 'New folder',
      documentsEditFolder: 'Rename / move',
      documentsDeleteFolder: 'Delete folder',
      documentsNewDocument: 'New document',
      documentsListTitle: 'Documents',
      documentsNoDocuments: 'No documents in this folder.',
      documentsSharedWith: 'Shared with',
      documentsSharedNone: 'Not shared',
      documentsChars: 'chars',
      documentsView: 'Open',
      documentsClose: 'Back to list',
      documentsEdit: 'Edit',
      documentsShare: 'Share',
      documentsDelete: 'Delete',
      documentsContentEmpty: '(empty document)',
      markdownTaskDone: 'Completed',
      markdownTaskOpen: 'Not completed',
      documentsTitle: 'Title',
      documentsContent: 'Content',
      documentsContentHelp: 'Supports Markdown (headings, lists, task checkboxes, code blocks, tables and more). Up to 120,000 characters. Document bodies are never placed in mailbox mail.',
      documentsFolderName: 'Folder name',
      documentsFolderParent: 'Parent folder',
      documentsSaveDocument: 'Save document',
      documentsSaveFolder: 'Save folder',
      documentsShareTitle: 'Share document',
      documentsShareHelp: 'Select employees who may read this document read-only. The owner remains the employee above. Sharing or updating sends a digest mailbox notice.',
      documentsShareSave: 'Save sharing',
      documentsDeleteConfirmTitle: 'Delete this document?',
      documentsDeleteConfirmText: 'The document and its sharing list will be deleted permanently.',
      documentsDeleteFolderConfirmTitle: 'Delete this folder?',
      documentsDeleteFolderConfirmText: 'Only empty folders can be deleted; move or delete their documents and subfolders first.',
      documentsDeleteConfirm: 'Delete',
      documentsDeletedNotice: 'Document deleted.',
      documentsFolderDeletedNotice: 'Folder deleted.',
      documentsSavedNotice: 'Document saved.',
      documentsFolderSavedNotice: 'Folder saved.',
      documentsSharedNotice: 'Sharing saved.',
      documentsFormTitleNew: 'New document',
      documentsFormTitleEdit: 'Edit document',
      documentsFolderTitleNew: 'New folder',
      documentsFolderTitleEdit: 'Rename / move folder',
      documentsDetailTitle: 'Document details',
      mailboxIntro: 'Inspect every employee\'s unified mailbox: user messages, onboarding mail, tool notices and document-share notices. Filter by employee and status; this view is read-only and does not change read or acknowledgement state.',
      mailboxEmployee: 'Employee',
      mailboxStatus: 'Status',
      mailboxAllEmployees: 'All employees',
      mailboxStatusAll: 'All',
      mailboxMessages: 'messages',
      mailboxEmpty: 'No mail matches these filters.',
      mailboxLoading: 'Loading mailboxes…',
      mailboxRefresh: 'Refresh mailbox',
      mailboxActionFailed: 'Mailbox read failed: ',
      mailboxType: 'Type',
      mailboxSource: 'Source',
      mailboxWakePolicy: 'Wake policy',
      mailboxResource: 'Resource',
      mailboxExpand: 'Expand message',
      mailboxCollapse: 'Collapse message',
      mailboxBody: 'Message body',
      mailboxDetails: 'Mail details',
      mailboxPayload: 'Additional data',
      mailboxPreviewHint: 'Expand to read the full message',
      toolsIntro: 'Shared team tools: entries are scripts or pipelines; pipeline steps may call scripts or other published pipelines. Employees see and call only published tools granted to them. Employees may submit drafts; only you review, edit, publish, enable/disable and grant tools per employee.',
      toolsKind: 'Kind',
      toolsKindScript: 'Script',
      toolsKindPipeline: 'Pipeline',
      toolsKindHelp: 'Script: single-file Node script. Pipeline: ordered call of other published tools; steps may call scripts or pipelines (max 5 nesting levels, 8 steps).',
      toolsSteps: 'Pipeline steps',
      toolsAddStep: 'Add step',
      toolsRemoveStep: 'Remove',
      toolsStepTool: 'Tool',
      toolsStepToolPlaceholder: 'Choose a published tool',
      toolsStepInput: 'Input template (JSON; may use {{input.x}} / {{steps.0.summary}})',
      toolsStepsHint: 'At most 8 steps. Step input template strings may use {{input.field}}, {{steps.0.summary}}, {{steps.0.data.field}} or {{steps.0.artifacts.0}}. A whole-string placeholder keeps its value type; embedded placeholders render strings/JSON.',
      toolsStepsNeedTools: 'No published tools yet; publish a script tool first before creating a pipeline.',
      toolsReadOnly: 'Only the primary PM session can view and manage shared tools.',
      toolsReadOnlyReturn: 'This is not the project primary PM session: you can view tools, source, grants and run records read-only. Upload, edit, publish, enable/disable and grants require the primary PM session.',
      toolsReadOnlySession: 'Primary PM session: ',
      toolsReadOnlyNoPrimary: 'This project has no bound primary PM session yet; open the panel from the primary PM session first.',
      toolsLoading: 'Reading tools…',
      toolsRefresh: 'Refresh tools',
      toolsUpload: 'Upload tool',
      toolsDrafts: 'Drafts awaiting review',
      toolsDraftsEmpty: 'No drafts.',
      toolsPublished: 'Published tools',
      toolsNone: 'No published tools yet. Upload one, or let an employee submit a draft with superteam_tools.',
      toolsRuns: 'Run records',
      toolsNoRuns: 'No tool runs yet.',
      toolsNewTitle: 'Upload / create tool draft',
      toolsEditTitle: 'Edit tool draft',
      toolsToolId: 'Tool id',
      toolsToolIdHelp: 'Start with a lowercase letter; use lowercase letters, digits, _ or -. Keep it stable after publishing.',
      toolsName: 'Name',
      toolsDescription: 'Description (shown to employees)',
      toolsRisk: 'Risk level',
      toolsRiskRead: 'Read-only',
      toolsRiskWrite: 'Writes',
      toolsTimeout: 'Timeout (ms)',
      toolsInputSchema: 'Input JSON Schema',
      toolsSource: 'Node script source (single-file ESM)',
      toolsChooseFile: 'Read source from file',
      toolsScriptHint: 'Reads {"input": {...}, "context": {...}} from stdin and prints {"summary": "...", "data": ..., "artifacts": [...]} to stdout. Node built-ins only; stdout must stay under 64KB.',
      toolsSaveDraft: 'Save draft',
      toolsDraftBy: 'Proposed by',
      toolsHasPublished: 'A published version exists; publishing replaces it with this new version.',
      toolsPublish: 'Publish',
      toolsPublishConfirm: 'Confirm publish',
      toolsPublishWarn: 'Existing employee grants immediately apply to the new version. Confirm you reviewed the source, description and input schema.',
      toolsEditDraft: 'Edit draft',
      toolsDeleteDraft: 'Delete draft',
      toolsDeleteConfirm: 'Confirm delete draft',
      toolsDeleteWarn: 'Deleting a draft is irreversible; published versions are not affected.',
      toolsVersionLabel: 'Version',
      toolsStatusPublished: 'Published',
      toolsStatusDisabled: 'Disabled',
      toolsDisable: 'Disable',
      toolsEnable: 'Enable',
      toolsGrants: 'Granted employees',
      toolsGrantsHelp: 'Changes save immediately. Only granted employees can call this tool; unchecking revokes access immediately.',
      toolsNoGrants: 'No employees are granted yet.',
      toolsViewSource: 'View source',
      toolsViewSchema: 'View input schema',
      toolsRunSucceeded: 'Succeeded',
      toolsRunFailed: 'Failed',
      toolsRunDenied: 'Denied',
      toolsRunTimeout: 'Timed out',
      toolsRunSummary: 'Summary',
      toolsRunError: 'Error',
      toolsCaller: 'Caller',
      toolsDuration: 'Duration',
      toolsRunArtifacts: 'Artifacts',
      toolsRunOutput: 'Output preview',
      toolsSavedNotice: 'Tool draft saved.',
      toolsPublishedNotice: 'Tool published.',
      toolsEnabledNotice: 'Tool enabled.',
      toolsDisabledNotice: 'Tool disabled.',
      toolsDeletedNotice: 'Tool draft deleted.',
      toolsGrantsSavedNotice: 'Tool grants updated.',
      toolsInvalidToolId: 'Tool id must start with a lowercase letter and use only lowercase letters, digits, _ or -.',
      toolsMissingFields: 'Enter a tool id, name and description.',
      toolsInvalidSchema: 'Input schema must be a valid JSON object.',
      toolsInvalidSteps: 'Add at least one step; each step needs a tool and a valid JSON object as its input template.',
      toolsSourceRequired: 'Enter or load the Node script source.',
      toolsActionFailed: 'Tool action failed: ',
      templatesTitle: 'Team templates',
      templatesEmpty: 'No templates',
      templatesIntro: 'Templates define role rosters, charters, and default flows without adding DSH presets. A project gets its own copy when applied; later template edits do not rewrite it.',
      templatesLoading: 'Reading team templates…',
      templatesLoadFailed: 'Could not read team templates. Review the error and try again.',
      templatesCustomError: 'Custom template library could not be read:',
      templatesRefresh: 'Refresh templates',
      templateBuiltin: 'Built-in',
      templateCustom: 'Custom',
      templatePreview: 'Preview',
      templateReviewApply: 'Preview & apply',
      templateDuplicate: 'Duplicate as custom',
      templateSaveCurrent: 'Save current team as template',
      templateEditorNewTitle: 'New custom template',
      templateEditorEditTitle: 'Edit custom template',
      templateEditorIntro: 'Edit the template name, role charters, and default flow. Saving changes only the template library, not DSH presets or projects where a copy is already applied.',
      templateName: 'Template name',
      templateDescription: 'Description (optional)',
      templateNameRequired: 'Enter a template name.',
      templateSaved: 'Template saved.',
      templateDeleted: 'Template deleted.',
      templateApplied: 'Template applied; the employee configuration was updated.',
      templateCopySuffix: 'copy',
      templateDelete: 'Delete template',
      templateDeleteConfirm: 'Confirm template deletion',
      templateDeleteWarning: 'This custom template will be removed from the library. Applied projects, employee memory and task history are unaffected.',
      templateDeleteConfirmButton: 'Delete template',
      templateDeleteCancel: 'Cancel',
      templateChooseFirst: 'Choose a team template first',
      templateCurrentTeamSuffix: 'team',
      templateRoleDuplicate: 'This template already contains that role id.',
      backToTemplates: 'Back to templates',
      backToBind: 'Back to binding',
      roleChat: 'Chat directly',
      roleChatOpening: 'Opening chat…',
      roleChatOpenFailed: 'Could not open the employee direct chat: ',
      roleChatUiUnavailable: 'DSH cannot create or open sessions right now; the employee direct chat is unavailable.',
      roleChatMissingWorkspace: 'The project workspace could not be determined, so a employee direct chat cannot be created.',
      roleChatBusyTitle: 'This employee is working',
      roleChatBusyPrefix: 'is working right now, so direct chat is unavailable.',
      roleChatBusySeat: '(employee seat is executing)',
      roleChatStartedAt: 'Started',
      roleChatBusyHint: 'You can leave a message without interrupting the current step; it enters the unified mailbox as immediate mail. If the employee has autonomous wake enabled and its seat is idle, the Host wakes it to handle mail first; otherwise it will be read and answered when the employee next opens its direct chat. Forcing a meeting interrupts the current work, stops the active ledger step first, then opens the chat.',
      roleMessageLabel: 'Message to this employee',
      roleMessagePlaceholder: 'Write what you want this employee to see in its mailbox…',
      roleMessageHelp: 'The message enters the unified mailbox as immediate mail. It does not interrupt the running worker or write employee memory; only an explicit memory_note on ack records it.',
      roleMessageSend: 'Leave message',
      roleMessageEmpty: 'Write a message first.',
      roleMessageLeft: 'Message saved as immediate mail. If the employee has autonomous wake enabled and its seat is idle, the Host wakes it to handle mail; otherwise it will be read and answered on the next direct chat.',
      roleForceMeeting: 'Force a meeting',
      roleForceStarted: 'Work interrupted; opening the direct chat.',
      roleForceConfirmTitle: 'Force a meeting?',
      roleForceConfirmText: 'This immediately stops the running worker. The active step will not count as done, and the task will wait for you to retry or cancel. Partial files already written are not automatically undone. After the meeting, use superteam_resume in the PM headquarters to retry or pause the task.',
      roleForceConfirmButton: 'Force meeting',
      roleForceWorking: 'Interrupting…',
      roleWorkNoticeTitle: 'This employee is working',
      roleWorkBannerPm: 'This employee is executing a task in the background (a PM-dispatched subagent). You are in its direct-chat seat, not the live worker; you can chat normally, and messages will not reach or interrupt the worker in real time. To interrupt it and talk to the employee immediately, use Force a meeting below.',
      roleWorkBlockedText: 'This employee’s autonomous seat is executing a task, so direct input is paused to avoid interfering. Leave a message here (immediate mail in the unified mailbox; if autonomous wake is enabled and the seat is idle, the Host handles it first), or force a meeting to interrupt the current step.',
      roleWorkCurrent: 'Current task',
      roleWorkStepLabel: 'Step',
      roleWorkLeaveNotice: 'Message saved as immediate mail; the current step is not interrupted, and the employee will read it from the unified mailbox later.',
      roleWorkForcedNotice: 'Work interrupted and the task is waiting for your decision. After the meeting, use superteam_resume in the PM headquarters to retry or pause it.',
      meetingButton: 'Convene',
      meetingTitle: 'Convene a multi-role meeting',
      meetingHint: 'Hosted by the PM. Each selected role sends a temporary representative who speaks only from its own charter, long-term memory and recent work records; active work is not interrupted by default.',
      meetingTopicLabel: 'Meeting topic / question',
      meetingTopicPlaceholder: 'For example: What is still missing from phase-one balance? What should come next?',
      meetingRolesLabel: 'Choose employees (2–5)',
      meetingRolesHelp: 'Up to 5 employees; each representative sees only its own memory and records.',
      meetingSelected: 'Selected',
      meetingMinRoles: 'Choose at least 2 roles.',
      meetingMaxRoles: 'Choose at most 5 roles.',
      meetingTopicRequired: 'Write the meeting topic or question first.',
      meetingInterruptLabel: 'Force-interrupt working roles before the meeting',
      meetingInterruptHelp: 'For selected roles that are working, the active step is interrupted and the task becomes needs_human; partial files are not rolled back. Afterward use superteam_resume in the PM headquarters to retry or pause.',
      meetingStart: 'Start meeting',
      meetingStartInterrupt: 'Confirm interruption and start',
      meetingRunning: 'Asking each role representative to speak…',
      meetingRunningHint: 'Each role answers from its own long-term memory and recent records; this can take a minute or two.',
      meetingResultTitle: 'Statements collected',
      meetingResultHint: 'These are the raw statements from the employee representatives.',
      meetingPmNotified: 'The statements were handed to the PM to prepare the minutes; the summary will appear in the PM headquarters.',
      meetingPmNotNotified: 'Statements were collected, but the PM could not be notified to prepare the minutes; check the PM headquarters later.',
      meetingOpenPm: 'Open PM headquarters',
      meetingInterrupted: 'Interrupted working roles',
      meetingInterruptSkipped: 'Not working; no interruption needed',
      meetingRecord: 'Meeting record saved',
      meetingFailedSpeech: 'Speech failed',
      meetingWorkingTag: 'Working',
      meetingNoRoles: 'This project has fewer than 2 employees who can attend.',
      meetingError: 'Could not start the meeting: ',
      meetingRolePrivateNote: 'Only its own memory and records',
      roleReset: 'Reset context & tidy memory',
      roleResetHint: 'Ask this employee (the primary PM is also an employee) to tidy its long-term memory, then open a fresh session and archive the old one',
      roleResetConfirmTitle: 'Reset this employee session context and tidy its memory?',
      roleResetConfirmText: 'This employee first reads and tidies its full long-term memory, then writes the consolidated version back. Only after that write-back is confirmed does a fresh blank session get created and bound to this employee (for the primary PM, the headquarters moves to it); the old session is archived, never deleted, and memory, work records, and the mailbox stay available. The PM cannot be reset while tasks are active or delivering.',
      roleResetConfirm: 'Tidy memory & reset',
      roleResetPending: 'Tidying memory and resetting…',
      roleResetFailed: 'Could not reset the context and tidy memory: ',
      roleResetDone: 'Long-term memory tidied; switched to the fresh session.',
      roleResetArchiveFailed: 'Switched to the fresh session, but the old session could not be archived and remains in the list.',
      roleStats: 'Work stats',
      roleStatsHint: 'Stats include this employee’s task-step sessions and direct-chat sessions (including archived or reset history). Tokens come from provider-reported usage in DSH session logs, not a billing statement.',
      roleWorkTime: 'Total work time',
      roleWorkSteps: 'Done / attempted steps',
      roleModelCalls: 'Model calls',
      roleToolCalls: 'Tool calls',
      roleSessions: 'Sessions counted',
      roleTokenTotal: 'Token usage (total)',
      usageLoadingNotice: 'Panel loaded; Token usage is being calculated in the background and will update automatically.',
      roleTokenInput: 'Input (uncached)',
      roleTokenOutput: 'Output',
      roleTokenCacheRead: 'Cache read',
      roleTokenCacheWrite: 'Cache write',
      roleStatsUnavailable: 'Token stats unavailable',
      durationHours: 'h',
      durationMinutes: 'm',
      durationSeconds: 's',
      roleCodename: 'Name / codename (optional)',
      roleCodenamePlaceholder: 'Leave blank to generate one, e.g. Qinghe',
      roleCodenameHelp: 'Unique in this project, used for direct-chat titles and display. It does not change the stable role id, function name or task flow. Leaving it blank generates a new codename.',
      roleWakeEnabled: 'Allow autonomous wake / claim',
      roleWakeEvery: 'Check interval (minutes)',
      roleWakeEveryUnit: 'minutes (5–1440; event-first, interval is only cooldown/fallback)',
      roleWakeHelp: 'Off by default. The Host wakes this employee only when it is its turn and a step is ready; idle checks do not call the model. Saving creates the missing direct-chat seat automatically. Its model and permissions stay scoped to the employee.',
      roleWakePm: 'The PM uses the project watch instead of per-role autonomous wake.',
      roleWakeEveryInvalid: 'Check interval must be a whole number of minutes between 5 and 1440.',
      roleWakeNeedsChat: 'Could not create the employee direct-chat seat automatically; open the chat once or check the workspace session service.',
      roleDispatchViaChat: 'Dispatch to employee chat (no subagent)',
      roleDispatchHelp: 'When checked, work steps for this employee are sent by the Host directly into its bound direct-chat seat, where the employee claims and completes them; the PM does not spawn a temporary subagent. Saving creates a missing direct-chat seat automatically, so you do not need to open it first. Independent from autonomous wake.',
      roleDispatchBadge: 'Chat dispatch',
      roleCodenameInUse: 'Another role in this project already uses that codename. Choose another, or leave it blank to generate one.',
      autonomousBadge: 'Autonomous',
      templateLastAssignable: 'A template needs at least one assignable role.',
      templateFlowAdd: 'Add a default step…',
      templateFlowRemove: 'Remove from default flow',
      templateMoveUp: 'Move up',
      templateMoveDown: 'Move down',
      templateFlowEmpty: 'No default steps yet; add an assignable role below.',
      templateFlowRequired: 'A template needs at least one default step.',
      templatePreviewTitle: 'Template preview',
      templatePreviewLoading: 'Reading template preview…',
      templatePreviewFailed: 'Could not read the template preview. Review the error and try again.',
      templateModeReplace: 'Replace roster',
      templateModeMerge: 'Merge into roster',
      templateReplaceHint: 'This project has no tasks yet: applying replaces its role roster and default flow exactly. Memory and history files of old roles are kept.',
      templateMergeHint: 'This project already has tasks: applying adds new roles, updates same-id names, charters and assignability for future work, and sets the default flow. Old roles are kept, existing task steps stay unchanged, and models on existing roles are preserved.',
      templateDiffAdd: 'Roles to add',
      templateDiffUpdate: 'Roles to update',
      templateDiffRemove: 'Roles removed from config',
      templateDiffKeep: 'Existing roles kept',
      templateDiffNone: 'No differences',
      templateModelFallbacks: 'These template model preferences are unavailable and fall back to inheriting the PM model (existing roles keep their models in merge mode):',
      templateAssignmentWarnings: 'These roles are still referenced by undelivered tasks and stay assignable:',
      templateStepsBefore: 'Default flow before',
      templateStepsAfter: 'Default flow after',
      templateTicketTypesAdded: 'Ticket types added',
      templateTicketTypesUpdated: 'Ticket types updated',
      templateTicketTypesRemoved: 'Ticket types removed',
      templateConfirmApply: 'Apply template',
    }

    const CSS = `
/* The trigger mirrors the host composer dock pills: icon + short label, quiet by default. */
.st-trigger{display:inline-flex;align-items:center;gap:6px;box-sizing:border-box;max-width:100%;padding:1px 8px;border:none;border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:20px;cursor:pointer;white-space:nowrap}
.st-trigger svg{display:block;flex:none;width:14px;height:14px}
.st-trigger:disabled{cursor:default;opacity:.55}
.st-trigger:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
@media (hover:hover){.st-trigger:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-label-primary) 7%,transparent);color:var(--dsw-alias-label-primary)}}

/* Global Superteam home page */
.st-home{--st-text:var(--dsw-alias-label-primary);--st-sub:var(--dsw-alias-label-secondary);--st-line:var(--dsw-alias-border-l2);--st-line-soft:var(--dsw-alias-border-l1);--st-base:var(--dsw-alias-bg-base);--st-card:var(--dsw-alias-bg-layer-1);--st-surface:var(--dsw-alias-bg-layer-2);--st-accent:var(--dsw-alias-brand-primary);--st-error:var(--dsw-alias-state-error-primary);--st-success:var(--dsw-alias-state-success-primary);--st-warn:var(--dsw-alias-state-warn-primary);--st-idle:var(--dsw-alias-state-idle-primary);--st-success-text:color-mix(in srgb,var(--st-success) 60%,var(--st-text));--st-warn-text:color-mix(in srgb,var(--st-warn) 60%,var(--st-text));--st-error-text:color-mix(in srgb,var(--st-error) 60%,var(--st-text));display:flex;flex-direction:column;box-sizing:border-box;width:100%;height:100%;min-height:0;overflow-y:auto;background:var(--st-base);color:var(--st-text);font-family:inherit;font-size:14px;line-height:1.5;text-align:left;overflow-wrap:break-word}
html[data-platform='darwin'] .st-home{padding-top:var(--dsh-frame-top-clearance,0px)}
.st-home *{box-sizing:border-box}
.st-home button,.st-home input,.st-home textarea{font-family:inherit}
.st-home h2,.st-home h3,.st-home p,.st-home dl,.st-home dt,.st-home dd{margin:0}
.st-home svg{display:block;flex:none}
.st-home ::selection{background:color-mix(in srgb,var(--st-accent) 18%,transparent)}
.st-home-inner{display:flex;flex-direction:column;gap:18px;width:100%;max-width:1280px;min-width:0;margin:0 auto;padding:28px 28px 40px}
.st-home-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap}
.st-home-brand{display:flex;align-items:flex-start;gap:12px;min-width:0;flex:1 1 260px}
.st-home-heading{min-width:0}
.st-home-title{font-size:22px;line-height:1.3;font-weight:600;color:var(--st-text)}
.st-home-sub{margin-top:3px;font-size:12px;line-height:1.5;color:var(--st-sub)}
.st-home-actions{display:flex;align-items:center;gap:6px;flex:none;margin-left:auto}
.st-home-layout{display:grid;grid-template-columns:minmax(220px,280px) minmax(0,1fr);gap:18px;align-items:start;min-width:0}
.st-home-projects{display:flex;flex-direction:column;gap:10px;min-width:0}
.st-home-projects-head{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:0 2px}
.st-home-project-list{display:flex;flex-direction:column;gap:8px;min-width:0}
.st-home-project{display:flex;flex-direction:column;gap:6px;width:100%;min-width:0;padding:12px 14px;border:1px solid var(--st-line);border-radius:12px;background:var(--st-card);color:var(--st-text);font-family:inherit;font-size:13px;line-height:1.5;text-align:left;cursor:pointer;transition:border-color .15s ease,background-color .15s ease}
.st-home-project:disabled{opacity:.6;cursor:default}
.st-home-project[aria-current="true"]{border-color:color-mix(in srgb,var(--st-accent) 48%,var(--st-line));background:color-mix(in srgb,var(--st-accent) 6%,var(--st-card))}
.st-home-project:focus-visible{outline:2px solid var(--st-accent);outline-offset:2px}
@media (hover:hover){.st-home-project:hover:not(:disabled){border-color:color-mix(in srgb,var(--st-text) 22%,var(--st-line))}}
.st-home-project-name{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;min-width:0;font-size:14px;font-weight:600;color:var(--st-text);overflow-wrap:anywhere}
.st-home-project-path{display:flex;align-items:flex-start;gap:5px;min-width:0;color:var(--st-sub);font-size:11px;line-height:1.5}
.st-home-project-path svg{margin-top:2px}
.st-home-project-meta{display:flex;align-items:center;gap:5px;flex-wrap:wrap}
.st-home-project-counts{font-size:11px;line-height:1.5;color:var(--st-sub)}
.st-home-detail{min-width:0;overflow:hidden;border:1px solid var(--st-line);border-radius:14px;background:var(--st-card)}
.st-home-team-head{display:flex;flex-direction:column;gap:12px;padding:18px 20px 16px}
.st-home-team-top{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;flex-wrap:wrap}
.st-home-team-copy{display:flex;flex-direction:column;gap:6px;min-width:0;flex:1 1 300px}
.st-home-team-title{font-size:20px;line-height:1.3;font-weight:600;color:var(--st-text);overflow-wrap:anywhere;outline:none}
.st-home-team-goal{font-size:13px;line-height:1.65;color:var(--st-text);white-space:pre-wrap;overflow-wrap:anywhere}
.st-home-team-goal--empty{color:var(--st-sub)}
.st-home-team-workspace{display:flex;align-items:flex-start;gap:6px;color:var(--st-sub);font-size:12px;line-height:1.5}
.st-home-team-workspace svg{margin-top:2px}
.st-home-pm{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding-top:12px;border-top:1px solid var(--st-line-soft)}
.st-home-pm-info{display:flex;align-items:center;gap:6px 10px;flex-wrap:wrap;min-width:0;font-size:12px;line-height:1.5;color:var(--st-sub)}
.st-home-inline-alert{margin:0 20px 14px}
.st-home .st-tabs{padding:0 20px}
.st-home-detail-body{display:flex;flex-direction:column;gap:16px;min-width:0;padding:18px 20px 22px;outline:none}
.st-home-detail-body:focus-visible{outline:2px solid var(--st-accent);outline-offset:4px;border-radius:8px}
.st-home-state{display:flex;align-items:center;justify-content:center;min-width:0;padding:18px 20px}
.st-home-state>.st-empty{width:100%}
.st-home .st-loader{min-height:260px}
.st-home-role-head{display:flex;align-items:flex-start;gap:10px;flex-wrap:wrap;padding:16px 20px}
.st-home-role-copy{display:flex;flex-direction:column;gap:5px;min-width:0;flex:1 1 240px}
.st-home-role-title{font-size:17px;line-height:1.35;font-weight:600;color:var(--st-text);overflow-wrap:anywhere;outline:none}
.st-home-role-meta{display:flex;align-items:center;gap:6px 10px;flex-wrap:wrap;font-size:12px;line-height:1.5;color:var(--st-sub)}
.st-home-actions .st-btn{flex:none}
.st-home-notice{display:flex;flex-direction:column;align-items:flex-start;gap:8px;min-width:0;max-width:100%}
.st-home-notice .st-alert{width:100%}
.st-home-partial{min-width:0;overflow-wrap:anywhere}
.st-home-detail-wrap{min-width:0}
.st-home-state--top{align-items:flex-start;justify-content:flex-start;padding-top:0}
.st-home-state .st-home-notice{width:100%;max-width:680px}
@media (max-width:860px){
  .st-home-inner{padding:20px 16px 32px}
  .st-home-layout{grid-template-columns:minmax(0,1fr)}
  .st-home-project-list{flex-direction:row;overflow-x:auto;padding-bottom:4px;scrollbar-width:thin}
  .st-home-project{flex:0 0 min(260px,82vw)}
}
@media (max-width:620px){
  .st-home-inner{padding:18px 14px 28px}
  .st-home .st-tabs{padding:0 16px}
  .st-home-team-head,.st-home-detail-body,.st-home-role-head{padding-left:16px;padding-right:16px}
  .st-home-inline-alert{margin-left:16px;margin-right:16px}
  .st-home-title{font-size:20px}
  .st-home-team-title{font-size:18px}
}
@media (prefers-reduced-motion:reduce){.st-home-project{transition:none}}

/* Modal shell */
.st-backdrop{position:fixed;inset:0;z-index:10000;display:flex;align-items:center;justify-content:center;padding:16px;background:color-mix(in srgb,var(--dsw-alias-bg-base) 42%,transparent);-webkit-backdrop-filter:blur(10px) brightness(.86);backdrop-filter:blur(10px) brightness(.86);animation:st-fade .16s ease-out}
.st-dialog{--st-text:var(--dsw-alias-label-primary);--st-sub:var(--dsw-alias-label-secondary);--st-line:var(--dsw-alias-border-l2);--st-line-soft:var(--dsw-alias-border-l1);--st-base:var(--dsw-alias-bg-base);--st-card:var(--dsw-alias-bg-layer-1);--st-surface:var(--dsw-alias-bg-layer-2);--st-accent:var(--dsw-alias-brand-primary);--st-error:var(--dsw-alias-state-error-primary);--st-success:var(--dsw-alias-state-success-primary);--st-warn:var(--dsw-alias-state-warn-primary);--st-idle:var(--dsw-alias-state-idle-primary);--st-success-text:color-mix(in srgb,var(--st-success) 60%,var(--st-text));--st-warn-text:color-mix(in srgb,var(--st-warn) 60%,var(--st-text));--st-error-text:color-mix(in srgb,var(--st-error) 60%,var(--st-text));position:relative;display:flex;flex-direction:column;box-sizing:border-box;width:min(1040px,calc(100vw - 32px));max-height:min(900px,calc(100vh - 32px));overflow:hidden;border:1px solid var(--st-line);border-radius:16px;background:var(--st-surface);color:var(--st-text);box-shadow:0 24px 64px color-mix(in srgb,var(--st-idle) 45%,transparent),0 2px 8px color-mix(in srgb,var(--st-idle) 28%,transparent);font-family:inherit;font-size:14px;line-height:1.5;text-align:left;overflow-wrap:break-word;animation:st-pop .18s ease-out}
.st-dialog--compact{width:min(560px,calc(100vw - 32px))}
.st-dialog:focus{outline:none}
.st-dialog *{box-sizing:border-box}
.st-dialog button,.st-dialog input,.st-dialog textarea{font-family:inherit}
.st-dialog h2,.st-dialog h3,.st-dialog p,.st-dialog dl,.st-dialog dt,.st-dialog dd{margin:0}
.st-dialog svg{display:block;flex:none}
.st-dialog ::selection{background:color-mix(in srgb,var(--st-accent) 18%,transparent)}

/* Header */
.st-header{flex:none;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:16px 24px;border-bottom:1px solid var(--st-line);background:var(--st-surface);cursor:grab;touch-action:none}
.st-brand{display:flex;align-items:center;gap:12px;min-width:0;flex:1 1 auto}
.st-brand-icon{width:34px;height:34px;border-radius:10px;display:grid;place-items:center;flex:none;background:color-mix(in srgb,var(--st-accent) 9%,var(--st-surface));border:1px solid color-mix(in srgb,var(--st-accent) 16%,var(--st-line));color:var(--st-text)}
.st-brand-text{min-width:0;flex:1 1 auto}
.st-header-title{font-size:17px;line-height:1.3;font-weight:600;color:var(--st-text);outline:none}
.st-header-sub{margin-top:2px;font-size:12px;line-height:1.45;color:var(--st-sub);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%}
.st-header-actions{display:flex;align-items:center;gap:6px;flex:none;margin-left:auto}
.st-detail-id{display:flex;align-items:center;gap:10px;min-width:0;flex:1 1 auto}
.st-detail-name{font-size:16px;line-height:1.3;font-weight:600;color:var(--st-text);overflow-wrap:anywhere;outline:none}
.st-detail-sub{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:2px;font-size:12px;line-height:1.4;color:var(--st-sub)}
.st-back{flex:none}
.st-refresh-label{display:inline}

/* Tabs */
.st-tabs{flex:none;display:flex;align-items:stretch;gap:22px;padding:0 24px;overflow-x:auto;background:var(--st-surface);border-bottom:1px solid var(--st-line);scrollbar-width:none}
.st-tabs::-webkit-scrollbar{display:none}
.st-tab{position:relative;display:inline-flex;align-items:center;gap:6px;flex:none;height:44px;padding:0;border:none;border-radius:0;background:transparent;color:var(--st-sub);font-size:14px;font-weight:500;line-height:1.4;cursor:pointer;white-space:nowrap;transition:color .15s ease}
.st-tab[aria-selected="true"]{color:var(--st-text)}
.st-tab[aria-selected="true"]::after{content:"";position:absolute;left:0;right:0;bottom:-1px;height:2px;border-radius:2px 2px 0 0;background:var(--st-accent)}
.st-tab:focus-visible{outline:2px solid var(--st-accent);outline-offset:-4px;border-radius:6px}
.st-tab:disabled{opacity:.5;cursor:not-allowed}
@media (hover:hover){.st-tab:hover:not(:disabled){color:var(--st-text)}}
.st-tab-count{display:inline-flex;align-items:center;justify-content:center;min-width:18px;height:18px;padding:0 5px;border-radius:999px;background:color-mix(in srgb,var(--st-text) 6%,transparent);color:var(--st-sub);font-size:11px;font-weight:500;line-height:1;font-variant-numeric:tabular-nums}
.st-tab[aria-selected="true"] .st-tab-count{background:color-mix(in srgb,var(--st-accent) 10%,transparent);color:var(--st-text)}
.st-tab-dot{width:6px;height:6px;border-radius:50%;flex:none;background:var(--st-idle)}
.st-tab-dot--success{background:var(--st-success)}
.st-tab-dot--warn{background:var(--st-warn)}
.st-tab-dot--idle{background:var(--st-idle)}

/* Body and progress */
.st-progress{flex:none;height:2px;position:relative;z-index:2;overflow:hidden;background:transparent}
.st-progress-bar{height:100%;width:40%;border-radius:2px;background:var(--st-accent);opacity:0;transition:opacity .15s ease}
.st-progress.is-active .st-progress-bar{opacity:1;animation:st-progress 1.15s ease-in-out infinite}
.st-body{flex:1 1 auto;min-height:0;overflow-y:auto;scrollbar-gutter:stable;display:flex;flex-direction:column;gap:16px;padding:24px;background:var(--st-base);overscroll-behavior:contain}
.st-tab-panel{display:flex;flex-direction:column;gap:16px;min-width:0;outline:none}
.st-tab-panel--tasks{gap:12px}
.st-tab-panel:focus-visible{outline:2px solid var(--st-accent);outline-offset:4px;border-radius:8px}
.st-panel-stack{display:grid;grid-template-columns:minmax(0,1fr);align-items:start;min-width:0}
.st-panel-stack>.st-tab-panel{grid-area:1 / 1;min-width:0}
.st-tab-panel--ghost{visibility:hidden;pointer-events:none}

/* Cards and sections */
.st-card{min-width:0;padding:18px;border:1px solid var(--st-line);border-radius:12px;background:var(--st-card)}
.st-card-head{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:12px}
.st-card-title{display:flex;align-items:center;gap:8px;font-size:15px;font-weight:600;line-height:1.4;color:var(--st-text);outline:none}
.st-card-title svg{color:var(--st-sub)}
.st-card-actions{display:flex;align-items:center;justify-content:flex-start;gap:8px;flex-wrap:wrap;margin-top:14px}
.st-section-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap}
.st-section-title{display:flex;align-items:center;gap:8px;font-size:15px;font-weight:600;line-height:1.4;color:var(--st-text);outline:none}
.st-section-desc{margin-top:4px;font-size:12px;line-height:1.6;color:var(--st-sub)}
.st-lead{margin-bottom:12px;font-size:13px;line-height:1.65;color:var(--st-text)}
.st-muted{font-size:12px;line-height:1.6;color:var(--st-sub)}
.st-eyebrow{margin-bottom:4px;font-size:12px;line-height:1.4;color:var(--st-sub)}
.st-hero-title{margin-bottom:8px;font-size:22px;line-height:1.3;font-weight:600;color:var(--st-text);overflow-wrap:anywhere}
.st-hero-goal{margin-bottom:14px;font-size:14px;line-height:1.65;color:var(--st-text);white-space:pre-wrap;overflow-wrap:anywhere}
.st-hero-goal--empty{color:var(--st-sub)}
.st-hero-workspace{display:flex;align-items:flex-start;gap:6px;color:var(--st-sub);font-size:12px;line-height:1.5}
.st-hero-workspace svg{margin-top:2px;color:var(--st-sub)}
.st-mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,"Liberation Mono",monospace;font-size:12px;overflow-wrap:anywhere}
.st-code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,"Liberation Mono",monospace;font-size:12px;color:var(--st-sub)}
.st-id{display:inline-flex;align-items:center;padding:1px 6px;border-radius:4px;background:color-mix(in srgb,var(--st-text) 6%,transparent);color:var(--st-sub);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,"Liberation Mono",monospace;font-size:11px;line-height:1.5;white-space:nowrap}
.st-kv{display:grid;grid-template-columns:minmax(0,120px) minmax(0,1fr);gap:8px 16px;font-size:13px;line-height:1.6}
.st-kv dt{color:var(--st-sub);font-size:12px}
.st-kv dd{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0;color:var(--st-text);overflow-wrap:anywhere}
.st-kv-inline{font-size:12px;color:var(--st-sub)}
.st-help+.st-kv,.st-kv+.st-help,.st-kv+.st-banner{margin-top:12px}

/* Badges */
.st-badge{display:inline-flex;align-items:center;gap:5px;max-width:100%;padding:2px 8px;border:1px solid transparent;border-radius:999px;font-size:11px;font-weight:500;line-height:1.55;white-space:nowrap;vertical-align:middle}
.st-badge-dot{width:6px;height:6px;border-radius:50%;flex:none;background:currentColor}
.st-badge--neutral{color:var(--st-sub);background:color-mix(in srgb,var(--st-text) 5%,transparent);border-color:var(--st-line-soft)}
.st-badge--accent{color:var(--st-accent);background:color-mix(in srgb,var(--st-accent) 9%,transparent);border-color:color-mix(in srgb,var(--st-accent) 18%,transparent)}
.st-badge--success{color:var(--st-success-text);background:color-mix(in srgb,var(--st-success) 10%,transparent);border-color:color-mix(in srgb,var(--st-success) 22%,transparent)}
.st-badge--warn{color:var(--st-warn-text);background:color-mix(in srgb,var(--st-warn) 11%,transparent);border-color:color-mix(in srgb,var(--st-warn) 24%,transparent)}
.st-badge--error{color:var(--st-error-text);background:color-mix(in srgb,var(--st-error) 9%,transparent);border-color:color-mix(in srgb,var(--st-error) 22%,transparent)}

/* Buttons */
.st-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;box-sizing:border-box;height:36px;padding:0 14px;border:1px solid transparent;border-radius:8px;background:transparent;color:var(--st-text);font-family:inherit;font-size:13px;font-weight:500;line-height:1.2;cursor:pointer;white-space:nowrap;text-decoration:none;user-select:none;transition:background-color .15s ease,border-color .15s ease,color .15s ease,opacity .15s ease}
.st-btn:disabled,.st-btn[aria-disabled="true"]{opacity:.45;cursor:not-allowed}
.st-btn[aria-disabled="true"]{pointer-events:none}
.st-btn:focus-visible{outline:2px solid var(--st-accent);outline-offset:2px}
.st-btn--primary{background:var(--st-accent);border-color:var(--st-accent);color:var(--st-base)}
.st-btn--secondary{background:var(--st-card);border-color:var(--st-line);color:var(--st-text)}
.st-btn--reset{background:color-mix(in srgb,var(--st-accent) 16%,var(--st-card));border-color:color-mix(in srgb,var(--st-accent) 50%,var(--st-line));color:var(--st-text);font-weight:600}
.st-btn--reset>svg{color:var(--st-accent)}
.st-btn--reset:hover:not(:disabled){background:color-mix(in srgb,var(--st-accent) 24%,var(--st-card));border-color:color-mix(in srgb,var(--st-accent) 65%,var(--st-line))}
.st-btn--ghost{background:transparent;border-color:transparent;color:var(--st-sub)}
.st-btn--danger{background:color-mix(in srgb,var(--st-error) 7%,var(--st-card));border-color:color-mix(in srgb,var(--st-error) 30%,var(--st-line));color:var(--st-error-text)}
.st-btn--danger>svg{color:var(--st-error)}
.st-btn--danger-ghost{background:transparent;border-color:transparent;color:var(--st-error-text)}
.st-btn--sm{height:28px;padding:0 10px;border-radius:7px;font-size:12px;gap:5px}
.st-btn--lg{height:36px;padding:0 14px;font-size:13px}
.st-btn--icon{width:32px;height:32px;padding:0;flex:none}
.st-btn--icon.st-btn--sm{width:28px;height:28px}
@media (hover:hover){
  .st-btn--primary:hover:not(:disabled){background:color-mix(in srgb,var(--st-accent) 86%,var(--st-surface));border-color:color-mix(in srgb,var(--st-accent) 86%,var(--st-surface))}
  .st-btn--secondary:hover:not(:disabled){background:color-mix(in srgb,var(--st-text) 4%,var(--st-card));border-color:color-mix(in srgb,var(--st-text) 18%,var(--st-line))}
  .st-btn--ghost:hover:not(:disabled){background:color-mix(in srgb,var(--st-text) 6%,transparent);color:var(--st-text)}
  .st-btn--danger:hover:not(:disabled){background:color-mix(in srgb,var(--st-error) 12%,var(--st-card));border-color:color-mix(in srgb,var(--st-error) 45%,var(--st-line))}
  .st-btn--danger-ghost:hover:not(:disabled){background:color-mix(in srgb,var(--st-error) 8%,transparent)}
}

/* Alerts, banners, empty states, loaders */
.st-alert{display:flex;align-items:flex-start;gap:10px;padding:12px 14px;border:1px solid color-mix(in srgb,var(--st-error) 32%,var(--st-line));border-radius:10px;background:color-mix(in srgb,var(--st-error) 7%,var(--st-card));color:var(--st-text);font-size:13px;line-height:1.6;white-space:pre-wrap;overflow-wrap:anywhere}
.st-alert>svg{margin-top:2px;color:var(--st-error)}
.st-alert:focus-visible{outline:2px solid var(--st-accent);outline-offset:2px}
.st-banner{display:flex;align-items:flex-start;gap:10px;padding:10px 12px;border:1px solid var(--st-line-soft);border-radius:10px;background:color-mix(in srgb,var(--st-text) 4%,transparent);color:var(--st-sub);font-size:12px;line-height:1.6}
.st-banner>svg{margin-top:2px}
.st-banner-line{display:block}
.st-banner-line+.st-banner-line{margin-top:2px}
.st-banner--success{border-color:color-mix(in srgb,var(--st-success) 22%,var(--st-line));background:color-mix(in srgb,var(--st-success) 8%,var(--st-card));color:var(--st-text)}
.st-banner--success>svg{color:var(--st-success)}
.st-banner--warn{border-color:color-mix(in srgb,var(--st-warn) 24%,var(--st-line));background:color-mix(in srgb,var(--st-warn) 8%,var(--st-card));color:var(--st-text)}
.st-banner--warn>svg{color:var(--st-warn)}
.st-banner--neutral{border-color:var(--st-line-soft);background:color-mix(in srgb,var(--st-text) 4%,transparent);color:var(--st-sub)}
.st-reset-confirm{display:flex;flex-direction:column;gap:10px;padding:12px 14px;border:1px solid color-mix(in srgb,var(--st-accent) 26%,var(--st-line));border-radius:10px;background:color-mix(in srgb,var(--st-accent) 6%,var(--st-card));color:var(--st-text);font-size:12px;line-height:1.6}
.st-reset-confirm-title{font-weight:650}
.st-reset-confirm-actions{display:flex;flex-wrap:wrap;gap:8px}
.st-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;min-width:0;padding:32px 18px;border:1px dashed var(--st-line);border-radius:12px;background:color-mix(in srgb,var(--st-text) 2%,transparent);color:var(--st-sub);text-align:center}
.st-empty--large{padding:52px 24px;border-style:solid;border-color:var(--st-line);border-radius:14px;background:var(--st-card)}
.st-empty-icon{display:grid;place-items:center;width:40px;height:40px;flex:none;border-radius:12px;background:color-mix(in srgb,var(--st-text) 5%,transparent);color:var(--st-sub)}
.st-empty-title{font-size:14px;font-weight:500;line-height:1.45;color:var(--st-text)}
.st-empty--large .st-empty-title{font-size:16px;font-weight:600}
.st-empty-text{max-width:440px;font-size:12px;line-height:1.65;color:var(--st-sub);white-space:pre-wrap;overflow-wrap:anywhere}
.st-empty-workspace{display:flex;align-items:center;justify-content:center;gap:6px;margin-top:8px;color:var(--st-sub)}
.st-empty .st-btn{margin-top:6px}
.st-loader{display:flex;flex:1 1 auto;flex-direction:column;align-items:center;justify-content:center;gap:10px;min-height:220px;padding:56px 16px;color:var(--st-sub);font-size:13px;line-height:1.5}
.st-state-fill{display:flex;flex:1 1 auto;align-items:center;justify-content:center;min-height:0}
.st-state-fill>.st-empty{width:100%;max-width:680px}
.st-spinner{width:20px;height:20px;border:2px solid color-mix(in srgb,var(--st-text) 14%,transparent);border-top-color:var(--st-accent);border-radius:50%;animation:st-spin .8s linear infinite}

/* Role form */
.st-form-card{display:flex;flex-direction:column;gap:14px;min-width:0;padding:18px;border:1px solid color-mix(in srgb,var(--st-accent) 22%,var(--st-line));border-radius:12px;background:var(--st-card)}
.st-form-head{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.st-form-title{font-size:14px;font-weight:600;line-height:1.4;color:var(--st-text)}
.st-form-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:14px 16px;align-items:start}
.st-field{display:flex;flex-direction:column;gap:6px;min-width:0}
.st-field--inline{flex-direction:row;align-items:center;gap:8px;flex-wrap:wrap}
.st-wake-row{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px;min-width:0}
.st-input--short{width:96px}
.st-field--full{grid-column:1 / -1}
.st-label{font-size:12px;font-weight:500;line-height:1.4;color:var(--st-sub)}
.st-input{width:100%;min-width:0;height:36px;padding:0 10px;border:1px solid var(--st-line);border-radius:8px;background:var(--st-base);color:var(--st-text);font-family:inherit;font-size:13px;line-height:1.4;outline:none;transition:border-color .15s ease,box-shadow .15s ease,background-color .15s ease}
textarea.st-input{height:auto;min-height:96px;padding:9px 10px;line-height:1.6;resize:vertical}
.st-input::placeholder{color:var(--st-sub)}
.st-input:focus{border-color:var(--st-accent);box-shadow:0 0 0 3px color-mix(in srgb,var(--st-accent) 14%,transparent)}
.st-input:disabled{opacity:.55;cursor:not-allowed;background:color-mix(in srgb,var(--st-text) 3%,var(--st-base))}
.st-input--minutes{width:110px;text-align:right;font-variant-numeric:tabular-nums}
@media (hover:hover){.st-input:hover:not(:disabled){border-color:color-mix(in srgb,var(--st-text) 20%,var(--st-line))}}
.st-help{font-size:12px;line-height:1.6;color:var(--st-sub)}
.st-check-row{display:flex;flex-wrap:wrap;align-items:center;gap:10px 20px;min-height:36px}
.st-check{display:inline-flex;align-items:center;gap:8px;font-size:13px;line-height:1.5;color:var(--st-text);cursor:pointer;user-select:none}
.st-check input{width:16px;height:16px;margin:0;flex:none;accent-color:var(--st-accent);cursor:pointer}
.st-check input:focus-visible{outline:2px solid var(--st-accent);outline-offset:2px}
.st-check--disabled{color:var(--st-sub);opacity:.7;cursor:not-allowed}
.st-check--disabled input{cursor:not-allowed}
.st-form-actions{display:flex;align-items:center;justify-content:flex-end;gap:8px;flex-wrap:wrap;padding-top:2px}
.st-model-picker-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0}
.st-model-picker-row .st-select{flex:1 1 240px;min-width:0}
.st-model-picker-row .st-btn{flex:none}

/* Team templates */
.st-template-list{display:flex;flex-direction:column;gap:10px;min-width:0}
.st-template-row{display:flex;flex-direction:column;gap:10px;min-width:0;padding:16px;border:1px solid var(--st-line);border-radius:12px;background:var(--st-card)}
.st-template-head{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;flex-wrap:wrap}
.st-template-name{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0;font-size:15px;font-weight:600;line-height:1.4;color:var(--st-text);overflow-wrap:anywhere}
.st-template-desc{font-size:12px;line-height:1.65;color:var(--st-sub);overflow-wrap:anywhere}
.st-template-meta{display:flex;align-items:center;gap:6px 10px;flex-wrap:wrap;min-width:0;font-size:12px;line-height:1.5;color:var(--st-sub)}
.st-template-actions{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.st-template-editor{display:flex;flex-direction:column;gap:14px;min-width:0}
.st-template-editor-head{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;flex-wrap:wrap}
.st-template-editor-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px 14px;align-items:start;min-width:0}
.st-flow-step{display:inline-flex;align-items:center;gap:2px;height:28px;padding:0 4px 0 8px;border:1px solid var(--st-line-soft);border-radius:7px;background:color-mix(in srgb,var(--st-text) 4%,transparent);color:var(--st-text);font-size:12px;line-height:1.4;white-space:nowrap}
.st-flow-step-label{padding-right:2px}
.st-flow-step-btn{display:inline-grid;place-items:center;width:20px;height:20px;padding:0;border:none;border-radius:4px;background:transparent;color:var(--st-sub);font:inherit;font-size:12px;line-height:1;cursor:pointer}
.st-flow-step-btn:disabled{opacity:.3;cursor:not-allowed}
.st-flow-step-btn:focus-visible{outline:2px solid var(--st-accent);outline-offset:1px}
@media (hover:hover){.st-flow-step-btn:hover:not(:disabled){background:color-mix(in srgb,var(--st-text) 8%,transparent);color:var(--st-text)}}
.st-template-diff{display:flex;flex-direction:column;gap:12px;min-width:0}
.st-template-diff-row{display:flex;flex-direction:column;gap:6px;min-width:0}
.st-template-diff-label{font-size:12px;font-weight:500;line-height:1.4;color:var(--st-sub)}
.st-template-diff-values{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0;font-size:12px;line-height:1.5;color:var(--st-text)}
.st-template-chip{display:inline-flex;align-items:center;gap:4px;max-width:100%;padding:2px 8px;border:1px solid var(--st-line-soft);border-radius:6px;background:color-mix(in srgb,var(--st-text) 4%,transparent);color:var(--st-text);font-size:12px;line-height:1.55;white-space:nowrap}
.st-template-chip--add{border-color:color-mix(in srgb,var(--st-success) 24%,var(--st-line));background:color-mix(in srgb,var(--st-success) 8%,var(--st-card))}
.st-template-chip--remove{border-color:color-mix(in srgb,var(--st-error) 24%,var(--st-line));background:color-mix(in srgb,var(--st-error) 5%,var(--st-card))}
.st-template-preview-actions{display:flex;align-items:center;justify-content:flex-end;gap:8px;flex-wrap:wrap}
.st-preinit-templates{display:flex;flex-direction:column;gap:16px;min-width:0}

/* Default workflow */
.st-flow{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:12px;line-height:1.5;color:var(--st-sub)}
.st-flow-label{font-weight:500;color:var(--st-sub);margin-right:2px}
.st-flow-chip{display:inline-flex;align-items:center;height:24px;padding:0 8px;border:1px solid var(--st-line-soft);border-radius:6px;background:color-mix(in srgb,var(--st-text) 4%,transparent);color:var(--st-text);font-size:12px;white-space:nowrap}
.st-flow-arrow{color:var(--st-idle)}

/* Role list */
.st-role-list{display:flex;flex-direction:column;gap:8px;min-width:0}
.st-role-row{display:flex;align-items:center;gap:12px 16px;flex-wrap:wrap;min-width:0;padding:14px 16px;border:1px solid var(--st-line);border-radius:12px;background:var(--st-card);transition:border-color .15s ease,background-color .15s ease}
@media (hover:hover){.st-role-row:hover{border-color:color-mix(in srgb,var(--st-accent) 18%,var(--st-line))}}
.st-role-avatar{display:grid;place-items:center;width:36px;height:36px;flex:none;overflow:hidden;border:1px solid color-mix(in srgb,var(--st-accent) 16%,var(--st-line));border-radius:10px;background:color-mix(in srgb,var(--st-accent) 9%,var(--st-card));color:var(--st-text);font-size:14px;font-weight:600;line-height:1}
.st-role-avatar--lead{border-color:var(--st-accent);background:var(--st-accent);color:var(--st-base)}
.st-role-main{flex:1 1 220px;min-width:0}
.st-role-name{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:14px;font-weight:500;line-height:1.4;color:var(--st-text);overflow-wrap:anywhere}
.st-codename{font-weight:600;color:var(--st-text)}
.st-role-function{font-size:12px;font-weight:400;color:var(--st-sub)}
.st-role-meta{display:flex;align-items:center;gap:5px 10px;flex-wrap:wrap;margin-top:6px;font-size:12px;line-height:1.5;color:var(--st-sub)}
.st-role-stats{display:flex;align-items:center;gap:4px 10px;flex-wrap:wrap;margin-top:4px;font-size:11px;line-height:1.5;color:var(--st-sub)}
.st-role-flag{display:inline-flex;align-items:center;gap:4px;font-size:12px;line-height:1.5;color:var(--st-sub)}
.st-role-model{display:flex;flex:0 1 210px;flex-direction:column;gap:2px;min-width:0}
.st-mini-label{font-size:11px;line-height:1.4;color:var(--st-sub)}
.st-model-value{display:flex;align-items:center;gap:5px;flex-wrap:wrap;font-size:12px;line-height:1.5;color:var(--st-text);overflow-wrap:anywhere}
.st-model-value .st-code{color:var(--st-text)}
.st-model-value--muted{color:var(--st-sub)}
.st-role-actions{display:flex;align-items:center;gap:6px;flex:none;flex-wrap:wrap;margin-left:auto}

/* Key-value meta grids */
.st-meta-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px 16px}
.st-meta-item{display:flex;flex-direction:column;gap:3px;min-width:0}
.st-meta-label{font-size:11px;line-height:1.4;color:var(--st-sub)}
.st-meta-value{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0;font-size:13px;line-height:1.5;color:var(--st-text);overflow-wrap:anywhere}
.st-tick-hint{margin-top:12px}
.st-tick-card .st-banner{margin-top:12px}
.st-tick-controls{display:flex;align-items:flex-end;gap:12px 16px;flex-wrap:wrap;margin-top:16px;padding-top:16px;border-top:1px solid var(--st-line-soft)}
.st-tick-field{display:flex;flex-direction:column;gap:6px}
.st-input-wrap{display:inline-flex;align-items:center;gap:6px}
.st-input-suffix{font-size:12px;color:var(--st-sub);white-space:nowrap}
.st-tick-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}

/* Overview stats and focus list */
.st-stat-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(105px,1fr));gap:10px}
.st-task-stats{grid-template-columns:repeat(auto-fit,minmax(96px,1fr));gap:8px}
.st-task-stats .st-stat{padding:8px 12px;gap:2px;border-radius:10px}
.st-task-stats .st-stat-label{font-size:11px}
.st-task-stats .st-stat-value{font-size:18px;line-height:1.25}
.st-overview-stats .st-stat{padding:10px 12px;border-color:var(--st-line-soft);background:var(--st-surface)}
.st-stat{display:flex;flex-direction:column;gap:4px;min-width:0;padding:12px 14px;border:1px solid var(--st-line);border-radius:10px;background:var(--st-card)}
.st-stat-label{font-size:12px;line-height:1.4;color:var(--st-sub)}
.st-stat-value{font-size:24px;line-height:1.2;font-weight:600;color:var(--st-text);font-variant-numeric:tabular-nums}
.st-text-accent{color:var(--st-accent)}
.st-text-success{color:var(--st-success-text)}
.st-text-warn{color:var(--st-warn-text)}
.st-text-error{color:var(--st-error-text)}
.st-focus-list{display:flex;flex-direction:column;min-width:0}
.st-focus-item{display:flex;flex-direction:column;gap:6px;min-width:0;padding:12px 0;border-top:1px solid var(--st-line-soft)}
.st-focus-item:first-child{padding-top:0;border-top:none}
.st-focus-item:last-child{padding-bottom:0}
.st-item-head{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;flex-wrap:wrap}
.st-item-title{display:flex;align-items:baseline;gap:6px;flex:1 1 200px;flex-wrap:wrap;min-width:0;font-size:13px;font-weight:500;line-height:1.5;color:var(--st-text);overflow-wrap:anywhere}
.st-item-meta{display:flex;align-items:center;gap:5px 10px;flex-wrap:wrap;font-size:12px;line-height:1.5;color:var(--st-sub)}

/* Task rows */
.st-task-toolbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.st-ticket-controls{display:flex;flex-direction:column;gap:10px;min-width:0;padding:12px 14px;border:1px solid var(--st-line);border-radius:12px;background:var(--st-card)}
.st-ticket-controls .st-task-search{flex:1 1 260px}
.st-ticket-controls .st-task-filter{flex:0 1 160px;min-width:140px}
.st-ticket-controls .st-view-name,.st-ticket-controls .st-view-select{flex:0 1 190px;min-width:150px}
.st-task-search{flex:1 1 220px;min-width:0}
.st-task-filter{flex:0 1 170px;min-width:150px}
.st-select{cursor:pointer}
.st-task-scroll{min-width:0;padding-right:0}
.st-task-list{display:flex;flex-direction:column;gap:10px;min-width:0}
.st-task-row{display:flex;flex-direction:column;gap:7px;min-width:0;padding:12px 14px;border:1px solid var(--st-line);border-radius:11px;background:var(--st-card);transition:border-color .15s ease,background-color .15s ease}
.st-task-row.is-expanded{border-color:color-mix(in srgb,var(--st-accent) 30%,var(--st-line))}
.st-task-row .st-item-head{align-items:center}
.st-task-row .st-item-title{font-size:13.5px;font-weight:600;line-height:1.45}
.st-task-row .st-id{background:color-mix(in srgb,var(--st-accent) 11%,transparent);color:var(--st-text);font-weight:600}
.st-task-title-btn{appearance:none;min-width:0;max-width:100%;padding:0;border:0;background:transparent;color:inherit;font:inherit;font-weight:inherit;line-height:inherit;text-align:left;cursor:pointer;overflow-wrap:anywhere}
.st-task-title-btn:hover{color:var(--st-accent);text-decoration:underline}
.st-task-title-btn:focus-visible{outline:2px solid var(--st-accent);outline-offset:2px;border-radius:4px}
.st-task-expand{display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;flex:none;padding:0;border:1px solid transparent;border-radius:6px;background:transparent;color:var(--st-sub);font-family:inherit;font-size:12px;line-height:1;cursor:pointer}
.st-task-expand:hover{background:color-mix(in srgb,var(--st-text) 7%,transparent);color:var(--st-text)}
.st-task-expand:focus-visible{outline:2px solid var(--st-accent);outline-offset:1px}
.st-task-link{appearance:none;padding:0;border:0;background:transparent;color:var(--st-accent);font:inherit;cursor:pointer;text-decoration:underline;text-underline-offset:2px}
.st-task-link:hover{color:var(--st-text)}
.st-task-expanded{display:flex;flex-direction:column;gap:10px;min-width:0;margin-top:2px;padding:12px;border:1px solid color-mix(in srgb,var(--st-accent) 18%,var(--st-line-soft));border-radius:10px;background:color-mix(in srgb,var(--st-card) 82%,var(--st-surface))}
.st-task-expanded-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:8px}
.st-task-expanded .st-record-field{padding:8px 10px;background:var(--st-surface)}
.st-task-expanded-meta{grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:8px}
.st-task-expanded-meta .st-meta-item{padding:9px 11px;border:1px solid var(--st-line-soft);border-radius:9px;background:color-mix(in srgb,var(--st-card) 70%,var(--st-surface))}
.st-task-expanded-meta .st-meta-label{font-size:10.5px;letter-spacing:.02em}
.st-task-expanded-block{display:flex;flex-direction:column;gap:5px;min-width:0}
.st-task-label-list{display:flex;align-items:center;gap:5px;flex-wrap:wrap;min-width:0}
.st-task-label{display:inline-flex;align-items:center;min-height:22px;padding:1px 8px;border:1px solid var(--st-line-soft);border-radius:999px;background:color-mix(in srgb,var(--st-text) 5%,transparent);font-size:11px;line-height:1.4;color:var(--st-sub);white-space:nowrap}
.st-task-version-link{appearance:none;font-family:inherit;font-weight:500;cursor:pointer}
.st-task-version-link:hover{border-color:color-mix(in srgb,var(--st-accent) 45%,var(--st-line));background:color-mix(in srgb,var(--st-accent) 14%,transparent)}
.st-task-row .st-item-meta{font-size:11.5px;gap:4px 8px}
.st-task-row .st-item-meta .st-btn{margin-left:auto}
.st-version-tag{display:inline-flex;align-items:center;min-height:24px;padding:1px 8px;border:1px solid color-mix(in srgb,var(--st-accent) 26%,var(--st-line));border-radius:999px;background:color-mix(in srgb,var(--st-accent) 8%,transparent);color:var(--st-text);font-size:11px;line-height:1.5;white-space:nowrap}
@media (hover:hover){.st-task-row:hover{border-color:color-mix(in srgb,var(--st-accent) 28%,var(--st-line));background:color-mix(in srgb,var(--st-card) 95%,var(--st-accent))}}
.st-task-question{display:flex;align-items:flex-start;gap:8px;padding:10px 12px;border:1px solid color-mix(in srgb,var(--st-warn) 24%,var(--st-line));border-radius:8px;background:color-mix(in srgb,var(--st-warn) 7%,var(--st-card));color:var(--st-text);font-size:12px;line-height:1.6;white-space:pre-wrap;overflow-wrap:anywhere}
.st-task-question>svg{margin-top:2px;color:var(--st-warn)}

/* Task views */
.st-task-views{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.st-view-switch{display:inline-flex;align-items:center;gap:2px;padding:2px;border:1px solid var(--st-line);border-radius:9px;background:var(--st-card)}
.st-view-switch-btn{appearance:none;border:0;border-radius:7px;background:transparent;color:var(--st-sub);padding:5px 10px;font-size:12px;line-height:1.4;font-weight:500;cursor:pointer}
.st-view-switch-btn:hover{color:var(--st-text)}
.st-view-switch-btn.is-active{background:color-mix(in srgb,var(--st-accent) 14%,var(--st-surface));color:var(--st-text)}
.st-view-switch-btn:focus-visible{outline:2px solid var(--st-accent);outline-offset:1px}
.st-view-name,.st-view-select{flex:0 1 220px;min-width:160px}
.st-field-filters{display:flex;flex-direction:column;gap:10px;min-width:0;padding:12px 14px;border:1px solid var(--st-line);border-radius:10px;background:var(--st-surface)}
.st-field-filters-summary{cursor:pointer;font-size:12px;font-weight:600;line-height:1.5;color:var(--st-text)}
.st-shared-views{padding-top:2px}
.st-field-manager{min-width:0}
.st-field-manager-summary{display:inline-flex;align-items:center;gap:6px;padding:6px 10px;border:1px solid var(--st-line);border-radius:8px;background:var(--st-card);cursor:pointer;font-size:12px;font-weight:500;line-height:1.5;color:var(--st-sub);user-select:none}
.st-field-manager-summary::-webkit-details-marker{display:none}
.st-field-manager-summary::before{content:"▸";font-size:10px;color:var(--st-sub)}
.st-field-manager-summary:focus-visible{outline:2px solid var(--st-accent);outline-offset:1px}
.st-field-manager[open]{display:flex;flex-direction:column;gap:12px;padding:14px;border:1px solid var(--st-line);border-radius:12px;background:var(--st-card)}
.st-field-manager[open] .st-field-manager-summary{padding:0;border:none;background:transparent;color:var(--st-text);font-weight:600}
.st-field-manager[open] .st-field-manager-summary::before{display:none}
.st-field-list{display:flex;flex-direction:column;gap:8px;min-width:0}
.st-field-row{display:flex;flex-direction:column;gap:4px;min-width:0;padding:10px 12px;border:1px solid var(--st-line-soft);border-radius:10px}
.st-field-form{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px 12px;align-items:end;min-width:0}
.st-field-form--three{grid-template-columns:repeat(3,minmax(0,1fr))}
.st-field-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.st-task-board{display:grid;grid-template-columns:repeat(auto-fit,minmax(232px,1fr));gap:10px;align-items:start;min-width:0}
.st-board-col{display:flex;flex-direction:column;gap:8px;min-width:0;padding:10px;border:1px solid var(--st-line);border-radius:12px;background:var(--st-surface)}
.st-board-col-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
.st-board-col-title{margin:0;font-size:12px;font-weight:600;line-height:1.5;color:var(--st-text)}
.st-board-count{display:inline-flex;align-items:center;justify-content:center;min-width:22px;height:20px;padding:0 6px;border-radius:999px;background:color-mix(in srgb,var(--st-text) 8%,transparent);font-size:11px;color:var(--st-sub);font-variant-numeric:tabular-nums}
.st-board-cards{display:flex;flex-direction:column;gap:8px;min-width:0}
.st-board-empty{margin:0;padding:10px 4px;font-size:12px;line-height:1.5;color:var(--st-sub);text-align:center}
.st-board-card{display:flex;flex-direction:column;gap:6px;min-width:0}
.st-board-card[draggable="true"]:hover .st-task-row{border-color:color-mix(in srgb,var(--st-accent) 35%,var(--st-line))}
.st-board-move{display:block;min-width:0}
.st-board-move .st-input{height:30px;padding:0 8px;font-size:12px}
.st-move-field{display:flex;flex-direction:column;gap:6px;min-width:0}
.st-move-label{display:block;font-size:12px;font-weight:500;line-height:1.5;color:var(--st-text)}
.st-move-options{display:flex;flex-wrap:wrap;gap:6px}

/* Version workbench */
.st-version-detail{position:relative;display:flex;flex-direction:column;gap:16px;padding:18px 18px 18px 22px;border:1px solid color-mix(in srgb,var(--st-accent) 26%,var(--st-line));border-left:3px solid color-mix(in srgb,var(--st-accent) 65%,var(--st-line));border-radius:12px;background:color-mix(in srgb,var(--st-card) 82%,var(--st-surface));box-shadow:0 6px 18px color-mix(in srgb,var(--st-text) 5%,transparent)}
.st-version-detail > .st-card-head{margin-bottom:0;align-items:flex-start}
.st-version-detail > .st-card-head .st-card-title{flex:1 1 240px;font-size:15px}
.st-version-detail .st-card-actions{justify-content:flex-end;margin-top:-4px}
.st-version-list{display:flex;flex-direction:column;gap:8px;min-width:0}
.st-version-table-head,.st-version-row{display:grid;grid-template-columns:minmax(180px,2.1fr) minmax(78px,.75fr) minmax(108px,1fr) minmax(64px,.65fr) minmax(92px,.95fr);gap:10px 12px;align-items:center;min-width:0}
.st-version-table-head{padding:2px 12px 0;font-size:11px;font-weight:500;line-height:1.4;color:var(--st-sub)}
.st-version-row{width:100%;min-height:52px;padding:10px 12px;border:1px solid var(--st-line);border-radius:10px;background:var(--st-card);color:var(--st-text);font-family:inherit;font-size:12px;line-height:1.5;text-align:left;cursor:pointer;transition:border-color .15s ease,background-color .15s ease,box-shadow .15s ease}
.st-version-row:hover{border-color:color-mix(in srgb,var(--st-accent) 30%,var(--st-line));background:color-mix(in srgb,var(--st-card) 96%,var(--st-accent))}
.st-version-row.is-selected{border-color:color-mix(in srgb,var(--st-accent) 45%,var(--st-line));background:color-mix(in srgb,var(--st-accent) 7%,var(--st-card));box-shadow:inset 3px 0 0 var(--st-accent)}
.st-version-row:focus-visible{outline:2px solid var(--st-accent);outline-offset:2px}
.st-version-row-main{display:flex;align-items:center;gap:7px;flex-wrap:wrap;min-width:0;font-size:13px;font-weight:600;line-height:1.45;color:var(--st-text)}
.st-version-row-title{overflow-wrap:anywhere}
.st-version-caret{display:inline-flex;align-items:center;justify-content:center;width:14px;flex:none;color:var(--st-sub);font-size:12px;line-height:1}
.st-version-cell{display:flex;align-items:center;min-width:0;color:var(--st-sub);overflow-wrap:anywhere}
.st-version-cell-label{display:none}
.st-version-plan-copy{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px}
.st-version-items{display:flex;flex-direction:column;gap:8px;min-width:0}
.st-version-meta-grid{gap:8px}
.st-version-meta-grid .st-meta-item{padding:9px 11px;border:1px solid var(--st-line-soft);border-radius:9px;background:color-mix(in srgb,var(--st-card) 72%,var(--st-surface))}
.st-version-meta-grid .st-meta-label{font-size:10.5px;letter-spacing:.02em}
.st-version-items-head{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.st-version-items-title{display:flex;align-items:center;gap:8px;min-width:0}
.st-version-count{display:inline-flex;align-items:center;justify-content:center;min-width:22px;height:20px;padding:0 6px;border-radius:999px;background:color-mix(in srgb,var(--st-accent) 11%,transparent);font-size:11px;font-weight:600;line-height:1;color:color-mix(in srgb,var(--st-accent) 75%,var(--st-text));font-variant-numeric:tabular-nums}
.st-version-ticket-list{display:flex;flex-direction:column;gap:8px;min-width:0}
.st-version-item-row{display:flex;flex-direction:column;gap:10px;min-width:0;padding:12px 14px;border:1px solid var(--st-line-soft);border-radius:12px;background:color-mix(in srgb,var(--st-card) 88%,var(--st-surface));transition:border-color .15s ease,background-color .15s ease}
.st-version-item-row:hover{border-color:color-mix(in srgb,var(--st-accent) 28%,var(--st-line));background:color-mix(in srgb,var(--st-card) 78%,var(--st-surface))}
.st-version-item-row.is-expanded{border-color:color-mix(in srgb,var(--st-accent) 34%,var(--st-line));background:color-mix(in srgb,var(--st-card) 82%,var(--st-surface))}
.st-version-ticket-top{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;min-width:0}
.st-version-item-main{display:flex;flex-direction:column;gap:3px;min-width:0}
.st-version-item-title{display:flex;align-items:center;gap:7px;flex-wrap:wrap;min-width:0;font-size:13.5px;font-weight:600;line-height:1.5;color:var(--st-text);overflow-wrap:anywhere}
.st-version-ticket-title{overflow-wrap:anywhere}
.st-version-ticket-tags{display:flex;align-items:center;gap:5px;flex-wrap:wrap;min-width:0}
.st-version-type-pill,.st-version-priority-pill,.st-version-severity-pill,.st-tone-pill{display:inline-flex;align-items:center;min-height:22px;padding:1px 8px;border:1px solid transparent;border-radius:999px;font-size:11px;font-weight:500;line-height:1.4;white-space:nowrap}
.st-version-type-pill{color:color-mix(in srgb,var(--st-accent) 78%,var(--st-text));background:color-mix(in srgb,var(--st-accent) 10%,transparent);border-color:color-mix(in srgb,var(--st-accent) 18%,transparent)}
.st-tone-pill--neutral{color:var(--st-sub);background:color-mix(in srgb,var(--st-text) 6%,transparent);border-color:var(--st-line-soft)}
.st-tone-pill--accent{color:color-mix(in srgb,var(--dsw-alias-state-business-primary) 78%,var(--st-text));background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 10%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary) 20%,transparent)}
.st-tone-pill--success{color:var(--st-success-text);background:color-mix(in srgb,var(--st-success) 11%,transparent);border-color:color-mix(in srgb,var(--st-success) 22%,transparent)}
.st-tone-pill--warn{color:var(--st-warn-text);background:color-mix(in srgb,var(--st-warn) 11%,transparent);border-color:color-mix(in srgb,var(--st-warn) 24%,transparent)}
.st-tone-pill--error{color:var(--st-error-text);background:color-mix(in srgb,var(--st-error) 11%,transparent);border-color:color-mix(in srgb,var(--st-error) 22%,transparent)}
.st-tone-pill--idle{color:color-mix(in srgb,var(--st-idle) 65%,var(--st-text));background:color-mix(in srgb,var(--st-idle) 11%,transparent);border-color:color-mix(in srgb,var(--st-idle) 20%,transparent)}
.st-tone-pill--teal{color:color-mix(in srgb,var(--st-success) 58%,var(--dsw-alias-state-business-primary));background:color-mix(in srgb,color-mix(in srgb,var(--st-success) 55%,var(--dsw-alias-state-business-primary)) 12%,transparent);border-color:color-mix(in srgb,color-mix(in srgb,var(--st-success) 55%,var(--dsw-alias-state-business-primary)) 24%,transparent)}
.st-tone-pill--violet{color:color-mix(in srgb,var(--dsw-alias-state-done-primary) 78%,var(--st-text));background:color-mix(in srgb,var(--dsw-alias-state-done-primary) 11%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-state-done-primary) 22%,transparent)}
.st-version-priority-pill--high{color:var(--st-error-text);background:color-mix(in srgb,var(--st-error) 13%,transparent);border-color:color-mix(in srgb,var(--st-error) 22%,transparent)}
.st-version-priority-pill--normal{color:var(--st-sub);background:color-mix(in srgb,var(--st-text) 6%,transparent);border-color:var(--st-line-soft)}
.st-version-priority-pill--low{color:color-mix(in srgb,var(--st-idle) 65%,var(--st-text));background:color-mix(in srgb,var(--st-idle) 10%,transparent);border-color:color-mix(in srgb,var(--st-idle) 18%,transparent)}
.st-version-severity-pill--blocker,.st-version-severity-pill--critical{color:var(--st-error-text);background:color-mix(in srgb,var(--st-error) 13%,transparent);border-color:color-mix(in srgb,var(--st-error) 22%,transparent)}
.st-version-severity-pill--major{color:var(--st-warn-text);background:color-mix(in srgb,var(--st-warn) 12%,transparent);border-color:color-mix(in srgb,var(--st-warn) 22%,transparent)}
.st-version-severity-pill--minor,.st-version-severity-pill--trivial{color:var(--st-sub);background:color-mix(in srgb,var(--st-text) 6%,transparent);border-color:var(--st-line-soft)}
.st-version-status-pill{display:inline-flex;align-items:center}
.st-version-ticket-meta{display:flex;align-items:flex-start;gap:8px 20px;flex-wrap:wrap;min-width:0;padding-top:9px;border-top:1px solid var(--st-line-soft)}
.st-version-ticket-field{display:flex;flex-direction:column;gap:4px;min-width:0;flex:1 1 130px}
.st-version-ticket-field--flow{flex:2 1 240px}
.st-version-ticket-label{font-size:10.5px;font-weight:500;line-height:1.4;color:var(--st-sub)}
.st-version-item-sub{font-size:11.5px;line-height:1.5;color:var(--st-sub);overflow-wrap:anywhere}
.st-version-role-flow{display:flex;align-items:center;gap:4px;flex-wrap:wrap;min-width:0}
.st-version-role-chip{display:inline-flex;align-items:center;min-height:24px;padding:1px 7px;border:1px solid var(--st-line-soft);border-radius:6px;background:color-mix(in srgb,var(--st-text) 4%,transparent);font-size:11px;line-height:1.4;color:var(--st-text);white-space:nowrap}
.st-version-role-chip.is-current{border-color:color-mix(in srgb,var(--st-accent) 42%,var(--st-line));background:color-mix(in srgb,var(--st-accent) 12%,transparent);font-weight:600}
.st-version-role-arrow{font-size:11px;line-height:1.4;color:var(--st-sub)}
.st-version-item-actions{display:flex;align-items:center;gap:4px;flex-wrap:wrap;flex:none}
.st-version-ticket-remove{white-space:nowrap}
.st-version-steps-editor{display:flex;flex-direction:column;gap:8px;min-width:0}
.st-version-item-form{margin-top:2px}
.st-ticket-option-colors{display:flex;flex-direction:column;gap:6px;min-width:0;margin-top:2px}
.st-ticket-option-color-row{display:grid;grid-template-columns:minmax(0,1fr) minmax(110px,auto);align-items:center;gap:8px;min-width:0}
.st-assignee-chips{display:flex;align-items:center;gap:5px;flex-wrap:wrap;min-width:0}
.st-assignee-chip{display:inline-flex;align-items:center;min-height:22px;padding:1px 8px;border:1px solid var(--st-line-soft);border-radius:999px;background:color-mix(in srgb,var(--st-text) 4%,transparent);font-size:11px;line-height:1.4;color:var(--st-text);white-space:nowrap}
.st-assignee-chip--primary{border-color:color-mix(in srgb,var(--st-accent) 35%,var(--st-line));background:color-mix(in srgb,var(--st-accent) 10%,transparent);color:color-mix(in srgb,var(--st-accent) 72%,var(--st-text));font-weight:500}

/* Detail records and memory */
.st-charter-text{margin-top:10px}
.st-record-list{display:flex;flex-direction:column;gap:10px;min-width:0}
.st-record{display:flex;flex-direction:column;gap:8px;min-width:0;padding:16px;border:1px solid var(--st-line);border-radius:12px;background:var(--st-card)}
.st-record-head{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;flex-wrap:wrap}
.st-record-title{display:flex;align-items:baseline;gap:6px;flex:1 1 220px;flex-wrap:wrap;min-width:0;font-size:13px;font-weight:500;line-height:1.5;color:var(--st-text);overflow-wrap:anywhere}
.st-record-meta{font-size:12px;line-height:1.5;color:var(--st-sub)}
.st-record-summary{margin:0;font-size:13px;line-height:1.65;color:var(--st-text);white-space:pre-wrap;overflow-wrap:anywhere}
.st-record-field{display:flex;flex-direction:column;gap:4px;min-width:0;padding:10px 12px;border:1px solid var(--st-line-soft);border-radius:8px;background:color-mix(in srgb,var(--st-text) 3%,transparent)}
.st-record-field-label{font-size:11px;font-weight:500;line-height:1.4;color:var(--st-sub)}
.st-record-field-text{margin:0;font-size:12px;line-height:1.65;color:var(--st-text);white-space:pre-wrap;overflow-wrap:anywhere}
.st-memory-meta{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.st-memory{min-height:140px;padding:16px;border:1px solid var(--st-line);border-radius:12px;background:var(--st-card);color:var(--st-text);font-size:13px;line-height:1.75;white-space:pre-wrap;overflow-wrap:anywhere}
.st-load-more{display:flex;align-items:center;justify-content:center;padding-top:2px}

/* Destructive actions */
.st-danger-zone{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:14px 16px;border:1px solid color-mix(in srgb,var(--st-error) 24%,var(--st-line));border-radius:12px;background:color-mix(in srgb,var(--st-error) 4%,var(--st-card))}
.st-danger-zone-title{font-size:13px;font-weight:500;line-height:1.4;color:var(--st-text)}
.st-confirm-card{display:flex;flex-direction:column;gap:8px;min-width:0;padding:16px;border:1px solid color-mix(in srgb,var(--st-error) 30%,var(--st-line));border-radius:12px;background:color-mix(in srgb,var(--st-error) 5%,var(--st-card))}
.st-gate-head{display:flex;align-items:flex-start;gap:12px;padding:22px 22px 0;min-width:0}
.st-gate-icon{display:grid;place-items:center;width:32px;height:32px;flex:none;border:1px solid color-mix(in srgb,var(--st-warn) 35%,var(--st-line));border-radius:10px;background:color-mix(in srgb,var(--st-warn) 12%,var(--st-card));color:var(--st-warn)}
.st-gate-copy{display:flex;flex-direction:column;gap:6px;min-width:0}
.st-ticket-dialog-title{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0}
.st-gate-title{margin:0;font-size:17px;font-weight:600;line-height:1.35;color:var(--st-text)}
.st-gate-text{margin:0;font-size:13px;line-height:1.6;color:var(--st-text);overflow-wrap:anywhere}
.st-gate-meta{margin:0;font-size:12px;line-height:1.5;color:var(--st-sub)}
.st-gate-hint{margin:0;font-size:12px;line-height:1.6;color:var(--st-sub)}
.st-gate-body{display:flex;flex-direction:column;gap:12px;min-height:0;padding:16px 22px 0;overflow:auto}
.st-gate-actions{display:flex;flex-wrap:wrap;gap:8px}
.st-gate-notice{margin:0;padding:9px 11px;border-radius:9px;background:color-mix(in srgb,var(--st-success) 10%,transparent);font-size:12px;line-height:1.5;color:var(--st-success-text)}
.st-gate-error{margin:0;padding:9px 11px;border-radius:9px;background:color-mix(in srgb,var(--st-error) 10%,transparent);font-size:12px;line-height:1.5;color:var(--st-error-text)}
.st-gate-footer{display:flex;justify-content:flex-end;padding:14px 22px 20px}
.st-confirm-title{font-size:13px;font-weight:600;line-height:1.4;color:var(--st-text)}
.st-confirm-text{font-size:12px;line-height:1.6;color:var(--st-sub)}
.st-confirm-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:4px}

/* Working-role session guard: a notice above the composer and a hard input
   cover for an autonomous employee-seat step. Both live inside the DSH composer
   slots, so they scope the same theme aliases the panel uses. */
.st-role-work-banner,.st-composer-guard{--st-text:var(--dsw-alias-label-primary);--st-sub:var(--dsw-alias-label-secondary);--st-line:var(--dsw-alias-border-l2);--st-line-soft:var(--dsw-alias-border-l1);--st-base:var(--dsw-alias-bg-base);--st-card:var(--dsw-alias-bg-layer-1);--st-surface:var(--dsw-alias-bg-layer-2);--st-accent:var(--dsw-alias-brand-primary);--st-error:var(--dsw-alias-state-error-primary);--st-success:var(--dsw-alias-state-success-primary);--st-warn:var(--dsw-alias-state-warn-primary);--st-idle:var(--dsw-alias-state-idle-primary);--st-success-text:color-mix(in srgb,var(--st-success) 60%,var(--st-text));--st-warn-text:color-mix(in srgb,var(--st-warn) 60%,var(--st-text));--st-error-text:color-mix(in srgb,var(--st-error) 60%,var(--st-text))}
.st-role-work-banner{display:flex;flex-direction:column;gap:8px;box-sizing:border-box;width:100%;max-width:var(--dsh-composer-card-max-width,760px);margin:0 auto 6px;padding:9px 12px;border:1px solid color-mix(in srgb,var(--st-warn) 45%,var(--st-line));border-radius:12px;background:color-mix(in srgb,var(--st-warn) 10%,var(--st-card));color:var(--st-text);font-size:12px;line-height:1.55;text-align:left;overflow-wrap:anywhere}
.st-role-work-banner-main{display:flex;align-items:flex-start;gap:8px;min-width:0}
.st-role-work-banner-icon{display:inline-flex;flex:none;padding-top:2px;color:var(--st-warn-text)}
.st-role-work-banner-body{display:flex;flex-direction:column;gap:2px;min-width:0}
.st-role-work-banner-title{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 10px;font-weight:600;color:var(--st-text)}
.st-role-work-banner-task{font-weight:500;color:var(--st-sub)}
.st-role-work-banner-text{color:var(--st-sub)}
.st-role-work-banner-error{margin-top:4px;padding:5px 8px;border-radius:8px;background:color-mix(in srgb,var(--st-error) 10%,transparent);font-size:12px;line-height:1.45;color:var(--st-error-text)}
.st-role-work-banner-actions{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:6px}
.st-role-work-banner-confirm{gap:6px;padding:10px}
.st-role-work-banner-confirm .st-confirm-text{margin:0;font-size:12px;line-height:1.45}
.st-composer-guard{position:absolute;top:0;left:0;right:0;z-index:40;box-sizing:border-box;display:flex;flex-direction:column;gap:6px;padding:9px 12px;border:1px solid color-mix(in srgb,var(--st-warn) 45%,var(--st-line));border-radius:14px;background:var(--st-card);color:var(--st-text);font-size:12px;line-height:1.5;text-align:left;overflow:auto;overscroll-behavior:contain}
.st-composer-guard-head{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;flex:none;font-weight:600;color:var(--st-text)}
.st-composer-guard-head>svg{flex:none;color:var(--st-warn-text)}
.st-composer-guard-task{font-weight:500;color:var(--st-sub);overflow-wrap:anywhere}
.st-composer-guard-text{margin:0;flex:none;font-size:12px;line-height:1.45;color:var(--st-sub)}
.st-composer-guard-notice{margin:0;padding:5px 8px;border-radius:8px;background:color-mix(in srgb,var(--st-success) 10%,transparent);font-size:12px;line-height:1.45;color:var(--st-success-text)}
.st-composer-guard-error{margin:0;padding:5px 8px;border-radius:8px;background:color-mix(in srgb,var(--st-error) 10%,transparent);font-size:12px;line-height:1.45;color:var(--st-error-text)}
.st-composer-guard-row{display:flex;align-items:flex-end;gap:6px;flex:none}
textarea.st-composer-guard-input{flex:1;min-width:0;height:34px;min-height:34px;padding:6px 8px;line-height:1.35;resize:none}
.st-composer-guard-actions{display:flex;flex-wrap:wrap;align-items:center;gap:6px;flex:none}
.st-composer-guard-confirm{gap:6px;padding:10px}
.st-composer-guard-confirm .st-confirm-text{margin:0;font-size:12px;line-height:1.45}
.st-meeting-roles{display:flex;flex-direction:column;gap:4px;max-height:230px;overflow:auto;padding:4px;border:1px solid var(--st-line-soft);border-radius:10px;background:var(--st-card)}
.st-meeting-role{display:flex;align-items:flex-start;gap:8px;padding:7px 8px;border-radius:8px;cursor:pointer;user-select:none}
.st-meeting-role:hover{background:color-mix(in srgb,var(--st-text) 4%,transparent)}
.st-meeting-role input{width:16px;height:16px;margin:2px 0 0;flex:none;accent-color:var(--st-accent);cursor:pointer}
.st-meeting-role-body{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1}
.st-meeting-role-name{font-size:13px;font-weight:500;line-height:1.4;color:var(--st-text);overflow-wrap:anywhere}
.st-meeting-role-meta{font-size:11px;line-height:1.45;color:var(--st-sub);overflow-wrap:anywhere}
.st-meeting-selected{font-size:12px;color:var(--st-sub)}
.st-meeting-progress{display:flex;align-items:center;gap:10px;padding:6px 0;font-size:13px;line-height:1.5;color:var(--st-text)}
.st-meeting-summary{display:flex;flex-direction:column;gap:10px}
.st-meeting-speech{display:flex;flex-direction:column;gap:5px;padding:10px 12px;border:1px solid var(--st-line);border-radius:10px;background:var(--st-card)}
.st-meeting-speech--failed{border-color:color-mix(in srgb,var(--st-warn) 35%,var(--st-line));background:color-mix(in srgb,var(--st-warn) 5%,var(--st-card))}
.st-meeting-speech-head{display:flex;flex-wrap:wrap;align-items:center;gap:6px;font-size:13px;font-weight:600;line-height:1.4;color:var(--st-text)}
.st-meeting-speech-meta{font-size:11px;font-weight:400;color:var(--st-sub)}
.st-meeting-speech-text{margin:0;font-size:12px;line-height:1.65;color:var(--st-text);white-space:pre-wrap;overflow-wrap:anywhere}
.st-meeting-note{margin:0;font-size:12px;line-height:1.6;color:var(--st-sub);overflow-wrap:anywhere}
.st-meeting-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.st-sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
.st-header--dragging,.st-header--dragging *{cursor:grabbing;user-select:none}

/* Motion */
@keyframes st-fade{from{opacity:0}to{opacity:1}}
@keyframes st-pop{from{opacity:0;transform:translateY(6px) scale(.99)}to{opacity:1;transform:none}}
@keyframes st-spin{to{transform:rotate(360deg)}}
@keyframes st-progress{0%{transform:translateX(-110%)}100%{transform:translateX(260%)}}

/* Responsive */
@media (max-width:760px){
  .st-role-model{flex-basis:100%;padding-left:52px}
  .st-role-actions{margin-left:0;padding-left:52px}
}
@media (max-width:620px){
  .st-backdrop{padding:8px}
  .st-dialog{width:calc(100vw - 16px);max-height:calc(100vh - 16px);border-radius:12px}
  .st-header{padding:14px 16px}
  .st-tabs{gap:18px;padding:0 16px}
  .st-body{padding:16px}
  .st-card{padding:14px}
  .st-refresh-label{display:none}
  .st-header-title{font-size:16px}
  .st-hero-title{font-size:19px}
}
@media (max-width:760px){
  .st-field-form--three{grid-template-columns:repeat(auto-fit,minmax(180px,1fr))}
  .st-version-table-head{display:none}
  .st-version-row{grid-template-columns:repeat(2,minmax(0,1fr));gap:6px 12px}
  .st-version-row-main{grid-column:1 / -1}
  .st-version-cell-label{display:inline;flex:none;margin-right:4px;font-size:11px;color:var(--st-sub)}
  .st-version-detail{padding:14px;border-left-width:3px}
  .st-version-ticket-top{flex-wrap:wrap}
  .st-version-item-actions{margin-left:auto}
}
@media (max-width:520px){
  .st-kv{grid-template-columns:minmax(0,1fr);gap:2px 0}
  .st-kv dt{margin-top:8px}
  .st-kv dt:first-child{margin-top:0}
  .st-role-model,.st-role-actions{padding-left:0}
  .st-form-actions{justify-content:flex-start}
  .st-tabs{gap:16px}
}
@media (max-width:420px){
  .st-header-sub{display:none}
  .st-tabs{gap:14px}
  .st-tab{font-size:13px}
  .st-tab-count{display:none}
  .st-role-avatar{width:32px;height:32px;border-radius:9px}
  .st-role-model,.st-role-actions{padding-left:0}
}
@media (prefers-reduced-motion:reduce){
  .st-backdrop,.st-dialog,.st-spinner,.st-progress.is-active .st-progress-bar{animation:none}
  .st-progress.is-active .st-progress-bar{width:100%;opacity:.5}
  .st-btn,.st-input,.st-trigger,.st-role-row,.st-tab,.st-progress-bar{transition:none}
}
.st-tool-section{display:flex;flex-direction:column;gap:10px}
.st-tool-card{display:flex;flex-direction:column;gap:10px}
.st-tool-meta{display:flex;flex-wrap:wrap;align-items:center;gap:8px;min-width:0}
.st-tool-source{margin:0}
.st-tool-source summary{cursor:pointer;font-size:12px;color:var(--st-sub);user-select:none}
.st-tool-pre{margin:8px 0 0;max-height:260px;overflow:auto;padding:10px 12px;border:1px solid var(--st-line);border-radius:8px;background:var(--st-surface-2,var(--st-surface));color:var(--st-text);font:12px/1.5 ui-monospace,SFMono-Regular,Consolas,monospace;white-space:pre-wrap;word-break:break-word}
.st-tool-grants{display:flex;flex-wrap:wrap;gap:8px 14px}
.st-tool-grant{display:inline-flex;align-items:center;gap:6px;font-size:13px}
.st-md{min-width:0;padding:22px 24px;border:1px solid var(--st-line);border-radius:12px;background:var(--st-card);color:var(--st-text);font-size:14px;line-height:1.8;overflow-wrap:anywhere}
.st-md>:first-child{margin-top:0}
.st-md>:last-child{margin-bottom:0}
.st-md-h{margin:18px 0 8px;font-weight:600;line-height:1.4}
.st-md-h1{font-size:22px}
.st-md-h2{font-size:18px}
.st-md-h3{font-size:16px}
.st-md-h4,.st-md-h5,.st-md-h6{font-size:14px}
.st-md p{margin:8px 0}
.st-md-list{margin:8px 0;padding-left:24px}
.st-md-list li{margin:5px 0}
.st-md-task-list{padding-left:4px}
.st-md-task{list-style:none}
.st-md-task input{margin:0 6px 0 0;vertical-align:middle;accent-color:var(--st-accent)}
.st-md-code{padding:1px 5px;border-radius:5px;background:color-mix(in srgb,var(--st-text) 8%,transparent);font:12px/1.5 ui-monospace,SFMono-Regular,Consolas,monospace}
.st-md-pre{margin:10px 0;padding:14px;overflow:auto;border:1px solid var(--st-line);border-radius:8px;background:var(--st-surface-2,var(--st-surface));color:var(--st-text);font:12px/1.6 ui-monospace,SFMono-Regular,Consolas,monospace;white-space:pre}
.st-md-pre code{font:inherit;white-space:pre}
.st-md-blockquote{margin:8px 0;padding:2px 12px;border-left:3px solid var(--st-accent);color:var(--st-sub)}
.st-md-link{color:var(--st-accent);text-decoration:underline;text-underline-offset:2px}
.st-md-link-text{color:var(--st-sub)}
.st-md-image{display:block;max-width:100%;height:auto;margin:8px 0;border-radius:6px}
.st-md-image-fallback{color:var(--st-sub)}
.st-md-hr{margin:14px 0;border:0;border-top:1px solid var(--st-line)}
.st-md-table-wrap{margin:10px 0;overflow-x:auto}
.st-md-table{border-collapse:collapse;width:max-content;max-width:100%;font-size:12px}
.st-md-table th,.st-md-table td{padding:6px 10px;border:1px solid var(--st-line);vertical-align:top;text-align:left;overflow-wrap:anywhere}
.st-md-table th{background:var(--st-surface-2,var(--st-surface));font-weight:600}
.st-doc-info{padding:14px 18px;gap:8px}
.st-doc-info .st-card-head{margin-bottom:0}
.st-doc-info .st-doc-breadcrumb{margin-bottom:2px}
.st-doc-layout{display:grid;grid-template-columns:minmax(200px,240px) minmax(0,1fr);gap:16px;align-items:start}
.st-doc-tree{display:flex;flex-direction:column;gap:2px;min-width:0;max-height:600px;overflow:auto}
.st-doc-tree-row{display:flex;align-items:center;gap:2px;min-width:0;border-radius:7px}
.st-doc-tree-row.is-selected{background:color-mix(in srgb,var(--st-accent) 12%,transparent)}
.st-doc-tree-toggle{appearance:none;border:0;background:transparent;color:var(--st-sub);width:20px;height:28px;flex:none;padding:0;cursor:pointer;font-size:12px;line-height:1;display:grid;place-items:center;border-radius:6px}
.st-doc-tree-toggle:hover{color:var(--st-text);background:color-mix(in srgb,var(--st-text) 6%,transparent)}
.st-doc-tree-toggle--placeholder{visibility:hidden;cursor:default}
.st-doc-tree-toggle:focus-visible,.st-doc-tree-select:focus-visible{outline:2px solid var(--st-accent);outline-offset:1px}
.st-doc-tree-select{appearance:none;border:0;background:transparent;color:var(--st-text);font:inherit;text-align:left;flex:1 1 auto;min-width:0;padding:5px 4px;display:flex;align-items:center;gap:6px;cursor:pointer;border-radius:6px}
.st-doc-tree-select:hover{background:color-mix(in srgb,var(--st-text) 5%,transparent)}
.st-doc-tree-select svg{color:var(--st-sub)}
.st-doc-tree-row--document .st-doc-tree-select svg{color:var(--st-accent)}
.st-doc-tree-label{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.st-doc-tree-count{margin-left:auto;color:var(--st-sub);font-size:11px;flex:none;font-variant-numeric:tabular-nums}
.st-doc-tree-help{margin:2px 0 6px;color:var(--st-sub);font-size:11px;line-height:1.45}
.st-doc-main{display:flex;flex-direction:column;gap:12px;min-width:0}
.st-doc-breadcrumb{display:flex;flex-wrap:wrap;align-items:center;gap:5px;font-size:12px;line-height:1.5;color:var(--st-sub);min-width:0}
.st-doc-breadcrumb-sep{color:var(--st-sub);opacity:.6}
.st-doc-breadcrumb-current{color:var(--st-text);font-weight:500;min-width:0;overflow-wrap:anywhere}
.st-mail-preview{margin:6px 0 0;color:var(--st-sub);font-size:13px;line-height:1.6;overflow-wrap:anywhere}
.st-mail-body{margin:6px 0 0;padding:12px;border:1px solid var(--st-line);border-radius:8px;background:var(--st-surface-2,var(--st-surface));color:var(--st-text);font-size:13px;line-height:1.7;white-space:pre-wrap;overflow-wrap:anywhere}
.st-mail-section{margin-top:12px}
.st-mail-meta{margin-top:6px}
.st-mail-payload{margin:6px 0 0;padding:10px 12px;border:1px solid var(--st-line);border-radius:8px;background:var(--st-surface-2,var(--st-surface));color:var(--st-text);font:12px/1.55 ui-monospace,SFMono-Regular,Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere}
@media (max-width:820px){.st-doc-layout{grid-template-columns:minmax(0,1fr)}.st-doc-tree{max-height:280px}.st-md{padding:16px}}
`

    function Icon({ name, size = 16 }) {
      let children = null
      switch (name) {
        case 'team':
          children = [
            h('circle', { key: 'a', cx: 12, cy: 6.5, r: 2.8 }),
            h('circle', { key: 'b', cx: 5.5, cy: 17.5, r: 2.3 }),
            h('circle', { key: 'c', cx: 12, cy: 18.5, r: 2.3 }),
            h('circle', { key: 'd', cx: 18.5, cy: 17.5, r: 2.3 }),
            h('path', { key: 'l1', d: 'M10.3 9 6.8 15.5' }),
            h('path', { key: 'l2', d: 'M12 9.3v6.9' }),
            h('path', { key: 'l3', d: 'M13.7 9l3.5 6.5' }),
          ]
          break
        case 'refresh':
          children = [
            h('path', { key: 'a', d: 'M20 11a8 8 0 0 0-14.6-4.4L4 8' }),
            h('path', { key: 'b', d: 'M4 4v4h4' }),
            h('path', { key: 'c', d: 'M4 13a8 8 0 0 0 14.6 4.4L20 16' }),
            h('path', { key: 'd', d: 'M20 20v-4h-4' }),
          ]
          break
        case 'close':
          children = [
            h('path', { key: 'a', d: 'M6 6l12 12' }),
            h('path', { key: 'b', d: 'M18 6 6 18' }),
          ]
          break
        case 'arrowLeft':
          children = [
            h('path', { key: 'a', d: 'M19 12H5' }),
            h('path', { key: 'b', d: 'M11 6l-6 6 6 6' }),
          ]
          break
        case 'plus':
          children = [
            h('path', { key: 'a', d: 'M12 5v14' }),
            h('path', { key: 'b', d: 'M5 12h14' }),
          ]
          break
        case 'shield':
          children = [
            h('path', { key: 'a', d: 'M12 3l7 3v5c0 4.5-2.9 8.2-7 10-4.1-1.8-7-5.5-7-10V6z' }),
            h('path', { key: 'b', d: 'M9.5 12.2l1.8 1.8 3.5-3.8' }),
          ]
          break
        case 'folder':
          children = [h('path', { key: 'a', d: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z' })]
          break
        case 'clock':
          children = [
            h('circle', { key: 'a', cx: 12, cy: 12, r: 8.5 }),
            h('path', { key: 'b', d: 'M12 7.5V12l3 2' }),
          ]
          break
        case 'list':
          children = [
            h('path', { key: 'a', d: 'M8 6h12' }),
            h('path', { key: 'b', d: 'M8 12h12' }),
            h('path', { key: 'c', d: 'M8 18h12' }),
            h('circle', { key: 'd', cx: 4, cy: 6, r: 1.2 }),
            h('circle', { key: 'e', cx: 4, cy: 12, r: 1.2 }),
            h('circle', { key: 'f', cx: 4, cy: 18, r: 1.2 }),
          ]
          break
        case 'alert':
          children = [
            h('path', { key: 'a', d: 'M10.3 4.7 2.9 17.8a1.8 1.8 0 0 0 1.6 2.7h15a1.8 1.8 0 0 0 1.6-2.7L13.7 4.7a2 2 0 0 0-3.4 0z' }),
            h('path', { key: 'b', d: 'M12 9v4.5' }),
            h('path', { key: 'c', d: 'M12 17h.01' }),
          ]
          break
        case 'trash':
          children = [
            h('path', { key: 'a', d: 'M4 7h16' }),
            h('path', { key: 'b', d: 'M9 7V4.5h6V7' }),
            h('path', { key: 'c', d: 'M6.5 7l1 12h9l1-12' }),
            h('path', { key: 'd', d: 'M10 11v4.5' }),
            h('path', { key: 'e', d: 'M14 11v4.5' }),
          ]
          break
        case 'book':
          children = [
            h('path', { key: 'a', d: 'M5 4.5h10.5A2.5 2.5 0 0 1 18 7v12.5H7.5A2.5 2.5 0 0 1 5 17z' }),
            h('path', { key: 'b', d: 'M5 17a2.5 2.5 0 0 1 2.5-2.5H18' }),
          ]
          break
        case 'memory':
          children = [
            h('path', { key: 'a', d: 'M6.5 4.5h11a1 1 0 0 1 1 1v14.5l-3.2-2.1-3.3 2.1-3.3-2.1-3.2 2.1V5.5a1 1 0 0 1 1-1z' }),
            h('path', { key: 'b', d: 'M9 9h6' }),
            h('path', { key: 'c', d: 'M9 12.5h4' }),
          ]
          break
        case 'activity':
          children = [h('path', { key: 'a', d: 'M3 12h4l2-5 4 10 2-5h6' })]
          break
        case 'check':
          children = [h('path', { key: 'a', d: 'M5 12.5l4.2 4.2L19 7' })]
          break
        default:
          children = []
      }
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.7,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
        focusable: 'false',
      }, children)
    }

    function Badge({ tone = 'neutral', dot = false, children }) {
      return h('span', { className: `st-badge st-badge--${tone}` },
        dot ? h('span', { className: 'st-badge-dot', 'aria-hidden': true }) : null,
        children)
    }

    function statsMetaItem(label, value) {
      return h('div', { className: 'st-meta-item' },
        h('span', { className: 'st-meta-label' }, label),
        h('span', { className: 'st-meta-value' }, value))
    }

    function formatDurationMs(ms, t) {
      const totalSeconds = Math.max(0, Math.round((Number(ms) || 0) / 1000))
      if (totalSeconds < 60) return `${totalSeconds} ${t('durationSeconds')}`
      const totalMinutes = Math.floor(totalSeconds / 60)
      const hours = Math.floor(totalMinutes / 60)
      const minutes = totalMinutes % 60
      return hours > 0
        ? `${hours} ${t('durationHours')} ${minutes} ${t('durationMinutes')}`
        : `${totalMinutes} ${t('durationMinutes')}`
    }

    function formatExactCount(value) {
      return String(Math.max(0, Math.round(Number(value) || 0))).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
    }

    function formatCompactCount(value) {
      const n = Math.max(0, Number(value) || 0)
      if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`
      if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`
      if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`
      return String(Math.round(n))
    }

    function roleStatsLine(employee, t) {
      if (!employee?.stats) return null
      const work = employee.stats.work ?? {}
      const usage = employee.stats.usage
      const parts = [`${t('roleWorkTime')} ${formatDurationMs(work.work_ms, t)}`]
      if (employee.stats.usage_available !== false && usage) parts.push(`Token ${formatCompactCount(usage.total_tokens)}`)
      return h('div', { className: 'st-role-stats' }, parts.join(' · '))
    }

    function roleStatsCard(stats, t) {
      const work = stats?.work ?? {}
      const usage = stats?.usage ?? {}
      const available = stats?.usage_available !== false
      return h('section', { key: 'role-stats', className: 'st-card' },
        h('div', { className: 'st-card-head' },
          h('h3', { className: 'st-card-title' }, h(Icon, { name: 'activity', size: 16 }), t('roleStats')),
          available ? null : h(Badge, { tone: 'warn' }, t('roleStatsUnavailable'))),
        h('div', { className: 'st-meta-grid' },
          statsMetaItem(t('roleWorkTime'), formatDurationMs(work.work_ms, t)),
          statsMetaItem(t('roleWorkSteps'), `${work.done ?? 0} / ${work.attempts ?? 0}`),
          statsMetaItem(t('roleModelCalls'), formatExactCount(usage.model_steps ?? 0)),
          statsMetaItem(t('roleToolCalls'), formatExactCount(usage.tool_calls ?? 0)),
          statsMetaItem(t('roleSessions'), formatExactCount(usage.sessions ?? 0)),
          statsMetaItem(t('roleTokenTotal'), formatExactCount(usage.total_tokens ?? 0)),
          statsMetaItem(t('roleTokenInput'), formatExactCount(usage.input_tokens ?? 0)),
          statsMetaItem(t('roleTokenCacheRead'), formatExactCount(usage.cache_read_tokens ?? 0)),
          statsMetaItem(t('roleTokenCacheWrite'), formatExactCount(usage.cache_write_tokens ?? 0)),
          statsMetaItem(t('roleTokenOutput'), formatExactCount(usage.output_tokens ?? 0))),
        h('p', { className: 'st-help' }, t('roleStatsHint')))
    }

    function emptyUsageTotals() {
      return {
        sessions: 0,
        model_steps: 0,
        tool_calls: 0,
        input_tokens: 0,
        output_tokens: 0,
        cache_read_tokens: 0,
        cache_write_tokens: 0,
        total_tokens: 0,
      }
    }

    function withEmployeeUsageResult(employee, usageResult) {
      return {
        ...employee,
        stats: {
          ...(employee.stats ?? {}),
          usage: usageResult?.by_employee?.[employee.uid] ?? emptyUsageTotals(),
          usage_available: usageResult?.available !== false,
        },
      }
    }

    function applyEmployeeUsageToPanel(panel, usageResult) {
      return {
        ...panel,
        usage_pending: false,
        employees: (panel.employees ?? []).map(employee => withEmployeeUsageResult(employee, usageResult)),
      }
    }

    function apply(ctx) {
      const fallbackText = (key) => zh[key] ?? en[key] ?? key
      const TOP_TAB_IDS = ['overview', 'tasks', 'versions', 'team', 'roles', 'repos', 'tools', 'documents', 'mailbox', 'templates', 'watch']
      const DETAIL_TAB_IDS = ['overview', 'records', 'memory']
      const TICKET_TONES = ['neutral', 'accent', 'success', 'warn', 'error', 'idle', 'teal', 'violet']
      const TICKET_TYPE_DEFAULT_TONES = { feature: 'success', bug: 'error', task: 'accent', research: 'violet', chore: 'idle', epic: 'warn', incident: 'error' }
      const ticketToneLabel = (tone, t) => {
        switch (tone) {
          case 'neutral': return t('toneNeutral')
          case 'success': return t('toneSuccess')
          case 'warn': return t('toneWarn')
          case 'error': return t('toneError')
          case 'idle': return t('toneIdle')
          case 'teal': return t('toneTeal')
          case 'violet': return t('toneViolet')
          case 'accent':
          default: return t('toneAccent')
        }
      }
      let pendingPanelOpen = null

      async function call(endpoint, payload) {
        const result = await ctx.connection.rpc.call('/superteam', endpoint, payload)
        if (!result || result.ok !== true) {
          const error = new Error(result?.error?.message ?? 'superteam RPC failed')
          error.code = result?.error?.code
          throw error
        }
        return result.value
      }

      function friendlyHostError(message, t) {
        const text = String(message ?? '')
        if (/unknown superteam panel endpoint|is not a function/i.test(text)) return t('hostRestartRequired')
        return text
      }

      function roleDisplayName(role) {
        if (!role) return '-'
        return role.codename ? `${role.codename}（${role.name}）` : role.name
      }

      function employeeDisplayName(employee) {
        if (!employee) return '-'
        if (typeof employee.display_name === 'string' && employee.display_name) return employee.display_name
        const roleNames = Array.isArray(employee.role_names) ? employee.role_names : []
        const name = employee.name ?? employee.employee_name ?? employee.uid ?? '-'
        return roleNames.length > 0 ? `${roleNames.join(' / ')} · ${name}` : name
      }

      function roleShortName(role) {
        return role?.codename || role?.name || role?.role || '-'
      }

      function iterationStateText(state, t) {
        if (state === 'active') return t('iterationActive')
        if (state === 'paused') return t('iterationPaused')
        return t('iterationOff')
      }

      function iterationVersionStatusText(status, t) {
        switch (status) {
          case 'planned': return t('iterationStatusPlanned')
          case 'active': return t('iterationStatusActive')
          case 'verifying': return t('iterationStatusVerifying')
          case 'release_ready': return t('iterationStatusReleaseReady')
          case 'released': return t('iterationStatusReleased')
          case 'cancelled': return t('iterationStatusCancelled')
          default: return status || '-'
        }
      }

      function versionApprovalText(state, t) {
        switch (state) {
          case 'pending': return t('versionApprovalPending')
          case 'approved': return t('versionApprovalApproved')
          case 'rejected': return t('versionApprovalRejected')
          case 'not_required': return t('versionApprovalNotRequired')
          case 'not_requested':
          default: return t('versionApprovalNotRequested')
        }
      }

      function ticketTypeText(type, t, ticketTypes = null) {
        const definition = Array.isArray(ticketTypes) ? ticketTypes.find(item => item.key === type) : null
        if (definition?.label) return definition.label
        switch (type) {
          case 'feature': return t('ticketTypeFeature')
          case 'bug': return t('ticketTypeBug')
          case 'research': return t('ticketTypeResearch')
          case 'chore': return t('ticketTypeChore')
          case 'epic': return t('ticketTypeEpic')
          default: return type && type.trim() ? type : t('ticketTypeTask')
        }
      }

      function ticketTypeTone(type, ticketTypes = null) {
        const definition = Array.isArray(ticketTypes) ? ticketTypes.find(item => item.key === type) : null
        return TICKET_TONES.includes(definition?.color)
          ? definition.color
          : (TICKET_TYPE_DEFAULT_TONES[type] ?? 'teal')
      }

      function ticketTypeTag(type, t, ticketTypes = null) {
        return h('span', {
          className: `st-tone-pill st-tone-pill--${ticketTypeTone(type, ticketTypes)}`,
        }, ticketTypeText(type, t, ticketTypes))
      }

      function ticketSeverityText(severity, t) {
        switch (severity) {
          case 'blocker': return t('ticketSeverityBlocker')
          case 'critical': return t('ticketSeverityCritical')
          case 'major': return t('ticketSeverityMajor')
          case 'minor': return t('ticketSeverityMinor')
          case 'trivial': return t('ticketSeverityTrivial')
          default: return ''
        }
      }

      function ticketResolutionText(resolution, t) {
        switch (resolution) {
          case 'completed': return t('ticketResolutionCompleted')
          case 'duplicate': return t('ticketResolutionDuplicate')
          case 'wontfix': return t('ticketResolutionWontfix')
          case 'obsolete': return t('ticketResolutionObsolete')
          case 'cancelled': return t('ticketResolutionCancelled')
          default: return ''
        }
      }

      function emptyTicketFieldForm() {
        return { key: '', label: '', type: 'text', options: '', option_colors: {}, description: '' }
      }

      function ticketFieldTypeText(type, t) {
        switch (type) {
          case 'number': return t('ticketFieldTypeNumber')
          case 'date': return t('ticketFieldTypeDate')
          case 'checkbox': return t('ticketFieldTypeCheckbox')
          case 'select': return t('ticketFieldTypeSelect')
          case 'text':
          default: return t('ticketFieldTypeText')
        }
      }

      function ticketFieldValueText(field, value, t) {
        if (value === undefined || value === null) return ''
        if (field?.type === 'checkbox') return value ? t('ticketFieldYes') : t('ticketFieldNo')
        return String(value)
      }

      function ticketFieldValueTone(field, value) {
        if (!field || field.type !== 'select' || typeof value !== 'string') return null
        const tone = field.option_colors?.[value]
        return TICKET_TONES.includes(tone) ? tone : null
      }

      function ticketFieldFilterStateFromView(customFilters, ticketFieldDefs = []) {
        const source = customFilters && typeof customFilters === 'object' && !Array.isArray(customFilters) ? customFilters : {}
        const state = {}
        for (const field of Array.isArray(ticketFieldDefs) ? ticketFieldDefs : []) {
          if (!Object.prototype.hasOwnProperty.call(source, field.key)) continue
          const value = source[field.key]
          if (value === undefined || value === null || value === '') continue
          state[field.key] = field.type === 'checkbox' ? (value === true ? 'true' : 'false') : String(value)
        }
        return state
      }

      function ticketFieldFiltersForSave(state, ticketFieldDefs = []) {
        const source = state && typeof state === 'object' && !Array.isArray(state) ? state : {}
        const filters = {}
        for (const field of Array.isArray(ticketFieldDefs) ? ticketFieldDefs : []) {
          const raw = source[field.key]
          if (raw === undefined || raw === null) continue
          const text = String(raw).trim()
          if (!text) continue
          if (field.type === 'number') {
            const value = Number(text)
            if (Number.isFinite(value)) filters[field.key] = value
          } else if (field.type === 'checkbox') {
            if (text === 'true') filters[field.key] = true
            else if (text === 'false') filters[field.key] = false
          } else {
            filters[field.key] = text
          }
        }
        return filters
      }

      function ticketFieldFilterCount(state, ticketFieldDefs = []) {
        return Object.keys(ticketFieldFiltersForSave(state, ticketFieldDefs)).length
      }

      function taskMatchesCustomFieldFilters(task, state, ticketFieldDefs = []) {
        const fields = Array.isArray(ticketFieldDefs) ? ticketFieldDefs : []
        const filters = ticketFieldFiltersForSave(state, fields)
        const keys = Object.keys(filters)
        if (keys.length === 0) return true
        const values = task?.custom_fields && typeof task.custom_fields === 'object' && !Array.isArray(task.custom_fields)
          ? task.custom_fields
          : {}
        const byKey = new Map(fields.map(field => [field.key, field]))
        for (const [key, expected] of Object.entries(filters)) {
          const field = byKey.get(key)
          if (!field) continue
          const value = values[key]
          if (value === undefined || value === null) return false
          if (field.type === 'text') {
            if (!String(value).toLowerCase().includes(String(expected).toLowerCase())) return false
          } else if (field.type === 'checkbox' || field.type === 'number') {
            if (value !== expected) return false
          } else if (String(value) !== String(expected)) {
            return false
          }
        }
        return true
      }

      function ticketFieldFilterControl(field, value, onChange, t) {
        if (field.type === 'select') {
          return h('select', {
            className: 'st-input st-select',
            value,
            onChange: (event) => onChange(event.target.value),
          },
            h('option', { value: '' }, t('ticketFieldFilterAll')),
            ...(field.options ?? []).map(option => h('option', { key: option, value: option }, option)))
        }
        if (field.type === 'checkbox') {
          return h('select', {
            className: 'st-input st-select',
            value,
            onChange: (event) => onChange(event.target.value),
          },
            h('option', { value: '' }, t('ticketFieldFilterAll')),
            h('option', { value: 'true' }, t('ticketFieldYes')),
            h('option', { value: 'false' }, t('ticketFieldNo')))
        }
        return h('input', {
          className: 'st-input',
          type: field.type === 'number' ? 'number' : field.type === 'date' ? 'date' : 'text',
          ...(field.type === 'number' ? { step: 'any' } : {}),
          ...(field.type === 'text' ? { placeholder: t('ticketFieldFilterTextPlaceholder'), maxLength: 2000 } : {}),
          value,
          onChange: (event) => onChange(event.target.value),
        })
      }

      function ticketFieldFilterPanel({ t, fields, state, setState, open, setOpen, activeCount }) {
        if (!Array.isArray(fields) || fields.length === 0) return null
        const update = (key, value) => setState((previous) => {
          const next = { ...(previous && typeof previous === 'object' ? previous : {}) }
          if (value === '' || value === undefined || value === null) delete next[key]
          else next[key] = value
          return next
        })
        return h('details', {
          key: 'field-filters',
          className: 'st-field-filters',
          open: Boolean(open),
          onToggle: (event) => setOpen(Boolean(event.currentTarget.open)),
        },
          h('summary', { className: 'st-field-filters-summary' }, `${t('ticketFieldFilters')} · ${activeCount}`),
          h('div', { className: 'st-field-form' },
            ...fields.map(field => h('label', { key: field.key, className: 'st-move-field' },
              h('span', { className: 'st-move-label' }, field.label),
              ticketFieldFilterControl(field, state?.[field.key] ?? '', (value) => update(field.key, value), t)))))
      }

      function sharedViewsBar({ t, views, onSelect, writable, selectedShared, busyAction, onRemove }) {
        if (!Array.isArray(views) || views.length === 0) return null
        const selected = selectedShared ?? null
        return h('div', { key: 'shared-view-bar', className: 'st-task-views st-shared-views' },
          h('label', { className: 'st-task-filter st-view-select' },
            h('span', { className: 'st-sr-only' }, t('sharedViews')),
            h('select', {
              className: 'st-input st-select',
              value: selected?.id ?? '',
              onChange: (event) => onSelect(event.target.value),
            },
              h('option', { value: '' }, t('sharedViewsPlaceholder')),
              ...views.map(view => h('option', { key: view.id, value: view.id }, `${view.name}${view.origin_project ? ` · ${view.origin_project}` : ''}`)))),
          writable && selected
            ? h('button', {
                type: 'button',
                className: 'st-btn st-btn--ghost st-btn--sm',
                disabled: busyAction === 'remove' || !selected.can_remove,
                title: selected.can_remove ? undefined : t('sharedViewRemoveOwnOnly'),
                onClick: onRemove,
              }, busyAction === 'remove' ? t('removingSharedView') : t('removeSharedView'))
            : null)
      }

      function ticketAssigneeRoles(task) {
        const primary = task?.assignee_role ?? task?.current_role ?? null
        const extras = Array.isArray(task?.assignee_roles)
          ? task.assignee_roles
          : (Array.isArray(task?.co_assignee_roles) ? task.co_assignee_roles : [])
        const roles = []
        for (const roleId of [primary, ...extras]) {
          if (typeof roleId === 'string' && roleId && !roles.includes(roleId)) roles.push(roleId)
        }
        return roles
      }

      function roleWithHoldersLabel(roleId, roles = [], employees = [], fallbackLabel = null) {
        const role = (Array.isArray(roles) ? roles : []).find(item => item?.role === roleId)
        const roleLabel = role ? roleDisplayName(role) : (fallbackLabel ?? roleId ?? '-')
        const holderUids = Array.isArray(role?.employee_uids) ? new Set(role.employee_uids) : null
        const names = []
        for (const employee of Array.isArray(employees) ? employees : []) {
          if (!employee) continue
          const holds = holderUids
            ? holderUids.has(employee.uid)
            : Array.isArray(employee.roles) && employee.roles.includes(roleId)
          if (!holds) continue
          const name = employee.name ?? employee.display_name ?? employee.uid
          if (typeof name === 'string' && name && !names.includes(name)) names.push(name)
        }
        return names.length > 0 ? `${roleLabel} · ${names.join(' / ')}` : roleLabel
      }

      function ticketMetaItems(task, t, ticketFieldDefs = [], ticketTypes = null) {
        const items = []
        if (task.repo_id) items.push(h('span', { key: 'ticket-repo' }, `${t('ticketRepo')} · ${task.repo_id}`))
        if (task.severity) items.push(h('span', { key: 'ticket-severity' }, `${t('ticketSeverity')} · ${ticketSeverityText(task.severity, t)}`))
        if (Array.isArray(task.labels) && task.labels.length > 0) {
          items.push(h('span', { key: 'ticket-labels' }, `${t('ticketLabels')} · ${task.labels.join(' / ')}`))
        }
        if (task.resolution) {
          items.push(h('span', { key: 'ticket-resolution' }, `${t('ticketResolution')} · ${ticketResolutionText(task.resolution, t)}`))
        }
        if (task.version_id) {
          items.push(h('span', {
            key: 'ticket-version',
            className: 'st-version-tag',
          }, `${t('ticketVersion')} ${task.version_id}${task.version_gate ? ` · ${t('versionGate')}` : ''}`))
        }
        const fields = Array.isArray(ticketFieldDefs) ? ticketFieldDefs : []
        const customValues = task.custom_fields && typeof task.custom_fields === 'object' && !Array.isArray(task.custom_fields)
          ? task.custom_fields
          : {}
        for (const field of fields) {
          if (!Object.prototype.hasOwnProperty.call(customValues, field.key)) continue
          const value = customValues[field.key]
          if (value === undefined || value === null) continue
          const text = ticketFieldValueText(field, value, t)
          const shown = text.length > 60 ? `${text.slice(0, 60)}…` : text
          const tone = ticketFieldValueTone(field, value)
          items.push(h('span', {
            key: `ticket-field-${field.key}`,
            ...(tone ? { className: `st-tone-pill st-tone-pill--${tone}` } : {}),
          }, `${field.label} · ${shown}`))
        }
        for (const [key, value] of Object.entries(customValues)) {
          if (value === undefined || value === null || fields.some(field => field.key === key)) continue
          items.push(h('span', { key: `ticket-field-orphan-${key}` }, `${key} · ${typeof value === 'boolean' ? (value ? t('ticketFieldYes') : t('ticketFieldNo')) : String(value)}`))
        }
        return items
      }

      async function openEmployeeChatSession({ employeeUid, sessionId = null, workspaceId = null, t = fallbackText }) {
        const workspaceUi = ctx.get('uiWorkspace')
        const sessionsUi = ctx.get('sessions')
        if (!workspaceUi || typeof workspaceUi.openSession !== 'function'
          || !sessionsUi || typeof sessionsUi.create !== 'function') {
          throw new Error(t('roleChatUiUnavailable'))
        }
        const lookupPayload = { employee_uid: employeeUid }
        if (workspaceId) lookupPayload.workspace_id = workspaceId
        else if (sessionId) lookupPayload.sessionId = sessionId
        else throw new Error(t('roleChatMissingWorkspace'))
        const lookup = await call('getEmployeeChat', lookupPayload)
        if (employeeSeatTask(lookup)) {
          return { status: 'working', lookup }
        }
        if (lookup.chat?.session_id) {
          const chatSessionId = lookup.chat.session_id
          let startedNow = false
          let targetSessionId = chatSessionId
          try {
            const ensured = await call('ensureEmployeeChatStarted', {
              sessionId: chatSessionId,
              ...(lookup.chat.employee_uid ? { employee_uid: lookup.chat.employee_uid } : {}),
              ...(lookup.workspace_id ? { workspace_id: lookup.workspace_id } : {}),
            })
            startedNow = ensured?.started === true
            if (typeof ensured?.session_id === 'string' && ensured.session_id) {
              targetSessionId = ensured.session_id
            }
          } catch {
            // The chat still opens; a legacy blank session is retried on the next open.
          }
          const replaced = targetSessionId !== chatSessionId
          if ((startedNow || replaced) && typeof sessionsUi.refresh === 'function') {
            try { await sessionsUi.refresh() } catch { /* openSession below reports its own failure */ }
          }
          workspaceUi.openSession(targetSessionId)
          return {
            status: 'opened',
            chat: { ...lookup.chat, session_id: targetSessionId },
            lookup,
            replaced,
          }
        }
        if (lookup.activity?.working) {
          return { status: 'working', lookup }
        }
        const targetWorkspace = lookup.workspace_id ?? workspaceId
        if (!targetWorkspace) throw new Error(t('roleChatMissingWorkspace'))
        // connectWorkspace() reuses the first reusable blank session, but a direct-chat
        // session stays blank after binding (injection adds no user message). Reusing it
        // for another role trips SESSION_ALREADY_BOUND, so create a brand-new session here.
        const newSessionId = await sessionsUi.create({
          workspaceId: targetWorkspace,
          agentPreset: 'superteam-worker',
        })
        let bound
        try {
          bound = await call('bindEmployeeChat', { sessionId: newSessionId, employee_uid: employeeUid })
        } catch (error) {
          if (error?.code === 'superteam/employee-chat-busy') {
            const latest = await call('getEmployeeChat', lookupPayload)
            return { status: 'working', lookup: latest }
          }
          if (error?.code !== 'superteam/session-not-live') throw error
          workspaceUi.openSession(newSessionId)
          await new Promise((resolve) => setTimeout(resolve, 150))
          bound = await call('bindEmployeeChat', { sessionId: newSessionId, employee_uid: employeeUid })
        }
        workspaceUi.openSession(bound.chat.session_id)
        return { status: 'opened', chat: bound.chat, lookup }
      }

      function employeeSeatTask(lookup) {
        const sessionId = lookup?.chat?.session_id
        return (lookup?.activity?.current_tasks ?? []).find(task => task.active_worker?.claimant === 'employee-seat'
          && (!task.active_worker?.seat_session_id || task.active_worker.seat_session_id === sessionId)) ?? null
      }

      function useEmployeeChatWatch(sessionId, wakeToken) {
        const [lookup, setLookup] = React.useState(null)
        React.useEffect(() => {
          if (!sessionId) {
            setLookup(null)
            return undefined
          }
          let cancelled = false
          let inFlight = false
          async function refresh() {
            if (cancelled || inFlight) return
            inFlight = true
            try {
              const value = await call('getEmployeeChatForSession', { sessionId })
              if (!cancelled) setLookup(value?.chat?.employee_uid ? value : null)
            } catch {
              // Keep the last known guard state through a transient poll failure.
            } finally {
              inFlight = false
            }
          }
          void refresh()
          const timer = setInterval(() => { void refresh() }, 3000)
          const onVisibility = () => {
            if (document.visibilityState !== 'hidden') void refresh()
          }
          window.addEventListener('focus', onVisibility)
          document.addEventListener('visibilitychange', onVisibility)
          return () => {
            cancelled = true
            clearInterval(timer)
            window.removeEventListener('focus', onVisibility)
            document.removeEventListener('visibilitychange', onVisibility)
          }
        }, [sessionId, wakeToken])
        return lookup
      }

      function roleWorkInfo(lookup) {
        const tasks = lookup?.activity?.current_tasks ?? []
        const seatTask = employeeSeatTask(lookup)
        const activeTask = seatTask ?? tasks[0] ?? null
        const worker = activeTask?.active_worker ?? null
        const person = lookup?.chat?.display_name
          ?? employeeDisplayName(lookup?.employee ?? lookup?.chat)
        const step = Number.isInteger(worker?.step_index) ? worker.step_index + 1 : null
        const taskLabel = activeTask ? [activeTask.id, activeTask.title].filter(Boolean).join(' · ') : ''
        return { activeTask, worker, person, step, taskLabel, seatWorking: Boolean(seatTask) }
      }

      function RoleWorkBanner(props) {
        const t = typeof props.t === 'function' ? props.t : fallbackText
        const sessionRunning = props.useSession(s => s.running)
        const lookup = useEmployeeChatWatch(props.sessionId, sessionRunning)
        const { activeTask, person, step, taskLabel, seatWorking } = roleWorkInfo(lookup)
        const activeTaskId = activeTask?.id ?? ''
        const [pending, setPending] = React.useState('')
        const [confirmForce, setConfirmForce] = React.useState(false)
        const [error, setError] = React.useState('')
        const working = Boolean(lookup?.chat?.employee_uid && lookup.activity?.status === 'working')

        React.useEffect(() => {
          if (!working || seatWorking) {
            setPending('')
            setConfirmForce(false)
            setError('')
          }
        }, [working, seatWorking, activeTaskId])

        if (!working) return null
        if (seatWorking) return null

        async function forceMeeting() {
          setPending('force')
          setError('')
          try {
            const base = lookup.workspace_id
          ? { workspace_id: lookup.workspace_id, employee_uid: lookup.chat.employee_uid }
          : { sessionId: props.sessionId, employee_uid: lookup.chat.employee_uid }
            await call('forceEmployeeMeeting', { ...base, confirm: true })
            setConfirmForce(false)
          } catch (err) {
            setError(`${t('meetingError')}${err instanceof Error ? err.message : String(err)}`)
            setConfirmForce(false)
          } finally {
            setPending('')
          }
        }

        return h('div', { className: 'st-role-work-banner', role: 'region', 'aria-label': t('roleWorkNoticeTitle') },
          h('div', { className: 'st-role-work-banner-main' },
            h('span', { className: 'st-role-work-banner-icon', 'aria-hidden': true }, h(Icon, { name: 'alert', size: 16 })),
            h('div', { className: 'st-role-work-banner-body' },
              h('div', { className: 'st-role-work-banner-title' },
                h('span', {}, `${person} · ${t('roleWorkNoticeTitle')}`),
                taskLabel
                  ? h('span', { className: 'st-role-work-banner-task' },
                      `${t('roleWorkCurrent')} ${taskLabel}${step ? ` · ${t('roleWorkStepLabel')} ${step}` : ''}`)
                  : null),
              h('div', { className: 'st-role-work-banner-text' }, t('roleWorkBannerPm')),
              error ? h('div', { className: 'st-role-work-banner-error', role: 'alert' }, error) : null,
              h('div', { className: 'st-role-work-banner-actions' },
                h('button', {
                  type: 'button',
                  className: 'st-btn st-btn--danger st-btn--sm',
                  disabled: Boolean(pending),
                  onClick: () => setConfirmForce(true),
                }, t('roleForceMeeting'))))),
          confirmForce
            ? h('div', { className: 'st-confirm-card st-role-work-banner-confirm' },
                h('h3', { className: 'st-confirm-title' }, t('roleForceConfirmTitle')),
                h('p', { className: 'st-confirm-text' }, t('roleForceConfirmText')),
                h('div', { className: 'st-confirm-actions' },
                  h('button', {
                    type: 'button',
                    className: 'st-btn st-btn--danger st-btn--sm',
                    disabled: Boolean(pending),
                    onClick: () => { void forceMeeting() },
                  }, pending === 'force' ? t('roleForceWorking') : t('roleForceConfirmButton')),
                  h('button', {
                    type: 'button',
                    className: 'st-btn st-btn--secondary st-btn--sm',
                    disabled: Boolean(pending),
                    onClick: () => setConfirmForce(false),
                  }, t('cancel'))))
            : null)
      }

      function RoleComposerGuard(props) {
        const t = typeof props.t === 'function' ? props.t : fallbackText
        const sessionRunning = props.useSession(s => s.running)
        const lookup = useEmployeeChatWatch(props.sessionId, sessionRunning)
        const { activeTask, person, step, taskLabel, seatWorking } = roleWorkInfo(lookup)
        const activeTaskId = activeTask?.id ?? ''
        const blocking = Boolean(
          lookup?.chat?.employee_uid
          && lookup.activity?.status === 'working'
          && seatWorking,
        )
        const rootRef = React.useRef(null)
        const inputRef = React.useRef(null)
        const [height, setHeight] = React.useState(0)
        const [draft, setDraft] = React.useState('')
        const [pending, setPending] = React.useState('')
        const [notice, setNotice] = React.useState('')
        const [error, setError] = React.useState('')
        const [confirmForce, setConfirmForce] = React.useState(false)

        React.useEffect(() => {
          if (!blocking) {
            setDraft('')
            setPending('')
            setNotice('')
            setError('')
            setConfirmForce(false)
            return undefined
          }
          setDraft('')
          setPending('')
          setNotice('')
          setError('')
          setConfirmForce(false)
          if (inputRef.current) inputRef.current.focus({ preventScroll: true })
          return undefined
        }, [blocking, lookup?.chat?.employee_uid, activeTaskId])

        React.useEffect(() => {
          if (!blocking) return undefined
          const root = rootRef.current
          const card = root?.closest?.('[data-composer-card]') ?? root?.parentElement?.parentElement
          if (!card) return undefined
          const update = () => setHeight(card.getBoundingClientRect().height)
          update()
          let observer = null
          if (typeof ResizeObserver !== 'undefined') {
            observer = new ResizeObserver(update)
            observer.observe(card)
          }
          window.addEventListener('resize', update)
          return () => {
            if (observer) observer.disconnect()
            window.removeEventListener('resize', update)
          }
        }, [blocking, lookup?.chat?.employee_uid, activeTaskId])

        React.useEffect(() => {
          if (!blocking) return undefined
          const root = rootRef.current
          const card = root?.closest?.('[data-composer-card]') ?? root?.parentElement?.parentElement
          if (!root || !card) return undefined
          const isForeign = (target) => target instanceof Node
            && card.contains(target)
            && !root.contains(target)
          const blockEvent = (event) => {
            if (!isForeign(event.target)) return
            event.preventDefault()
            event.stopPropagation()
          }
          const redirectFocus = (event) => {
            if (!isForeign(event.target)) return
            if (inputRef.current) inputRef.current.focus({ preventScroll: true })
          }
          const names = ['keydown', 'keypress', 'beforeinput', 'paste', 'drop', 'cut', 'mousedown', 'click', 'touchstart']
          for (const name of names) window.addEventListener(name, blockEvent, true)
          window.addEventListener('focusin', redirectFocus, true)
          return () => {
            for (const name of names) window.removeEventListener(name, blockEvent, true)
            window.removeEventListener('focusin', redirectFocus, true)
          }
        }, [blocking, height, lookup?.chat?.employee_uid, activeTaskId])

        if (!blocking) return null

        function rolePayload(extra) {
          const base = lookup.workspace_id
          ? { workspace_id: lookup.workspace_id, employee_uid: lookup.chat.employee_uid }
          : { sessionId: props.sessionId, employee_uid: lookup.chat.employee_uid }
          return { ...base, ...extra }
        }

        async function leaveMessage() {
          const content = draft.trim()
          if (!content) {
            setError(t('roleMessageEmpty'))
            return
          }
          setPending('message')
          setError('')
          setNotice('')
          try {
            await call('leaveEmployeeMessage', rolePayload({ content }))
            setDraft('')
            setNotice(t('roleWorkLeaveNotice'))
          } catch (err) {
            setError(err instanceof Error ? err.message : String(err))
          } finally {
            setPending('')
          }
        }

        async function forceMeeting() {
          setPending('force')
          setError('')
          setNotice('')
          try {
            await call('forceEmployeeMeeting', rolePayload({ confirm: true }))
            setConfirmForce(false)
            setNotice(t('roleWorkForcedNotice'))
          } catch (err) {
            setError(err instanceof Error ? err.message : String(err))
            setConfirmForce(false)
          } finally {
            setPending('')
          }
        }

        const taskLine = taskLabel
          ? `${t('roleWorkCurrent')} ${taskLabel}${step ? ` · ${t('roleWorkStepLabel')} ${step}` : ''}`
          : ''
        return h('div', {
          ref: rootRef,
          className: 'st-composer-guard',
          style: { height: height > 0 ? `${height}px` : '120px' },
          role: 'group',
          'aria-label': t('roleWorkBlockedText'),
        },
          h('div', { className: 'st-composer-guard-head' },
            h(Icon, { name: 'alert', size: 16 }),
            h('span', {}, `${person} · ${t('roleWorkNoticeTitle')}`),
            taskLine ? h('span', { className: 'st-composer-guard-task' }, taskLine) : null),
          h('p', { className: 'st-composer-guard-text' }, t('roleWorkBlockedText')),
          notice ? h('p', { className: 'st-composer-guard-notice', role: 'status' }, notice) : null,
          error ? h('p', { className: 'st-composer-guard-error', role: 'alert' }, error) : null,
          h('div', { className: 'st-composer-guard-row' },
            h('textarea', {
              ref: inputRef,
              className: 'st-input st-composer-guard-input',
              value: draft,
              maxLength: 4000,
              placeholder: t('roleMessagePlaceholder'),
              'aria-label': t('roleMessageLabel'),
              onChange: (event) => { setDraft(event.target.value); setError(''); setNotice('') },
            }),
            h('button', {
              type: 'button',
              className: 'st-btn st-btn--primary st-btn--sm',
              disabled: Boolean(pending),
              onClick: () => { void leaveMessage() },
            }, pending === 'message' ? t('saving') : t('roleMessageSend'))),
          h('div', { className: 'st-composer-guard-actions' },
            h('button', {
              type: 'button',
              className: 'st-btn st-btn--danger st-btn--sm',
              disabled: Boolean(pending),
              onClick: () => setConfirmForce(true),
            }, t('roleForceMeeting'))),
          confirmForce
            ? h('div', { className: 'st-confirm-card st-composer-guard-confirm' },
                h('h3', { className: 'st-confirm-title' }, t('roleForceConfirmTitle')),
                h('p', { className: 'st-confirm-text' }, t('roleForceConfirmText')),
                h('div', { className: 'st-confirm-actions' },
                  h('button', {
                    type: 'button',
                    className: 'st-btn st-btn--danger st-btn--sm',
                    disabled: Boolean(pending),
                    onClick: () => { void forceMeeting() },
                  }, pending === 'force' ? t('roleForceWorking') : t('roleForceConfirmButton')),
                  h('button', {
                    type: 'button',
                    className: 'st-btn st-btn--secondary st-btn--sm',
                    disabled: Boolean(pending),
                    onClick: () => setConfirmForce(false),
                  }, t('cancel'))))
            : null)
      }

      function TicketDialog({ t, taskId, sessionId, workspaceId, readOnly, onClose, displayName, statusLabel, outcomeLabel, priorityLabel, dateLabel, onFieldValuesSaved }) {
        const [detail, setDetail] = React.useState(null)
        const [loading, setLoading] = React.useState(true)
        const [error, setError] = React.useState('')
        const [notice, setNotice] = React.useState('')
        const [draft, setDraft] = React.useState('')
        const [posting, setPosting] = React.useState(false)
        const [fieldDraft, setFieldDraft] = React.useState({})
        const [fieldPosting, setFieldPosting] = React.useState(false)
        const [fieldNotice, setFieldNotice] = React.useState('')
        const [coAssigneeDraft, setCoAssigneeDraft] = React.useState([])
        const [coAssigneePosting, setCoAssigneePosting] = React.useState(false)
        const [coAssigneeNotice, setCoAssigneeNotice] = React.useState('')
        const aliveRef = React.useRef(true)
        const loadSeqRef = React.useRef(0)

        React.useEffect(() => {
          aliveRef.current = true
          return () => { aliveRef.current = false }
        }, [])

        const load = React.useCallback(async () => {
          const seq = ++loadSeqRef.current
          setLoading(true)
          setError('')
          try {
            const payload = { task_id: taskId, ...(workspaceId ? { workspace_id: workspaceId } : { sessionId }) }
            const result = await call('getTicketDetail', payload)
            if (!aliveRef.current || seq !== loadSeqRef.current) return
            setDetail(result)
            const nextFields = {}
            for (const field of Array.isArray(result.ticket_fields) ? result.ticket_fields : []) {
              const value = result.ticket?.custom_fields?.[field.key]
              nextFields[field.key] = value === undefined || value === null ? '' : String(value)
            }
            setFieldDraft(nextFields)
            setCoAssigneeDraft(Array.isArray(result.ticket?.co_assignee_roles)
              ? result.ticket.co_assignee_roles.filter(roleId => roleId !== result.ticket.assignee_role)
              : [])
          } catch (err) {
            if (aliveRef.current && seq === loadSeqRef.current) {
              setError(friendlyHostError(err instanceof Error ? err.message : String(err), t))
            }
          } finally {
            if (aliveRef.current && seq === loadSeqRef.current) setLoading(false)
          }
        }, [taskId, workspaceId, sessionId])

        React.useEffect(() => {
          setDetail(null)
          setDraft('')
          setNotice('')
          setError('')
          setFieldDraft({})
          setFieldPosting(false)
          setFieldNotice('')
          setCoAssigneeDraft([])
          setCoAssigneePosting(false)
          setCoAssigneeNotice('')
          void load()
        }, [taskId, load])

        React.useEffect(() => {
          const onKey = (event) => {
            if (event.key === 'Escape') {
              event.preventDefault()
              onClose()
            }
          }
          document.addEventListener('keydown', onKey)
          return () => document.removeEventListener('keydown', onKey)
        }, [onClose])

        async function postComment() {
          const content = draft.trim()
          if (!content || posting || readOnly) return
          setPosting(true)
          setError('')
          setNotice('')
          try {
            await call('addTicketComment', { sessionId, task_id: taskId, content })
            if (!aliveRef.current) return
            setDraft('')
            setNotice(t('ticketCommentAdded'))
            await load()
          } catch (err) {
            if (aliveRef.current) setError(friendlyHostError(err instanceof Error ? err.message : String(err), t))
          } finally {
            if (aliveRef.current) setPosting(false)
          }
        }

        async function saveFieldValues() {
          if (fieldPosting || readOnly) return
          const currentTicket = detail?.ticket
          const fieldDefs = Array.isArray(detail?.ticket_fields) ? detail.ticket_fields : []
          if (!currentTicket || fieldDefs.length === 0) return
          const values = {}
          for (const field of fieldDefs) {
            const raw = fieldDraft[field.key] ?? ''
            if (raw === '') values[field.key] = null
            else if (field.type === 'number') values[field.key] = Number(raw)
            else if (field.type === 'checkbox') values[field.key] = raw === 'true'
            else values[field.key] = raw
          }
          setFieldPosting(true)
          setError('')
          setFieldNotice('')
          try {
            await call('updateTicketFields', {
              sessionId,
              task_id: taskId,
              expected_revision: currentTicket.revision,
              custom_fields: values,
            })
            if (!aliveRef.current) return
            setFieldNotice(t('ticketFieldValuesSaved'))
            await load()
            if (typeof onFieldValuesSaved === 'function') onFieldValuesSaved()
          } catch (err) {
            if (aliveRef.current) setError(friendlyHostError(err instanceof Error ? err.message : String(err), t))
          } finally {
            if (aliveRef.current) setFieldPosting(false)
          }
        }

        async function saveCoAssignees() {
          if (coAssigneePosting || readOnly) return
          const currentTicket = detail?.ticket
          if (!currentTicket) return
          setCoAssigneePosting(true)
          setError('')
          setCoAssigneeNotice('')
          try {
            await call('updateTicket', {
              sessionId,
              task_id: taskId,
              expected_revision: currentTicket.revision,
              assignee_roles: coAssigneeDraft,
            })
            if (!aliveRef.current) return
            setCoAssigneeNotice(t('ticketCoAssigneesSaved'))
            await load()
            if (typeof onFieldValuesSaved === 'function') onFieldValuesSaved()
          } catch (err) {
            if (aliveRef.current) setError(friendlyHostError(err instanceof Error ? err.message : String(err), t))
          } finally {
            if (aliveRef.current) setCoAssigneePosting(false)
          }
        }

        const ticket = detail?.ticket ?? null
        const ticketFieldDefs = Array.isArray(detail?.ticket_fields) ? detail.ticket_fields : []
        const coAssigneeRoles = Array.isArray(detail?.roles) ? detail.roles : []
        const coAssigneesEditable = Boolean(ticket) && !readOnly
          && coAssigneeRoles.length > 0
          && ['pending', 'needs_human'].includes(ticket.status)
          && !ticket.version_gate
        const primaryAssignee = ticket?.assignee_role ?? ticket?.current_role ?? null
        const allAssignees = ticketAssigneeRoles(ticket)
        const assigneeLabel = (roleId) => roleWithHoldersLabel(
          roleId,
          detail?.roles ?? [],
          detail?.employees ?? [],
          typeof displayName === 'function' ? displayName(roleId) : roleId,
        )
        const ticketFieldsEditable = Boolean(ticket) && !readOnly
          && ticketFieldDefs.length > 0
          && ['pending', 'needs_human'].includes(ticket.status)
          && !ticket.version_gate
        const body = []
        if (!ticket) {
          if (!error) body.push(h('p', { key: 'loading', className: 'st-muted' }, loading ? t('ticketLoading') : t('ticketNoActivity')))
        } else {
          const meta = []
          const metaItem = (key, label, value) => h('div', { key, className: 'st-meta-item' },
            h('span', { className: 'st-meta-label' }, label),
            h('span', { className: 'st-meta-value' }, value))
          if (allAssignees.length > 0) {
            meta.push(metaItem('assignee', t('ticketAssignee'), h('div', { className: 'st-assignee-chips' },
              ...allAssignees.map(roleId => h('span', {
                key: roleId,
                className: `st-assignee-chip${roleId === primaryAssignee ? ' st-assignee-chip--primary' : ''}`,
              }, assigneeLabel(roleId))))))
          }
          if (ticket.assignee_employee_name) {
            meta.push(metaItem('assignee-employee', t('taskCurrentEmployee'), ticket.assignee_employee_name))
          }
          if (ticket.reporter_employee_uid) {
            meta.push(metaItem('reporter-employee', t('ticketReporter'), ticket.reporter_employee_name ?? ticket.reporter_employee_uid))
          }
          if (ticket.reporter_role) meta.push(metaItem('reporter', t('ticketReporter'), typeof displayName === 'function' ? displayName(ticket.reporter_role) : ticket.reporter_role))
          if (ticket.severity) {
            meta.push(metaItem('severity', t('ticketSeverity'), h('span', {
              className: `st-version-severity-pill st-version-severity-pill--${ticket.severity}`,
            }, ticketSeverityText(ticket.severity, t))))
          }
          if (Array.isArray(ticket.labels) && ticket.labels.length > 0) meta.push(metaItem('labels', t('ticketLabels'), ticket.labels.join(' / ')))
          if (ticket.parent) meta.push(metaItem('parent', t('ticketParent'), `${ticket.parent.task_id} · ${ticket.parent.title}`))
          if (ticket.resolution) meta.push(metaItem('resolution', t('ticketResolution'), ticketResolutionText(ticket.resolution, t)))
          if (ticket.version) meta.push(metaItem('version', t('ticketVersion'), `${ticket.version.label || ticket.version.id} · ${ticket.version.title}`))
          if (ticket.priority) {
            meta.push(metaItem('priority', t('ticketPriority'), h('span', {
              className: `st-version-priority-pill st-version-priority-pill--${ticket.priority}`,
            }, typeof priorityLabel === 'function' ? priorityLabel(ticket.priority) : ticket.priority)))
          }
          if (!ticketFieldsEditable) {
            for (const field of ticketFieldDefs) {
              const value = ticket.custom_fields?.[field.key]
              if (value === undefined || value === null) continue
              const tone = ticketFieldValueTone(field, value)
              meta.push(metaItem(`field-${field.key}`, field.label, tone
                ? h('span', { className: `st-tone-pill st-tone-pill--${tone}` }, ticketFieldValueText(field, value, t))
                : ticketFieldValueText(field, value, t)))
            }
          }
          body.push(h('div', { key: 'meta', className: 'st-meta-grid' }, ...meta))
          if (coAssigneesEditable) {
            body.push(h('div', { key: 'co-assignees', className: 'st-form-card' },
              h('div', { className: 'st-form-head' }, h('h3', { className: 'st-form-title' }, t('ticketCoAssignees'))),
              h('p', { className: 'st-muted' }, `${t('ticketPrimaryAssignee')} · ${assigneeLabel(primaryAssignee)}`),
              h('p', { className: 'st-help' }, t('ticketCoAssigneesHint')),
              h('div', { className: 'st-check-row' },
                ...coAssigneeRoles
                  .filter(role => role.role !== primaryAssignee)
                  .map(role => h('label', { key: role.role, className: 'st-check' },
                    h('input', {
                      type: 'checkbox',
                      checked: coAssigneeDraft.includes(role.role),
                      disabled: coAssigneePosting,
                      onChange: () => setCoAssigneeDraft(previous => previous.includes(role.role)
                        ? previous.filter(id => id !== role.role)
                        : [...previous, role.role]),
                    }),
                    h('span', {}, assigneeLabel(role.role))))),
              h('div', { className: 'st-field-actions' },
                h('button', {
                  type: 'button',
                  className: 'st-btn st-btn--secondary st-btn--sm',
                  disabled: coAssigneePosting,
                  onClick: () => { void saveCoAssignees() },
                }, coAssigneePosting ? t('saving') : t('ticketCoAssigneesSave')),
                coAssigneeNotice ? h('span', { className: 'st-muted', role: 'status' }, coAssigneeNotice) : null)))
          }
          if (ticketFieldsEditable) {
            body.push(h('div', { key: 'custom-fields', className: 'st-form-card' },
              h('div', { className: 'st-form-head' }, h('h3', { className: 'st-form-title' }, t('ticketFields'))),
              h('p', { className: 'st-muted' }, t('ticketFieldValuesHint')),
              h('div', { className: 'st-field-form' },
                ...ticketFieldDefs.map(field => {
                  const updateValue = (value) => setFieldDraft(prev => ({ ...prev, [field.key]: value }))
                  const value = fieldDraft[field.key] ?? ''
                  let control
                  if (field.type === 'select') {
                    control = h('select', { className: 'st-input st-select', value, onChange: (event) => updateValue(event.target.value) },
                      h('option', { value: '' }, t('ticketFieldSelectUnset')),
                      ...field.options.map(option => h('option', { key: option, value: option }, option)))
                  } else if (field.type === 'checkbox') {
                    control = h('select', { className: 'st-input st-select', value, onChange: (event) => updateValue(event.target.value) },
                      h('option', { value: '' }, t('ticketFieldUnset')),
                      h('option', { value: 'true' }, t('ticketFieldYes')),
                      h('option', { value: 'false' }, t('ticketFieldNo')))
                  } else {
                    control = h('input', {
                      className: 'st-input',
                      type: field.type === 'number' ? 'number' : field.type === 'date' ? 'date' : 'text',
                      ...(field.type === 'number' ? { step: 'any' } : {}),
                      ...(field.type === 'text' ? { maxLength: 2000 } : {}),
                      value,
                      placeholder: field.type === 'text' ? t('ticketFieldUnset') : undefined,
                      onChange: (event) => updateValue(event.target.value),
                    })
                  }
                  return h('label', { key: field.key, className: 'st-move-field' },
                    h('span', { className: 'st-move-label' }, field.label),
                    control,
                    field.description ? h('span', { className: 'st-mini-label' }, field.description) : null)
                })),
              h('div', { className: 'st-field-actions' },
                h('button', {
                  type: 'button',
                  className: 'st-btn st-btn--secondary st-btn--sm',
                  disabled: fieldPosting,
                  onClick: () => { void saveFieldValues() },
                }, fieldPosting ? t('ticketFieldSavingValues') : t('ticketFieldSaveValues')),
                fieldNotice ? h('span', { className: 'st-muted', role: 'status' }, fieldNotice) : null)))
          }
          body.push(h('div', { key: 'objective', className: 'st-form-card' },
            h('div', { className: 'st-form-head' }, h('h3', { className: 'st-form-title' }, t('ticketObjective'))),
            h('p', { className: 'st-record-field-text' }, ticket.objective || '-')))
          body.push(h('div', { key: 'acceptance', className: 'st-form-card' },
            h('div', { className: 'st-form-head' }, h('h3', { className: 'st-form-title' }, t('ticketAcceptance'))),
            h('p', { className: 'st-record-field-text' }, ticket.acceptance || '-')))
          const deps = (ticket.dependency_details ?? []).map(dep => {
            const status = dep.status ? ` · ${typeof statusLabel === 'function' ? statusLabel(dep.status) : dep.status}` : ''
            return `${dep.task_id} · ${dep.title ?? ''}${status}`
          })
          const rels = (ticket.relation_details ?? []).map(rel => {
            const kind = rel.type === 'duplicates' ? t('ticketResolutionDuplicate') : rel.type === 'relates_to' ? t('ticketRelations') : rel.type
            return `${kind} · ${rel.task_id}${rel.title ? ` · ${rel.title}` : ''}`
          })
          if (deps.length > 0 || rels.length > 0) {
            body.push(h('div', { key: 'links', className: 'st-form-card' },
              h('div', { className: 'st-form-head' }, h('h3', { className: 'st-form-title' }, t('ticketRelations'))),
              deps.length > 0 ? h('p', { className: 'st-record-field-text' }, `${t('ticketBlockedBy')}: ${deps.join(' / ')}`) : null,
              rels.length > 0 ? h('p', { className: 'st-record-field-text' }, rels.join(' / ')) : null))
          }
          const events = [
            ...(detail.comments ?? []).map(comment => ({
              key: `c-${comment.id}`,
              at: comment.created_at,
              kind: 'comment',
              label: t('ticketComment'),
              actor: 'pm',
              text: comment.content,
              evidence: null,
            })),
            ...(detail.history ?? []).map((entry, index) => ({
              key: `h-${index}-${entry.at}`,
              at: entry.at,
              kind: 'history',
              label: typeof outcomeLabel === 'function' ? outcomeLabel(entry.outcome) : entry.outcome,
              actor: entry.role,
              text: entry.summary,
              evidence: entry.evidence,
            })),
          ].sort((a, b) => String(b.at ?? '').localeCompare(String(a.at ?? '')))
          const activity = events.length === 0
            ? h('p', { className: 'st-muted' }, t('ticketNoActivity'))
            : h('div', { className: 'st-focus-list' }, ...events.map(event => h('div', { key: event.key, className: 'st-focus-item' },
                h('div', { className: 'st-item-head' },
                  h('div', { className: 'st-item-title' }, h('span', { className: 'st-id' }, event.label || '-')),
                  h('span', { className: 'st-muted' }, `${typeof dateLabel === 'function' ? dateLabel(event.at) : (event.at ?? '')}${event.kind === 'history' && event.actor ? ` · ${typeof displayName === 'function' ? displayName(event.actor) : event.actor}` : ''}`)),
                h('p', { className: 'st-record-field-text' }, event.text || '-'),
                event.evidence ? h('p', { className: 'st-muted' }, event.evidence) : null)))
          body.push(h('div', { key: 'activity', className: 'st-form-card' },
            h('div', { className: 'st-form-head' }, h('h3', { className: 'st-form-title' }, t('ticketActivity'))),
            activity))
        }

        const header = h('div', { className: 'st-gate-head' },
          h('div', { className: 'st-gate-icon' }, h(Icon, { name: 'activity', size: 18 })),
          h('div', { className: 'st-gate-copy' },
            h('div', { className: 'st-ticket-dialog-title' },
              ticket ? ticketTypeTag(ticket.type, t, detail?.ticket_types ?? []) : null,
              h('h2', { className: 'st-gate-title' }, ticket ? `${ticket.task_id} · ${ticket.title}` : t('ticketDetailTitle'))),
            h('p', { className: 'st-gate-hint' }, ticket ? (typeof statusLabel === 'function' ? statusLabel(ticket.status) : ticket.status) : '')),
          h('button', {
            type: 'button',
            className: 'st-btn st-btn--ghost st-btn--icon st-btn--sm',
            style: { marginLeft: 'auto' },
            'aria-label': t('close'),
            title: t('close'),
            onClick: onClose,
          }, h(Icon, { name: 'close', size: 16 })))
        const footer = readOnly
          ? h('div', { className: 'st-gate-footer' }, h('span', { className: 'st-muted' }, t('ticketReadOnlyNote')))
          : h('div', { className: 'st-gate-footer' },
              h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px', width: '100%' } },
                h('textarea', {
                  className: 'st-input',
                  rows: 3,
                  placeholder: t('ticketCommentPlaceholder'),
                  value: draft,
                  onChange: (event) => setDraft(event.target.value),
                  disabled: posting,
                }),
                h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' } },
                  h('span', { className: 'st-muted' }, notice),
                  h('button', {
                    type: 'button',
                    className: 'st-btn st-btn--primary st-btn--sm',
                    disabled: posting || !draft.trim(),
                    onClick: () => { void postComment() },
                  }, posting ? t('ticketCommenting') : t('ticketSendComment')))))

        return ReactDOM.createPortal(
          h('div', {
            className: 'st-backdrop',
            style: { zIndex: 10030 },
            onMouseDown: (event) => { if (event.target === event.currentTarget) onClose() },
          }, h('div', {
            className: 'st-dialog',
            role: 'dialog',
            'aria-modal': true,
            'aria-label': t('ticketDetailTitle'),
            tabIndex: -1,
          },
            header,
            h('div', { className: 'st-gate-body', style: { flex: '1 1 auto' } },
              error ? h('p', { className: 'st-gate-error' }, error) : null,
              ...body),
            footer)),
          document.body,
        )
      }

      function TicketMoveDialog({ t, sessionId, task, action, onClose, onDone }) {
        const [busy, setBusy] = React.useState(false)
        const [error, setError] = React.useState('')
        const [resolution, setResolution] = React.useState('')
        const [question, setQuestion] = React.useState('')
        const [optionsText, setOptionsText] = React.useState('')
        const [answer, setAnswer] = React.useState('')
        const aliveRef = React.useRef(true)
        const fieldRef = React.useRef(null)

        React.useEffect(() => {
          aliveRef.current = true
          return () => { aliveRef.current = false }
        }, [])

        React.useEffect(() => {
          if (fieldRef.current) fieldRef.current.focus()
        }, [])

        React.useEffect(() => {
          const onKey = (event) => {
            if (event.key !== 'Escape') return
            event.preventDefault()
            if (!busy) onClose()
          }
          document.addEventListener('keydown', onKey)
          return () => document.removeEventListener('keydown', onKey)
        }, [busy, onClose])

        async function submit() {
          if (busy) return
          if (action === 'close' && !resolution) {
            setError(t('ticketMovePickReason'))
            return
          }
          if (action === 'escalate' && !question.trim()) {
            setError(t('ticketMoveQuestionRequired'))
            return
          }
          if (action === 'resume' && !answer.trim()) {
            setError(t('ticketMoveAnswerRequired'))
            return
          }
          setBusy(true)
          setError('')
          try {
            const payload = {
              sessionId,
              action,
              task_id: task.id,
              expected_revision: task.revision,
            }
            if (action === 'close') payload.resolution = resolution
            if (action === 'escalate') {
              payload.question = question.trim()
              payload.options = optionsText.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
            }
            if (action === 'resume') payload.answer = answer.trim()
            const result = await call('ticketTransition', payload)
            if (!aliveRef.current) return
            onDone(result)
          } catch (err) {
            if (aliveRef.current) {
              setError(friendlyHostError(err instanceof Error ? err.message : String(err), t))
            }
          } finally {
            if (aliveRef.current) setBusy(false)
          }
        }

        const title = action === 'close'
          ? t('ticketMoveCloseTitle')
          : action === 'escalate' ? t('ticketMoveEscalateTitle') : t('ticketMoveResumeTitle')
        const submitLabel = action === 'close'
          ? t('ticketMoveSubmitClose')
          : action === 'escalate' ? t('ticketMoveSubmitEscalate') : t('ticketMoveSubmitResume')
        const options = Array.isArray(task.gate_options) ? task.gate_options : []
        const bodyNodes = []
        if (action === 'close') {
          bodyNodes.push(h('p', { key: 'close-hint', className: 'st-record-field-text' }, t('ticketMoveCloseHint')))
          bodyNodes.push(h('label', { key: 'reason', className: 'st-move-field' },
            h('span', { className: 'st-move-label' }, t('ticketMoveReason')),
            h('select', {
              ref: fieldRef,
              className: 'st-input st-select',
              value: resolution,
              disabled: busy,
              onChange: (event) => setResolution(event.target.value),
            },
              h('option', { value: '' }, t('ticketMovePickReason')),
              ...['duplicate', 'wontfix', 'obsolete', 'cancelled'].map(item => h('option', { key: item, value: item }, ticketResolutionText(item, t))))))
        } else if (action === 'escalate') {
          bodyNodes.push(h('p', { key: 'escalate-hint', className: 'st-record-field-text' }, t('ticketMoveEscalateHint')))
          bodyNodes.push(h('label', { key: 'question', className: 'st-move-field' },
            h('span', { className: 'st-move-label' }, t('ticketMoveQuestion')),
            h('textarea', {
              ref: fieldRef,
              className: 'st-input',
              rows: 3,
              value: question,
              disabled: busy,
              placeholder: t('ticketMoveQuestionPlaceholder'),
              onChange: (event) => setQuestion(event.target.value),
            })))
          bodyNodes.push(h('label', { key: 'options', className: 'st-move-field' },
            h('span', { className: 'st-move-label' }, t('ticketMoveOptions')),
            h('textarea', {
              className: 'st-input',
              rows: 3,
              value: optionsText,
              disabled: busy,
              placeholder: t('ticketMoveOptionsPlaceholder'),
              onChange: (event) => setOptionsText(event.target.value),
            })))
        } else {
          bodyNodes.push(h('p', { key: 'resume-hint', className: 'st-record-field-text' }, t('ticketMoveResumeHint')))
          if (task.question) {
            bodyNodes.push(h('div', { key: 'resume-question', className: 'st-form-card' },
              h('span', { className: 'st-move-label' }, t('ticketMoveResumeQuestion')),
              h('p', { className: 'st-record-field-text' }, task.question)))
          }
          if (options.length > 0) {
            bodyNodes.push(h('div', { key: 'resume-options', className: 'st-move-options' },
              ...options.map(option => h('button', {
                key: option,
                type: 'button',
                className: 'st-btn st-btn--ghost st-btn--sm',
                disabled: busy,
                onClick: () => setAnswer(option),
              }, option))))
          }
          bodyNodes.push(h('label', { key: 'answer', className: 'st-move-field' },
            h('span', { className: 'st-move-label' }, t('ticketMoveAnswer')),
            h('textarea', {
              ref: fieldRef,
              className: 'st-input',
              rows: 3,
              value: answer,
              disabled: busy,
              placeholder: t('ticketMoveAnswerPlaceholder'),
              onChange: (event) => setAnswer(event.target.value),
            })))
        }

        return ReactDOM.createPortal(
          h('div', {
            className: 'st-backdrop',
            style: { zIndex: 10040 },
            onMouseDown: (event) => {
              if (event.target === event.currentTarget && !busy) onClose()
            },
          }, h('div', {
            className: 'st-dialog st-dialog--compact st-gate',
            role: 'dialog',
            'aria-modal': true,
            'aria-label': title,
            tabIndex: -1,
          },
            h('div', { className: 'st-gate-head' },
              h('div', { className: 'st-gate-icon', 'aria-hidden': true }, h(Icon, { name: 'alert', size: 18 })),
              h('div', { className: 'st-gate-copy' },
                h('h2', { className: 'st-gate-title' }, title),
                h('p', { className: 'st-gate-hint' }, `${task.id} · ${task.title}`)),
              h('button', {
                type: 'button',
                className: 'st-btn st-btn--ghost st-btn--icon st-btn--sm',
                style: { marginLeft: 'auto' },
                'aria-label': t('close'),
                title: t('close'),
                disabled: busy,
                onClick: onClose,
              }, h(Icon, { name: 'close', size: 16 }))),
            h('div', { className: 'st-gate-body', style: { padding: '14px 22px 0', gap: '12px', flex: '1 1 auto' } },
              error ? h('p', { className: 'st-gate-error', role: 'alert' }, error) : null,
              ...bodyNodes),
            h('div', { className: 'st-gate-footer', style: { gap: '8px' } },
              h('button', {
                type: 'button',
                className: 'st-btn st-btn--secondary st-btn--sm',
                disabled: busy,
                onClick: onClose,
              }, t('cancel')),
              h('button', {
                type: 'button',
                className: 'st-btn st-btn--primary st-btn--sm',
                disabled: busy,
                onClick: () => { void submit() },
              }, busy ? t('ticketMoveBusy') : submitLabel))),
          ),
          document.body,
        )
      }

      function RoleMeetingDialog({ t, sessionId, employees, roles, onClose, onOpenPm }) {
        const roleById = new Map((roles ?? []).map(role => [role.role, role]))
        const candidates = (employees ?? []).filter(employee => employee.enabled !== false
          && !employee.is_primary_pm
          && (employee.roles ?? []).some(roleId => roleById.get(roleId)?.assignable))
        const [selected, setSelected] = React.useState([])
        const [topic, setTopic] = React.useState('')
        const [interrupt, setInterrupt] = React.useState(false)
        const [pending, setPending] = React.useState(false)
        const [error, setError] = React.useState('')
        const [result, setResult] = React.useState(null)
        const topicRef = React.useRef(null)

        React.useEffect(() => {
          if (topicRef.current) topicRef.current.focus()
        }, [])

        function toggleEmployee(employeeUid) {
          setError('')
          setSelected(current => {
            if (current.includes(employeeUid)) return current.filter(uid => uid !== employeeUid)
            if (current.length >= 5) {
              setError(t('meetingMaxRoles'))
              return current
            }
            return [...current, employeeUid]
          })
        }

        async function startMeeting() {
          if (selected.length < 2) {
            setError(t('meetingMinRoles'))
            return
          }
          if (selected.length > 5) {
            setError(t('meetingMaxRoles'))
            return
          }
          if (!topic.trim()) {
            setError(t('meetingTopicRequired'))
            return
          }
          setPending(true)
          setError('')
          try {
            const value = await call('startEmployeeMeeting', {
              sessionId,
              employees: selected,
              topic: topic.trim(),
              confirm: true,
              interrupt,
              ...(interrupt ? { interrupt_confirmed: true } : {}),
            })
            setResult(value)
          } catch (err) {
            setError(err instanceof Error ? err.message : String(err))
          } finally {
            setPending(false)
          }
        }

        const form = h(React.Fragment, null,
          error ? h('p', { className: 'st-gate-error', role: 'alert' }, error) : null,
          candidates.length < 2
            ? h('div', { className: 'st-banner st-banner--warn', role: 'status' },
                h(Icon, { name: 'alert', size: 15 }),
                h('span', {}, t('meetingNoRoles')))
            : h(React.Fragment, null,
                h('label', { className: 'st-field' },
                  h('span', { className: 'st-label' }, t('meetingTopicLabel')),
                  h('textarea', {
                    ref: topicRef,
                    className: 'st-input',
                    value: topic,
                    maxLength: 4000,
                    rows: 3,
                    placeholder: t('meetingTopicPlaceholder'),
                    onChange: (event) => { setTopic(event.target.value); setError('') },
                    disabled: pending,
                  })),
                h('div', { className: 'st-field' },
                  h('span', { className: 'st-label' }, t('meetingRolesLabel')),
                  h('span', { className: 'st-help' }, t('meetingRolesHelp')),
                  h('div', { className: 'st-meeting-roles', role: 'group', 'aria-label': t('meetingRolesLabel') },
                    ...candidates.map(employee => h('label', { key: employee.uid, className: 'st-meeting-role' },
                      h('input', {
                        type: 'checkbox',
                        checked: selected.includes(employee.uid),
                        disabled: pending || (!selected.includes(employee.uid) && selected.length >= 5),
                        onChange: () => toggleEmployee(employee.uid),
                      }),
                      h('span', { className: 'st-meeting-role-body' },
                        h('span', { className: 'st-meeting-role-name' }, employeeDisplayName(employee)),
                        h('span', { className: 'st-meeting-role-meta' }, `${employee.uid} · ${t('meetingRolePrivateNote')}`)),
                      employee.activity?.status === 'working'
                        ? h(Badge, { tone: 'warn' }, t('meetingWorkingTag'))
                        : null))),
                  h('span', { className: 'st-meeting-selected' }, `${t('meetingSelected')} ${selected.length} / 5`)),
                h('label', { className: 'st-check' },
                  h('input', {
                    type: 'checkbox',
                    checked: interrupt,
                    disabled: pending,
                    onChange: (event) => { setInterrupt(event.target.checked); setError('') },
                  }),
                  h('span', {}, t('meetingInterruptLabel'))),
                interrupt
                  ? h('div', { className: 'st-banner st-banner--warn', role: 'status' },
                      h(Icon, { name: 'alert', size: 15 }),
                      h('span', {}, t('meetingInterruptHelp')))
                  : null))

        const running = h('div', { className: 'st-meeting-progress', role: 'status' },
          h('span', { className: 'st-spinner', 'aria-hidden': true }),
          h('div', {},
            h('div', {}, t('meetingRunning')),
            h('p', { className: 'st-meeting-note' }, t('meetingRunningHint'))))

        const resultView = result
          ? h('div', { className: 'st-meeting-summary' },
              h('div', { className: 'st-banner', role: 'status' },
                h(Icon, { name: 'check', size: 15 }),
                h('div', {},
                  h('div', {}, t('meetingResultTitle')),
                  h('div', { className: 'st-meeting-note' }, t('meetingResultHint')))),
              result.participants?.length
                ? h(React.Fragment, null,
                    ...result.participants.map(participant => h('article', {
                      key: participant.employee_uid ?? participant.name,
                      className: `st-meeting-speech${participant.ok ? '' : ' st-meeting-speech--failed'}`,
                    },
                      h('div', { className: 'st-meeting-speech-head' },
                        h('span', {}, participant.display_name ?? participant.employee_name ?? participant.name),
                        h('span', { className: 'st-meeting-speech-meta' }, participant.employee_uid ?? ''),
                        participant.ok ? null : h(Badge, { tone: 'warn' }, t('meetingFailedSpeech'))),
                      h('p', { className: 'st-meeting-speech-text' },
                        participant.ok
                          ? participant.output
                          : [participant.diagnostic, participant.output].filter(Boolean).join('\n\n') || t('meetingFailedSpeech')))))
                : h('p', { className: 'st-meeting-note' }, t('meetingFailedSpeech')),
              result.interrupted?.length
                ? h('div', { className: 'st-banner st-banner--warn', role: 'status' },
                    h(Icon, { name: 'alert', size: 15 }),
                    h('div', {},
                      h('div', {}, t('meetingInterrupted')),
                      ...result.interrupted.map(item => h('div', { key: item.employee_uid ?? item.role, className: 'st-meeting-note' },
                        `${item.employee_name ?? item.employee_uid ?? item.role} · ${item.task_id ?? ''} · ${item.cancellation?.method ?? ''}`))))
                : null,
              result.interrupt_skipped?.length
                ? h('p', { className: 'st-meeting-note' }, `${t('meetingInterruptSkipped')}：${result.interrupt_skipped.join('、')}`)
                : null,
              result.record_path
                ? h('p', { className: 'st-meeting-note' }, `${t('meetingRecord')}：${result.record_path}`)
                : result.record_error
                  ? h('p', { className: 'st-gate-error', role: 'alert' }, result.record_error)
                  : null,
              h('p', { className: 'st-meeting-note' }, result.pm_notified ? t('meetingPmNotified') : t('meetingPmNotNotified')))
          : null

        const body = h('div', { className: 'st-gate-body' }, pending ? running : (result ? resultView : form))
        const footer = h('div', { className: 'st-gate-footer' },
          result
            ? h(React.Fragment, null,
                result.pm_session_id
                  ? h('button', {
                      type: 'button',
                      className: 'st-btn st-btn--primary st-btn--sm',
                      onClick: () => onOpenPm(result.pm_session_id),
                    }, t('meetingOpenPm'))
                  : null,
                h('button', { type: 'button', className: 'st-btn st-btn--secondary st-btn--sm', onClick: onClose }, t('close')))
            : h(React.Fragment, null,
                h('button', {
                  type: 'button',
                  className: 'st-btn st-btn--secondary st-btn--sm',
                  disabled: pending,
                  onClick: onClose,
                }, t('cancel')),
                h('button', {
                  type: 'button',
                  className: 'st-btn st-btn--primary st-btn--sm',
                  disabled: pending || candidates.length < 2 || selected.length < 2 || selected.length > 5 || !topic.trim(),
                  onClick: () => { void startMeeting() },
                }, interrupt ? t('meetingStartInterrupt') : t('meetingStart'))))

        return ReactDOM.createPortal(
          h('div', {
            className: 'st-backdrop',
            style: { zIndex: 10020 },
            onMouseDown: (event) => {
              if (event.target === event.currentTarget && !pending) onClose()
            },
          }, h('div', {
            className: 'st-dialog st-dialog--compact st-gate st-meeting',
            role: 'dialog',
            'aria-modal': true,
            'aria-label': t('meetingTitle'),
            tabIndex: -1,
          },
            h('div', { className: 'st-gate-head' },
              h('div', { className: 'st-gate-icon', 'aria-hidden': true }, h(Icon, { name: 'team', size: 18 })),
              h('div', { className: 'st-gate-copy' },
                h('h2', { className: 'st-gate-title' }, t('meetingTitle')),
                h('p', { className: 'st-gate-hint' }, t('meetingHint')))),
            body,
            footer)),
          document.body,
        )
      }

      function RoleChatGate({ gate, t, onClose, onMessage, onForce }) {
        const inputRef = React.useRef(null)
        const [draft, setDraft] = React.useState('')
        const [notice, setNotice] = React.useState('')
        const [error, setError] = React.useState('')
        const [pending, setPending] = React.useState('')
        const [confirmForce, setConfirmForce] = React.useState(false)
        React.useEffect(() => {
          setDraft('')
          setNotice('')
          setError('')
          setPending('')
          setConfirmForce(false)
          if (inputRef.current) inputRef.current.focus()
        }, [gate.key])
        if (!gate) return null
        const lookup = gate.lookup ?? {}
        const person = lookup.chat?.display_name ?? employeeDisplayName(lookup.employee ?? lookup.chat)
        const activeTask = (lookup.activity?.current_tasks ?? [])[0] ?? null
        const activeWorker = activeTask?.active_worker ?? null
        const startedAt = activeWorker?.started_at ?? activeWorker?.dispatched_at ?? null
        const busyLine = [
          person,
          t('roleChatBusyPrefix'),
          activeTask ? `${activeTask.id}${activeTask.title ? ` · ${activeTask.title}` : ''}` : '',
          activeWorker?.claimant === 'employee-seat' ? t('roleChatBusySeat') : '',
        ].filter(Boolean).join(' ')
        async function leaveMessage() {
          const content = draft.trim()
          if (!content) {
            setError(t('roleMessageEmpty'))
            return
          }
          setPending('message')
          setError('')
          setNotice('')
          try {
            await onMessage(content)
            setDraft('')
            setNotice(t('roleMessageLeft'))
          } catch (err) {
            setError(err instanceof Error ? err.message : String(err))
          } finally {
            setPending('')
          }
        }
        async function forceMeeting() {
          setPending('force')
          setError('')
          try {
            await onForce()
          } catch (err) {
            setError(err instanceof Error ? err.message : String(err))
            setPending('')
            setConfirmForce(false)
          }
        }
        let startedLabel = ''
        if (startedAt) {
          try { startedLabel = new Date(startedAt).toLocaleString() } catch { startedLabel = String(startedAt) }
        }
        const head = h('div', { className: 'st-gate-head' },
          h('div', { className: 'st-gate-icon', 'aria-hidden': true }, h(Icon, { name: 'alert', size: 18 })),
          h('div', { className: 'st-gate-copy' },
            h('h2', { className: 'st-gate-title' }, t('roleChatBusyTitle')),
            h('p', { className: 'st-gate-text' }, busyLine),
            startedLabel ? h('p', { className: 'st-gate-meta' }, `${t('roleChatStartedAt')} ${startedLabel}`) : null,
            h('p', { className: 'st-gate-hint' }, t('roleChatBusyHint'))))
        const actions = h('div', { className: 'st-gate-actions' },
          h('button', {
            type: 'button',
            className: 'st-btn st-btn--primary',
            disabled: Boolean(pending),
            onClick: () => { void leaveMessage() },
          }, pending === 'message' ? t('saving') : t('roleMessageSend')),
          h('button', {
            type: 'button',
            className: 'st-btn st-btn--danger',
            disabled: Boolean(pending),
            onClick: () => setConfirmForce(true),
          }, t('roleForceMeeting')))
        const body = h('div', { className: 'st-gate-body' },
          notice ? h('p', { className: 'st-gate-notice', role: 'status' }, notice) : null,
          error ? h('p', { className: 'st-gate-error', role: 'alert' }, error) : null,
          h('label', { className: 'st-field' },
            h('span', { className: 'st-label' }, t('roleMessageLabel')),
            h('textarea', {
              ref: inputRef,
              className: 'st-input',
              value: draft,
              maxLength: 4000,
              placeholder: t('roleMessagePlaceholder'),
              onChange: (event) => { setDraft(event.target.value); setError('') },
            }),
            h('span', { className: 'st-help' }, t('roleMessageHelp'))),
          actions,
          confirmForce
            ? h('div', { className: 'st-confirm-card' },
                h('h3', { className: 'st-confirm-title' }, t('roleForceConfirmTitle')),
                h('p', { className: 'st-confirm-text' }, t('roleForceConfirmText')),
                h('div', { className: 'st-confirm-actions' },
                  h('button', {
                    type: 'button',
                    className: 'st-btn st-btn--danger st-btn--sm',
                    disabled: Boolean(pending),
                    onClick: () => { void forceMeeting() },
                  }, pending === 'force' ? t('roleForceWorking') : t('roleForceConfirmButton')),
                  h('button', {
                    type: 'button',
                    className: 'st-btn st-btn--secondary st-btn--sm',
                    disabled: Boolean(pending),
                    onClick: () => setConfirmForce(false),
                  }, t('cancel'))))
            : null)
        const footer = h('div', { className: 'st-gate-footer' },
          h('button', { type: 'button', className: 'st-btn st-btn--secondary st-btn--sm', disabled: Boolean(pending), onClick: onClose }, t('close')))
        return ReactDOM.createPortal(
          h('div', {
            className: 'st-backdrop',
            style: { zIndex: 10020 },
            onMouseDown: (event) => { if (event.target === event.currentTarget && !pending) onClose() },
          }, h('div', {
            className: 'st-dialog st-dialog--compact st-gate',
            role: 'dialog',
            'aria-modal': true,
            'aria-label': t('roleChatBusyTitle'),
            tabIndex: -1,
          }, head, body, footer)),
          document.body,
        )
      }

      function PanelDock(props) {
        const sessionId = props.sessionId
        const t = typeof props.t === 'function' ? props.t : fallbackText
        const [open, setOpen] = React.useState(false)
        const [data, setData] = React.useState(null)
        const [tabCounts, setTabCounts] = React.useState(null)
        const ticketFieldDefinitions = Array.isArray(data?.ticket_fields) ? data.ticket_fields : []
        const ticketTypeDefinitions = Array.isArray(data?.ticket_types) ? data.ticket_types : []
        const [loading, setLoading] = React.useState(false)
        const [error, setError] = React.useState('')
        const [refreshFailed, setRefreshFailed] = React.useState(false)
        const [busy, setBusy] = React.useState('')
        const [notice, setNotice] = React.useState('')
        const [roleChatGate, setRoleChatGate] = React.useState(null)
        const [meetingOpen, setMeetingOpen] = React.useState(false)
        const [usageLoading, setUsageLoading] = React.useState(false)
        const [roleResetConfirm, setRoleResetConfirm] = React.useState(null)
        const [activeTab, setActiveTab] = React.useState('overview')
        const [versionsData, setVersionsData] = React.useState(null)
        const [versionsLoading, setVersionsLoading] = React.useState(false)
        const [versionsError, setVersionsError] = React.useState('')
        const [versionsNotice, setVersionsNotice] = React.useState('')
        const [versionsBusy, setVersionsBusy] = React.useState('')
        const [selectedVersionId, setSelectedVersionId] = React.useState(null)
        const [versionExpanded, setVersionExpanded] = React.useState(true)
        const [expandedVersionTicketIds, setExpandedVersionTicketIds] = React.useState([])
        const [versionPlanCreating, setVersionPlanCreating] = React.useState(false)
        const [versionPlanForm, setVersionPlanForm] = React.useState({ label: '', title: '', objective: '', release_criteria: '', target_at: '' })
        const [versionPlanEditingId, setVersionPlanEditingId] = React.useState(null)
        const [versionPlanEditForm, setVersionPlanEditForm] = React.useState({ label: '', title: '', objective: '', release_criteria: '', target_at: '' })
        const [versionConfirm, setVersionConfirm] = React.useState(null)
        const [versionTicketPickerOpen, setVersionTicketPickerOpen] = React.useState(false)
        const [versionTicketPickerQuery, setVersionTicketPickerQuery] = React.useState('')
        const [versionTicketPickerIds, setVersionTicketPickerIds] = React.useState([])
        const [editing, setEditing] = React.useState(false)
        const [editingEmployeeUid, setEditingEmployeeUid] = React.useState(null)
      const [form, setForm] = React.useState({ name: '', roles: [], charter: '', inherit: true, provider: '', modelId: '', effort: '', wakeEnabled: false, wakeMinutes: 30, dispatchViaChat: false, enabled: true })
        const [formError, setFormError] = React.useState('')
        const [modelCatalog, setModelCatalog] = React.useState({ value: null, status: 'idle', error: null })
        const [minutes, setMinutes] = React.useState(60)
        const [adoptConfirm, setAdoptConfirm] = React.useState(false)
        const [detailEmployeeUid, setDetailEmployeeUid] = React.useState(null)
        const [detailTab, setDetailTab] = React.useState('overview')
        const [detailData, setDetailData] = React.useState(null)
        const [detailLoading, setDetailLoading] = React.useState(false)
        const [detailLoadingMore, setDetailLoadingMore] = React.useState('')
        const [detailError, setDetailError] = React.useState('')
        const [deleteConfirmRole, setDeleteConfirmRole] = React.useState(null)
        const [deleteError, setDeleteError] = React.useState('')
        const [roleEditing, setRoleEditing] = React.useState(null)
        const [roleFormError, setRoleFormError] = React.useState('')
        const [mainPanelHeight, setMainPanelHeight] = React.useState(null)
        const [detailPanelHeight, setDetailPanelHeight] = React.useState(null)
        const [dragOffset, setDragOffset] = React.useState({ x: 0, y: 0 })
        const [dragging, setDragging] = React.useState(false)
        const [taskQuery, setTaskQuery] = React.useState('')
        const [taskStatusFilter, setTaskStatusFilter] = React.useState('all')
        const [taskTypeFilter, setTaskTypeFilter] = React.useState('all')
        const [taskAssigneeFilter, setTaskAssigneeFilter] = React.useState('all')
        const [taskReporterFilter, setTaskReporterFilter] = React.useState('all')
        const [taskAssigneeEmployeeFilter, setTaskAssigneeEmployeeFilter] = React.useState('all')
        const [taskReporterEmployeeFilter, setTaskReporterEmployeeFilter] = React.useState('all')
        const [taskLabelFilter, setTaskLabelFilter] = React.useState('all')
        const [taskFieldFilters, setTaskFieldFilters] = React.useState({})
        const [fieldFiltersOpen, setFieldFiltersOpen] = React.useState(false)
        const [selectedSharedViewId, setSelectedSharedViewId] = React.useState(null)
        const [ticketTaskId, setTicketTaskId] = React.useState(null)
        const [expandedTaskIds, setExpandedTaskIds] = React.useState([])
        const [taskDetailCache, setTaskDetailCache] = React.useState({})
        const [taskDetailLoadingIds, setTaskDetailLoadingIds] = React.useState([])
        const [taskDetailErrors, setTaskDetailErrors] = React.useState({})
        const [taskLayout, setTaskLayout] = React.useState('list')
        const [selectedViewId, setSelectedViewId] = React.useState(null)
        const [taskViewName, setTaskViewName] = React.useState('')
        const [taskViewBusy, setTaskViewBusy] = React.useState(false)
        const [sharedViewBusy, setSharedViewBusy] = React.useState('')
        const [taskViewNotice, setTaskViewNotice] = React.useState('')
        const [taskViewError, setTaskViewError] = React.useState('')
        const [ticketMove, setTicketMove] = React.useState(null)
        const [ticketMoveNotice, setTicketMoveNotice] = React.useState('')
        const [ticketMoveError, setTicketMoveError] = React.useState('')
        const [ticketMoving, setTicketMoving] = React.useState(null)
        const [dragTicketId, setDragTicketId] = React.useState(null)
        const [ticketFieldForm, setTicketFieldForm] = React.useState(emptyTicketFieldForm)
        const [ticketFieldEditingKey, setTicketFieldEditingKey] = React.useState('')
        const [ticketFieldBusy, setTicketFieldBusy] = React.useState(false)
        const [ticketFieldNotice, setTicketFieldNotice] = React.useState('')
        const [ticketFieldError, setTicketFieldError] = React.useState('')
        const [ticketCreating, setTicketCreating] = React.useState(false)
        const [ticketCreateForm, setTicketCreateForm] = React.useState({ type: 'task', repo_id: '', repo_ids: [], title: '', objective: '', acceptance: '', priority: 'normal', reporter_role: 'pm', steps: [], step_assignees: [], assignee_roles: [] })
        const [ticketCreateBusy, setTicketCreateBusy] = React.useState(false)
        const [ticketCreateError, setTicketCreateError] = React.useState('')
        const [ticketCreateNotice, setTicketCreateNotice] = React.useState('')
        const [repoForm, setRepoForm] = React.useState({ id: '', name: '', path: '', integration_command: '', integration_timeout_ms: 300000, enabled: true, access_read: [], access_write: [] })
        const [repoEditingId, setRepoEditingId] = React.useState(null)
        const [repoBusy, setRepoBusy] = React.useState(false)
        const [repoError, setRepoError] = React.useState('')
        const [repoNotice, setRepoNotice] = React.useState('')
        const [repoRemoving, setRepoRemoving] = React.useState(null)
        const [ticketTypeForm, setTicketTypeForm] = React.useState({ key: '', label: '', description: '', color: 'teal', steps: [] })
        const [ticketTypeEditingKey, setTicketTypeEditingKey] = React.useState('')
        const [ticketTypeBusy, setTicketTypeBusy] = React.useState(false)
        const [ticketTypeNotice, setTicketTypeNotice] = React.useState('')
        const [ticketTypeError, setTicketTypeError] = React.useState('')
        React.useEffect(() => {
          setTicketFieldEditingKey('')
          setTicketFieldForm(emptyTicketFieldForm())
          setTicketFieldBusy(false)
          setTicketFieldNotice('')
          setTicketFieldError('')
          setTicketCreating(false)
          setTicketCreateBusy(false)
          setTicketCreateError('')
          setTicketCreateNotice('')
          setTicketTypeEditingKey('')
          setTicketTypeForm({ key: '', label: '', description: '', color: 'teal', steps: [] })
          setTicketTypeBusy(false)
          setTicketTypeNotice('')
          setTicketTypeError('')
          setVersionTicketPickerOpen(false)
          setVersionTicketPickerIds([])
          setVersionTicketPickerQuery('')
          setExpandedTaskIds([])
          setTaskDetailCache({})
          setTaskDetailLoadingIds([])
          setTaskDetailErrors({})
          setVersionExpanded(true)
          setExpandedVersionTicketIds([])
        }, [sessionId])
        const [templates, setTemplates] = React.useState(null)
        const [templatesLoading, setTemplatesLoading] = React.useState(false)
        const [templatesError, setTemplatesError] = React.useState('')
        const [templatesCustomError, setTemplatesCustomError] = React.useState('')
        const [templatePreview, setTemplatePreview] = React.useState(null)
        const [templatePreviewId, setTemplatePreviewId] = React.useState(null)
        const [templatePreviewLoading, setTemplatePreviewLoading] = React.useState(false)
        const [templatePreviewError, setTemplatePreviewError] = React.useState('')
        const [templateDraft, setTemplateDraft] = React.useState(null)
        const [templateDraftError, setTemplateDraftError] = React.useState('')
        const [templateRoleForm, setTemplateRoleForm] = React.useState(null)
        const [templateRoleError, setTemplateRoleError] = React.useState('')
        const [templateDeleteConfirmId, setTemplateDeleteConfirmId] = React.useState(null)
        const [templateNotice, setTemplateNotice] = React.useState('')
        const [templateActionError, setTemplateActionError] = React.useState('')
        const [showTemplateBeforeInit, setShowTemplateBeforeInit] = React.useState(false)
        const [toolLibrary, setToolLibrary] = React.useState(null)
        const [toolLibraryLoading, setToolLibraryLoading] = React.useState(false)
        const [toolLibraryError, setToolLibraryError] = React.useState('')
        const [toolForm, setToolForm] = React.useState(null)
        const [toolFormError, setToolFormError] = React.useState('')
        const [toolNotice, setToolNotice] = React.useState('')
        const [toolActionError, setToolActionError] = React.useState('')
        const [toolBusy, setToolBusy] = React.useState('')
        const [toolConfirm, setToolConfirm] = React.useState(null)
        const [documentLibrary, setDocumentLibrary] = React.useState(null)
        const [documentLibraryLoading, setDocumentLibraryLoading] = React.useState(false)
        const [documentLibraryError, setDocumentLibraryError] = React.useState('')
        const [documentOwnerUid, setDocumentOwnerUid] = React.useState('')
        const [documentFolderId, setDocumentFolderId] = React.useState('')
        const [documentDetail, setDocumentDetail] = React.useState(null)
        const [documentDetailLoading, setDocumentDetailLoading] = React.useState(false)
        const [documentDetailError, setDocumentDetailError] = React.useState('')
        const [documentNotice, setDocumentNotice] = React.useState('')
        const [documentActionError, setDocumentActionError] = React.useState('')
        const [documentForm, setDocumentForm] = React.useState(null)
        const [documentFormError, setDocumentFormError] = React.useState('')
        const [documentConfirm, setDocumentConfirm] = React.useState(null)
        const [documentBusy, setDocumentBusy] = React.useState('')
        const [documentTreeExpanded, setDocumentTreeExpanded] = React.useState({})
        const [mailboxView, setMailboxView] = React.useState(null)
        const [mailboxLoading, setMailboxLoading] = React.useState(false)
        const [mailboxError, setMailboxError] = React.useState('')
        const [mailboxEmployeeUid, setMailboxEmployeeUid] = React.useState('')
        const [mailboxStatusFilter, setMailboxStatusFilter] = React.useState('all')
        const [mailboxExpanded, setMailboxExpanded] = React.useState({})

        const uidRef = React.useRef(null)
        if (!uidRef.current) uidRef.current = `st-${Math.random().toString(36).slice(2, 10)}`
        const uid = uidRef.current

        const panelRef = React.useRef(null)
        const bodyRef = React.useRef(null)
        const openButtonRef = React.useRef(null)
        const wasOpenRef = React.useRef(false)
        const mainTitleRef = React.useRef(null)
        const loadRequestRef = React.useRef(0)
        const usageRequestRef = React.useRef(0)
        const detailRequestRef = React.useRef(0)
        const detailFetchRef = React.useRef(null)
        const detailFetchSequenceRef = React.useRef(0)
        const detailEmployeeRef = React.useRef(null)
        const detailTitleRef = React.useRef(null)
        const detailReturnFocusRef = React.useRef(null)
        const documentDetailRequestRef = React.useRef(0)
        const employeeDetailButtonRefs = React.useRef({})
        const restoreDetailFocusRef = React.useRef(false)
        const editFocusRef = React.useRef(null)
        const restoreEditFocusRef = React.useRef(false)
        const formFirstInputRef = React.useRef(null)
        const formErrorRef = React.useRef(null)
        const errorRef = React.useRef(null)
        const detailErrorRef = React.useRef(null)
        const focusAfterLoadMoreRef = React.useRef(null)
        const recordsEndRef = React.useRef(null)
        const memoryEndRef = React.useRef(null)
        const tickTitleRef = React.useRef(null)
        const tabRefs = React.useRef({})
        const tabFocusTargetRef = React.useRef(null)
        const topTabRefs = React.useRef({})
        const topTabFocusTargetRef = React.useRef(null)
        const deleteErrorRef = React.useRef(null)
        const deleteButtonRef = React.useRef(null)
        const deleteCancelRef = React.useRef(null)
        const deleteReturnFocusRef = React.useRef(false)
        const adoptButtonRef = React.useRef(null)
        const adoptCancelRef = React.useRef(null)
        const restoreAdoptFocusRef = React.useRef(false)
        const currentSessionRef = React.useRef(sessionId)
        const panelDataRef = React.useRef(null)
        const detailDataRef = React.useRef(null)
        const pendingResetNoticeRef = React.useRef('')
        const dragRef = React.useRef(null)
        const lastInitializedRef = React.useRef(null)
        const taskSearchRef = React.useRef(null)
        const templateLoadRequestRef = React.useRef(0)
        const templatePreviewRequestRef = React.useRef(0)
        currentSessionRef.current = sessionId
        panelDataRef.current = data
        detailDataRef.current = detailData

        function clampDragOffset(x, y) {
          const node = panelRef.current
          if (!node) return { x, y }
          const width = node.offsetWidth
          const height = node.offsetHeight
          const viewportWidth = window.innerWidth
          const viewportHeight = window.innerHeight
          const naturalLeft = (viewportWidth - width) / 2
          const naturalTop = (viewportHeight - height) / 2
          const minVisibleX = 96
          const minTop = 8
          const minVisibleHeader = 56
          const minX = minVisibleX - width - naturalLeft
          const maxX = viewportWidth - minVisibleX - naturalLeft
          const minY = minTop - naturalTop
          const maxY = viewportHeight - minVisibleHeader - naturalTop
          return {
            x: minX > maxX ? 0 : Math.min(Math.max(x, minX), maxX),
            y: minY > maxY ? 0 : Math.min(Math.max(y, minY), maxY),
          }
        }

        function measureBodyContentHeight() {
          const body = bodyRef.current
          const stack = body?.firstElementChild
          if (!body || !stack) return 0
          const style = window.getComputedStyle(body)
          // offsetHeight is layout height (unaffected by the dialog's open animation); the extra pixel avoids a subpixel scrollbar.
          return stack.offsetHeight + 1 + parseFloat(style.paddingTop || '0') + parseFloat(style.paddingBottom || '0')
        }

        function beginDrag(event) {
          if (event.button !== 0 || event.isPrimary === false) return
          if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
          const target = event.target
          if (target && typeof target.closest === 'function'
            && target.closest('.st-header-actions, button, a, input, textarea, select, [role="tab"], [aria-disabled="true"], [data-no-drag]')) return
          dragRef.current = {
            pointerId: event.pointerId,
            clientX: event.clientX,
            clientY: event.clientY,
            offsetX: dragOffset.x,
            offsetY: dragOffset.y,
            currentX: dragOffset.x,
            currentY: dragOffset.y,
          }
          try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* capture is optional */ }
          setDragging(true)
          event.preventDefault()
        }

        function moveDrag(event) {
          const drag = dragRef.current
          if (!drag || drag.pointerId !== event.pointerId) return
          const next = clampDragOffset(
            drag.offsetX + event.clientX - drag.clientX,
            drag.offsetY + event.clientY - drag.clientY,
          )
          drag.currentX = next.x
          drag.currentY = next.y
          if (panelRef.current) panelRef.current.style.transform = `translate(${next.x}px, ${next.y}px)`
        }

        function endDrag(event) {
          const drag = dragRef.current
          if (!drag || drag.pointerId !== event.pointerId) return
          const finalOffset = clampDragOffset(drag.currentX, drag.currentY)
          dragRef.current = null
          setDragging(false)
          setDragOffset(finalOffset)
          try {
            if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
          } catch { /* capture may already be gone */ }
        }

        function loseDragCapture() {
          const drag = dragRef.current
          if (!drag) return
          const finalOffset = clampDragOffset(drag.currentX, drag.currentY)
          dragRef.current = null
          setDragging(false)
          setDragOffset(finalOffset)
        }

        async function loadRoleUsage(requestId, requestedSessionId) {
          const usageRequestId = ++usageRequestRef.current
          setUsageLoading(true)
          try {
            const usage = await call('getEmployeeUsage', { sessionId: requestedSessionId })
            if (requestId !== loadRequestRef.current || usageRequestId !== usageRequestRef.current
              || currentSessionRef.current !== requestedSessionId) return
            setData(current => current ? applyEmployeeUsageToPanel(current, usage) : current)
          } catch {
            if (usageRequestId === usageRequestRef.current) {
              setData(current => current && current.usage_pending ? { ...current, usage_pending: false } : current)
            }
          } finally {
            if (usageRequestId === usageRequestRef.current) setUsageLoading(false)
          }
        }

        const load = React.useCallback(async () => {
          if (!sessionId) {
            setError(t('sessionMissing'))
            return
          }
          const requestId = ++loadRequestRef.current
          const requestedSessionId = sessionId
          setLoading(true)
          setUsageLoading(false)
          usageRequestRef.current += 1
          setError('')
          setRefreshFailed(false)
          try {
            const countsPromise = call('getTabCounts', { sessionId: requestedSessionId }).catch(() => null)
            const result = await call('getPanel', { sessionId: requestedSessionId, include_usage: false })
            const counts = await countsPromise
            if (requestId !== loadRequestRef.current || currentSessionRef.current !== requestedSessionId) return
            setData(result)
            if (counts) setTabCounts(counts)
            const seconds = result.office?.tick?.everySeconds ?? result.tick_live?.every_seconds
            if (seconds) setMinutes(Math.round(seconds / 60))
            else if (!result.office?.tick) setMinutes(60)
            if (result.usage_pending === true) void loadRoleUsage(requestId, requestedSessionId)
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
            if (event.isComposing || event.keyCode === 229) return
            if (event.key === 'Escape') {
              if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
              event.stopPropagation()
              if (event.repeat) return
              dismissOneLevel()
              return
            }
            if (event.key !== 'Tab') return
            const candidates = panelRef.current?.querySelectorAll(
              'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
            ) ?? []
            const focusable = [...candidates].filter((element) => {
              if (element.closest('[aria-hidden="true"]')) return false
              const style = window.getComputedStyle(element)
              return style.visibility !== 'hidden' && style.display !== 'none'
            })
            if (!focusable.length) {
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
        }, [open, busy, editing, adoptConfirm, deleteConfirmRole, roleResetConfirm])

        React.useEffect(() => {
          const resetNotice = pendingResetNoticeRef.current
          pendingResetNoticeRef.current = ''
          loadRequestRef.current += 1
          setData(null)
          setTabCounts(null)
          setError('')
          setLoading(false)
          setRefreshFailed(false)
          setBusy('')
          setNotice(resetNotice)
          setRoleResetConfirm(null)
          setActiveTab('overview')
          setMainPanelHeight(null)
          setDetailPanelHeight(null)
          setTaskQuery('')
          setTaskStatusFilter('all')
          setTaskTypeFilter('all')
          setTaskLabelFilter('all')
          setTaskAssigneeEmployeeFilter('all')
          setTaskReporterEmployeeFilter('all')
          setTaskFieldFilters({})
          setFieldFiltersOpen(false)
          setSelectedSharedViewId(null)
          setTaskLayout('list')
          setSelectedViewId(null)
          setTaskViewName('')
          setTaskViewBusy(false)
          setTicketMove(null)
          setTicketMoveNotice('')
          setTicketMoveError('')
          setTicketMoving(null)
          setDragTicketId(null)
          setTaskViewNotice('')
          setTaskViewError('')
          lastInitializedRef.current = null
          dragRef.current = null
          setDragging(false)
          setDragOffset({ x: 0, y: 0 })
          topTabFocusTargetRef.current = null
          restoreEditFocusRef.current = false
          setEditing(false)
          setEditingEmployeeUid(null)
          setFormError('')
          restoreAdoptFocusRef.current = false
          setAdoptConfirm(false)
          detailRequestRef.current += 1
          detailFetchRef.current = null
          detailEmployeeRef.current = null
          tabFocusTargetRef.current = null
          setDetailEmployeeUid(null)
          setDetailTab('overview')
          setDetailData(null)
          setDetailLoading(false)
          setDetailLoadingMore('')
          setDetailError('')
          setDeleteError('')
          restoreDetailFocusRef.current = false
          deleteReturnFocusRef.current = false
          setDeleteConfirmRole(null)
          setRoleEditing(null)
          setRoleFormError('')
          focusAfterLoadMoreRef.current = null
          setTicketTaskId(null)
          setToolLibrary(null)
          setToolLibraryError('')
          setToolForm(null)
          setToolFormError('')
          setToolNotice('')
          setToolActionError('')
          setToolBusy('')
          setToolConfirm(null)
          documentDetailRequestRef.current += 1
          setDocumentLibrary(null)
          setDocumentLibraryLoading(false)
          setDocumentLibraryError('')
          setDocumentOwnerUid('')
          setDocumentFolderId('')
          setDocumentTreeExpanded({})
          setMailboxView(null)
          setMailboxLoading(false)
          setMailboxError('')
          setMailboxEmployeeUid('')
          setMailboxStatusFilter('all')
          setMailboxExpanded({})
          setDocumentDetail(null)
          setDocumentDetailLoading(false)
          setDocumentDetailError('')
          setDocumentNotice('')
          setDocumentActionError('')
          setDocumentForm(null)
          setDocumentFormError('')
          setDocumentConfirm(null)
          setDocumentBusy('')
        }, [sessionId])

        React.useEffect(() => {
          if (open) void load()
        }, [open, load])

        React.useEffect(() => {
          const pending = pendingPanelOpen
          if (!pending) return
          if (Date.now() - pending.at > 15000) {
            pendingPanelOpen = null
            return
          }
          if (pending.sessionId !== sessionId) return
          pendingPanelOpen = null
          setOpen(true)
        }, [sessionId])

        React.useEffect(() => {
          if (data) lastInitializedRef.current = Boolean(data.initialized)
        }, [data])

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
          if (open && detailEmployeeUid) detailTitleRef.current?.focus()
        }, [open, detailEmployeeUid])

        React.useEffect(() => {
          if (!detailEmployeeUid && !busy && restoreDetailFocusRef.current) {
            restoreDetailFocusRef.current = false
            const roleId = detailReturnFocusRef.current?.roleId
            const trigger = roleId ? employeeDetailButtonRefs.current[roleId] : null
            const focusTarget = trigger?.isConnected ? trigger : panelRef.current
            focusTarget?.focus?.()
          }
        }, [detailEmployeeUid, busy])

        React.useEffect(() => {
          if (editing) formFirstInputRef.current?.focus()
        }, [editing])

        React.useEffect(() => {
          if (!editing && !busy && restoreEditFocusRef.current) {
            restoreEditFocusRef.current = false
            editFocusRef.current?.focus?.()
          }
        }, [editing, busy])

        React.useEffect(() => {
          if (tabFocusTargetRef.current) {
            const target = tabFocusTargetRef.current
            tabFocusTargetRef.current = null
            tabRefs.current[target]?.focus?.()
          }
        }, [detailTab])

        React.useEffect(() => {
          if (topTabFocusTargetRef.current) {
            const target = topTabFocusTargetRef.current
            topTabFocusTargetRef.current = null
            topTabRefs.current[target]?.focus?.()
          }
        }, [activeTab])

        React.useEffect(() => {
          if (!open) return
          if (bodyRef.current) bodyRef.current.scrollTop = 0
        }, [activeTab, detailEmployeeUid, detailTab, open])

        React.useEffect(() => {
          if (error && panelDataRef.current) errorRef.current?.focus?.()
        }, [error])

        React.useEffect(() => {
          if (formError) formErrorRef.current?.focus?.()
        }, [formError])

        React.useEffect(() => {
          if (detailError) detailErrorRef.current?.focus?.()
        }, [detailError])

        React.useEffect(() => {
          if (detailLoadingMore) return
          const target = focusAfterLoadMoreRef.current
          if (!target) return
          focusAfterLoadMoreRef.current = null
          const node = target === 'records' ? recordsEndRef.current : memoryEndRef.current
          node?.focus?.()
        }, [detailLoadingMore])

        React.useEffect(() => {
          if (deleteError) deleteErrorRef.current?.focus?.()
        }, [deleteError])

        React.useEffect(() => {
          if (deleteConfirmRole) deleteCancelRef.current?.focus?.()
          else if (deleteReturnFocusRef.current) {
            deleteReturnFocusRef.current = false
            deleteButtonRef.current?.focus?.()
          }
        }, [deleteConfirmRole])

        React.useEffect(() => {
          if (adoptConfirm) adoptCancelRef.current?.focus?.()
          else if (restoreAdoptFocusRef.current) {
            restoreAdoptFocusRef.current = false
            adoptButtonRef.current?.focus?.()
          }
        }, [adoptConfirm])

        // Measure the tallest tab once when the panel opens, then keep that height.
        React.useLayoutEffect(() => {
          if (!open || detailEmployeeUid || !data?.initialized || mainPanelHeight !== null) return
          const height = measureBodyContentHeight()
          setMainPanelHeight(height > 0 ? height : 0)
        }, [open, detailEmployeeUid, data, mainPanelHeight])

        React.useLayoutEffect(() => {
          if (!open || !detailEmployeeUid || !detailData || detailPanelHeight !== null) return
          const height = measureBodyContentHeight()
          setDetailPanelHeight(height > 0 ? height : 0)
        }, [open, detailEmployeeUid, detailData, detailPanelHeight])

        React.useEffect(() => {
          if (!open) return undefined
          const clamp = () => {
            setDragOffset((previous) => {
              const next = clampDragOffset(previous.x, previous.y)
              return next.x === previous.x && next.y === previous.y ? previous : next
            })
          }
          clamp()
          window.addEventListener('resize', clamp)
          return () => window.removeEventListener('resize', clamp)
        }, [open, mainPanelHeight, detailPanelHeight, detailEmployeeUid, data?.initialized, detailData])

        function openPanel() {
          resetTemplateInteraction()
          setOpen(true)
          setData(null)
          setTabCounts(null)
          setNotice('')
          setError('')
          setRoleResetConfirm(null)
          setMeetingOpen(false)
          setFormError('')
          setRefreshFailed(false)
          setMainPanelHeight(null)
          setDetailPanelHeight(null)
          setTaskQuery('')
          setTaskStatusFilter('all')
          setTaskTypeFilter('all')
          setTaskLabelFilter('all')
          setTaskFieldFilters({})
          setFieldFiltersOpen(false)
          setSelectedSharedViewId(null)
          setTaskLayout('list')
          setSelectedViewId(null)
          setTaskViewName('')
          setTaskViewBusy(false)
          setTicketMove(null)
          setTicketMoveNotice('')
          setTicketMoveError('')
          setTicketMoving(null)
          setDragTicketId(null)
          setTaskViewNotice('')
          setTaskViewError('')
          dragRef.current = null
          setDragging(false)
          setDragOffset({ x: 0, y: 0 })
          documentDetailRequestRef.current += 1
          setDocumentLibrary(null)
          setDocumentLibraryLoading(false)
          setDocumentLibraryError('')
          setDocumentOwnerUid('')
          setDocumentFolderId('')
          setDocumentTreeExpanded({})
          setMailboxView(null)
          setMailboxLoading(false)
          setMailboxError('')
          setMailboxEmployeeUid('')
          setMailboxStatusFilter('all')
          setMailboxExpanded({})
          setDocumentDetail(null)
          setDocumentDetailLoading(false)
          setDocumentDetailError('')
          setDocumentNotice('')
          setDocumentActionError('')
          setDocumentForm(null)
          setDocumentFormError('')
          setDocumentConfirm(null)
          setDocumentBusy('')
        }

        // The header Close button and the backdrop dismiss the whole panel.
        function closePanel(force = false) {
          if (busy && !force) return
          resetTemplateInteraction()
          setRoleChatGate(null)
          setMeetingOpen(false)
          usageRequestRef.current += 1
          setUsageLoading(false)
          setRoleResetConfirm(null)
          detailRequestRef.current += 1
          detailFetchRef.current = null
          detailEmployeeRef.current = null
          tabFocusTargetRef.current = null
          topTabFocusTargetRef.current = null
          setOpen(false)
          setDetailEmployeeUid(null)
          setDetailTab('overview')
          setDetailData(null)
          setDetailLoading(false)
          setDetailLoadingMore('')
          setDetailError('')
          setDeleteError('')
          restoreDetailFocusRef.current = false
          deleteReturnFocusRef.current = false
          setDeleteConfirmRole(null)
          setRoleEditing(null)
          setRoleFormError('')
          restoreEditFocusRef.current = false
          setEditing(false)
          setEditingEmployeeUid(null)
          setFormError('')
          restoreAdoptFocusRef.current = false
          setAdoptConfirm(false)
          setNotice('')
          setError('')
          setRefreshFailed(false)
          focusAfterLoadMoreRef.current = null
          setMainPanelHeight(null)
          setDetailPanelHeight(null)
          setTaskQuery('')
          setTaskStatusFilter('all')
          setTaskTypeFilter('all')
          setTaskLabelFilter('all')
          setTaskFieldFilters({})
          setFieldFiltersOpen(false)
          setSelectedSharedViewId(null)
          setTaskLayout('list')
          setSelectedViewId(null)
          setTaskViewName('')
          setTaskViewBusy(false)
          setTicketMove(null)
          setTicketMoveNotice('')
          setTicketMoveError('')
          setTicketMoving(null)
          setDragTicketId(null)
          setTaskViewNotice('')
          setTaskViewError('')
          dragRef.current = null
          setDragging(false)
          setDragOffset({ x: 0, y: 0 })
        }

        // Escape unwinds one layer at a time: confirmation, detail, edit, adoption, then panel.
        function dismissOneLevel() {
          if (busy) return
          if (ticketTaskId) return
          if (ticketMove) return
          if (roleResetConfirm) {
            setRoleResetConfirm(null)
            return
          }
          if (toolConfirm) {
            setToolConfirm(null)
            return
          }
          if (toolForm) {
            setToolForm(null)
            setToolFormError('')
            return
          }
          if (documentConfirm) {
            setDocumentConfirm(null)
            return
          }
          if (documentForm) {
            setDocumentForm(null)
            setDocumentFormError('')
            return
          }
          if (deleteConfirmRole) {
            setDeleteConfirmRole(null)
            setDeleteError('')
            return
          }
          if (roleEditing) {
            setRoleEditing(null)
            setRoleFormError('')
            return
          }
          if (detailEmployeeRef.current?.roleId) {
            closeRoleDetail()
            return
          }
          if (editing) {
            cancelEditing()
            return
          }
          if (adoptConfirm) {
            restoreAdoptFocusRef.current = true
            setAdoptConfirm(false)
            return
          }
          if (templateDeleteConfirmId) {
            setTemplateDeleteConfirmId(null)
            return
          }
          if (templateRoleForm) {
            cancelTemplateRoleForm()
            return
          }
          if (templateDraft) {
            cancelTemplateDraft()
            return
          }
          if (templatePreview) {
            clearTemplatePreview()
            return
          }
          if (showTemplateBeforeInit) {
            setShowTemplateBeforeInit(false)
            setActiveTab('overview')
            return
          }
          closePanel()
        }

        function openRoleDetail(employee) {
          if (!employee?.uid) return
          const roleId = employee.uid
          detailReturnFocusRef.current = { roleId, node: employeeDetailButtonRefs.current[roleId] ?? document.activeElement }
          detailFetchRef.current = null
          detailEmployeeRef.current = { roleId, requestId: ++detailRequestRef.current }
          setDetailEmployeeUid(roleId)
          setDetailTab('overview')
          setDetailData(null)
          setDetailPanelHeight(null)
          setDetailError('')
          setDeleteError('')
          deleteReturnFocusRef.current = false
          setDeleteConfirmRole(null)
          focusAfterLoadMoreRef.current = null
          void loadRoleDetail(roleId, { requestId: detailEmployeeRef.current.requestId })
        }

        function closeRoleDetail() {
          detailRequestRef.current += 1
          detailFetchRef.current = null
          detailEmployeeRef.current = null
          tabFocusTargetRef.current = null
          restoreDetailFocusRef.current = true
          setDetailEmployeeUid(null)
          setDetailTab('overview')
          setDetailData(null)
          setDetailPanelHeight(null)
          setDetailError('')
          setDetailLoading(false)
          setDetailLoadingMore('')
          setDeleteError('')
          deleteReturnFocusRef.current = false
          setDeleteConfirmRole(null)
          focusAfterLoadMoreRef.current = null
        }

        function detailRequestIsCurrent(roleId, requestId) {
          return requestId === detailRequestRef.current
            && currentSessionRef.current === sessionId
            && detailEmployeeRef.current?.roleId === roleId
            && detailEmployeeRef.current?.requestId === requestId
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
          const requestId = options.requestId ?? detailEmployeeRef.current?.requestId ?? ++detailRequestRef.current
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
            const result = await call('getEmployeeDetail', {
              sessionId,
              employee_uid: roleId,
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
            if (detailRequestIsCurrent(roleId, requestId)) {
              focusAfterLoadMoreRef.current = null
              setDetailError(err instanceof Error ? err.message : String(err))
            }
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
            if (editingEmployeeUid === roleId) {
              restoreEditFocusRef.current = false
              setEditing(false)
              setEditingEmployeeUid(null)
              setFormError('')
            }
            closeRoleDetail()
            setActiveTab('team')
            setDeleteConfirmRole(null)
            setDeleteError('')
            setNotice(t('roleDeleted'))
          } catch (err) {
            if (currentSessionRef.current === sessionId) setDeleteError(err instanceof Error ? err.message : String(err))
          } finally {
            if (currentSessionRef.current === sessionId) setBusy('')
          }
        }

        function beginNewRole() {
          if (busy || editing || roleEditing || deleteConfirmRole) return
          setRoleEditing({ originalId: null, role: '', name: '', assignable: true })
          setRoleFormError('')
          setDeleteError('')
        }

        function beginEditRole(role) {
          if (busy || editing || roleEditing || deleteConfirmRole) return
          setRoleEditing({
            originalId: role.role,
            role: role.role,
            name: role.name ?? role.role,
            assignable: Boolean(role.assignable),
          })
          setRoleFormError('')
          setDeleteError('')
        }

        function updateRoleDraft(field, value) {
          setRoleEditing(previous => previous ? { ...previous, [field]: value } : previous)
          setRoleFormError('')
        }

        async function saveRoleDraft() {
          if (!sessionId || !roleEditing || busy) return
          const roleId = roleEditing.originalId ?? roleEditing.role.trim()
          const name = roleEditing.name.trim()
          if (!roleEditing.originalId && roleId === 'pm') {
            setRoleFormError(t('rolePmExists'))
            return
          }
          if (!/^[a-z][a-z0-9_-]{0,31}$/.test(roleId)) {
            setRoleFormError(t('invalidRoleId'))
            return
          }
          if (!name) {
            setRoleFormError(t('requiredRoleName'))
            return
          }
          setBusy('saveRole')
          setRoleFormError('')
          setError('')
          setNotice('')
          try {
            const result = await call('saveRole', {
              sessionId,
              role: roleId,
              name,
              assignable: roleId === 'pm' ? false : Boolean(roleEditing.assignable),
            })
            if (currentSessionRef.current !== sessionId) return
            setData(result.panel)
            setRoleEditing(null)
            setActiveTab('team')
            setNotice(t('roleSaved'))
          } catch (err) {
            if (currentSessionRef.current === sessionId) setRoleFormError(err instanceof Error ? err.message : String(err))
          } finally {
            if (currentSessionRef.current === sessionId) setBusy('')
          }
        }

        function renderRoleManageForm() {
          const editingRole = roleEditing.originalId !== null
          const isPmRole = (roleEditing.originalId ?? roleEditing.role) === 'pm'
          return h('div', { key: 'role-manage-form', className: 'st-form-card', 'aria-label': editingRole ? t('editRoleTitle') : t('newRoleTitle') },
            h('div', { className: 'st-form-head' },
              h('h3', { className: 'st-form-title' }, editingRole ? t('editRoleTitle') : t('newRoleTitle'))),
            h('div', { className: 'st-form-grid' },
              h('label', { className: 'st-field' },
                h('span', { className: 'st-label' }, t('roleId')),
                h('input', {
                  type: 'text',
                  className: 'st-input',
                  value: roleEditing.role,
                  readOnly: editingRole,
                  disabled: editingRole,
                  maxLength: 32,
                  onChange: (event) => updateRoleDraft('role', event.target.value),
                }),
                editingRole ? h('span', { className: 'st-help' }, t('roleIdLocked')) : null),
              h('label', { className: 'st-field' },
                h('span', { className: 'st-label' }, t('name')),
                h('input', {
                  type: 'text',
                  className: 'st-input',
                  value: roleEditing.name,
                  maxLength: 100,
                  onChange: (event) => updateRoleDraft('name', event.target.value),
                })),
              h('label', { className: 'st-field st-field--inline' },
                h('span', { className: 'st-label' }, t('assignableShort')),
                h('div', { className: 'st-check-row' },
                  h('label', { className: `st-check${isPmRole ? ' st-check--disabled' : ''}` },
                    h('input', {
                      type: 'checkbox',
                      checked: isPmRole ? false : Boolean(roleEditing.assignable),
                      disabled: isPmRole,
                      onChange: (event) => updateRoleDraft('assignable', event.target.checked),
                    }),
                    h('span', {}, t('assignableShort')))))),
            roleFormError ? h('div', { className: 'st-alert', role: 'alert' }, h(Icon, { name: 'alert', size: 16 }), h('span', {}, roleFormError)) : null,
            h('div', { className: 'st-form-actions' },
              h('button', { type: 'button', className: 'st-btn st-btn--primary', onClick: () => { void saveRoleDraft() }, disabled: Boolean(busy) }, busy === 'saveRole' ? t('saving') : t('save')),
              h('button', { type: 'button', className: 'st-btn st-btn--secondary', onClick: () => { setRoleEditing(null); setRoleFormError('') }, disabled: Boolean(busy) }, t('cancel'))))
        }

        function renderRoleDeleteConfirm() {
          const role = (data?.roles ?? []).find(candidate => candidate.role === deleteConfirmRole)
          return h('div', { key: 'role-delete-confirm', className: 'st-form-card', role: 'alertdialog', 'aria-label': t('deleteRoleConfirm') },
            h('div', { className: 'st-form-head' },
              h('h3', { className: 'st-form-title' }, `${t('deleteRoleConfirm')} · ${role?.name ?? deleteConfirmRole}`)),
            h('p', { className: 'st-muted' }, t('deleteRoleWarning')),
            deleteError ? h('div', { className: 'st-alert', role: 'alert' }, h(Icon, { name: 'alert', size: 16 }), h('span', {}, deleteError)) : null,
            h('div', { className: 'st-form-actions' },
              h('button', { type: 'button', className: 'st-btn st-btn--danger', onClick: () => { void deleteRole(deleteConfirmRole) }, disabled: Boolean(busy) }, busy === 'deleteRole' ? t('deleting') : t('deleteRoleConfirmButton')),
              h('button', { ref: deleteCancelRef, type: 'button', className: 'st-btn st-btn--secondary', onClick: () => { setDeleteConfirmRole(null); setDeleteError('') }, disabled: Boolean(busy) }, t('deleteRoleCancel'))))
        }

        function changeField(key, value) {
          setForm((previous) => ({ ...previous, [key]: value }))
          setFormError('')
        }

        function beginEdit(employee) {
          editFocusRef.current = document.activeElement
          restoreEditFocusRef.current = false
          setEditing(true)
          setEditingEmployeeUid(employee.uid)
          setError('')
          setNotice('')
          setFormError('')
          setAdoptConfirm(false)
          setForm({
            name: employee.name,
            roles: [...(employee.roles ?? [])],
            charter: employee.charter ?? '',
            inherit: !employee.model,
            provider: employee.model?.provider ?? '',
            modelId: employee.model?.model ?? '',
            effort: employee.model?.reasoning_effort ?? '',
            wakeEnabled: Boolean(employee.wake?.enabled),
            wakeMinutes: employee.wake?.every_minutes ?? 30,
            dispatchViaChat: employee.dispatch_via_chat === true,
            enabled: employee.enabled !== false,
          })
        }

        function beginNew() {
          editFocusRef.current = document.activeElement
          restoreEditFocusRef.current = false
          setEditing(true)
          setEditingEmployeeUid(null)
          setError('')
          setNotice('')
          setFormError('')
          setAdoptConfirm(false)
          setForm({ name: '', roles: [], charter: '', inherit: true, provider: '', modelId: '', effort: '', wakeEnabled: false, wakeMinutes: 30, dispatchViaChat: false, enabled: true })
        }

        function cancelEditing() {
          restoreEditFocusRef.current = true
          setEditing(false)
          setFormError('')
        }

        async function saveEmployee() {
          if (!sessionId) { setFormError(t('sessionMissing')); return }
          if (!form.name.trim() || !form.charter.trim()) { setFormError(t('requiredRole')); return }
          if (!Array.isArray(form.roles) || form.roles.length === 0) { setFormError(t('employeeRolesRequired')); return }
          const hasPmRole = form.roles.includes('pm')
          if (!hasPmRole && form.wakeEnabled) {
            const minutes = Number(form.wakeMinutes)
            if (!Number.isInteger(minutes) || minutes < 5 || minutes > 1440) {
              setFormError(t('roleWakeEveryInvalid'))
              return
            }
          }
          const payload = {
            sessionId,
            name: form.name.trim(),
            roles: [...form.roles],
            charter: form.charter.trim(),
            enabled: Boolean(form.enabled),
            wake_enabled: hasPmRole ? false : Boolean(form.wakeEnabled),
            wake_every_minutes: Number(form.wakeMinutes),
            dispatch_via_chat: hasPmRole ? false : Boolean(form.dispatchViaChat),
          }
          if (editingEmployeeUid) payload.employee_uid = editingEmployeeUid
          if (form.inherit) {
            payload.clear_model = true
          } else {
            const provider = form.provider.trim()
            const modelId = form.modelId.trim()
            if (!provider || !modelId) { setFormError(t('requiredModel')); return }
            payload.model = {
              provider,
              model: modelId,
              ...(form.effort.trim() ? { reasoning_effort: form.effort.trim() } : {}),
            }
            payload.clear_model = false
          }
          setBusy('saveEmployee')
          setFormError('')
          setNotice('')
          try {
            const result = await call('saveEmployee', payload)
            if (currentSessionRef.current !== sessionId) return
            setData(result.panel)
            restoreEditFocusRef.current = true
            setEditing(false)
            setFormError('')
            if (result.title && result.title.applied === false) setNotice(t('titleNotApplied'))
          } catch (err) {
            if (currentSessionRef.current === sessionId) {
              if (err?.code === 'superteam/employee-chat-required') setFormError(t('roleWakeNeedsChat'))
              else if (err?.code === 'superteam/employee-name-in-use') setFormError(t('employeeNameInUse'))
              else setFormError(err instanceof Error ? err.message : String(err))
            }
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
            if (result.title && result.title.applied === false) setNotice(t('titleNotApplied'))
            mainTitleRef.current?.focus?.()
          } catch (err) {
            if (currentSessionRef.current === sessionId) setError(err instanceof Error ? err.message : String(err))
          } finally {
            if (currentSessionRef.current === sessionId) setBusy('')
          }
        }

        async function quickCreateTeam() {
          if (!sessionId) { setError(t('sessionMissing')); return }
          setBusy('createTeam')
          setError('')
          setNotice('')
          let result
          try {
            result = await call('createTeam', { sessionId })
          } catch (err) {
            setBusy('')
            if (currentSessionRef.current === sessionId) {
              setError(`${t('createTeamFailed')}${err instanceof Error ? err.message : String(err)}`)
            }
            return
          }
          try {
            if (result?.session_id) {
              const sessionsUi = ctx.get('sessions')
              if (sessionsUi && typeof sessionsUi.refresh === 'function') {
                try { await sessionsUi.refresh() } catch { /* openSession below reports its own failure */ }
              }
              const workspaceUi = ctx.get('uiWorkspace')
              if (!workspaceUi || typeof workspaceUi.openSession !== 'function') {
                throw new Error(t('roleChatUiUnavailable'))
              }
              workspaceUi.openSession(result.session_id)
              setBusy('')
              setNotice('')
              setError('')
              closePanel(true)
            }
          } catch (err) {
            setBusy('')
            if (currentSessionRef.current === sessionId) {
              setError(`${t('createTeamFailed')}${err instanceof Error ? err.message : String(err)}`)
            }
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
            restoreAdoptFocusRef.current = false
            setAdoptConfirm(false)
            if (result.title && result.title.applied === false) setNotice(t('titleNotApplied'))
            mainTitleRef.current?.focus?.()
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
          setBusy(action === 'ensure' ? 'tick:ensure' : action === 'pause' ? 'tick:pause' : 'tick:disable')
          setError('')
          setNotice('')
          try {
            const result = await call('setTick', payload)
            if (currentSessionRef.current !== sessionId) return
            setData(result.panel)
            tickTitleRef.current?.focus?.()
          } catch (err) {
            if (currentSessionRef.current === sessionId) setError(err instanceof Error ? err.message : String(err))
          } finally {
            if (currentSessionRef.current === sessionId) setBusy('')
          }
        }

        async function iterationAction(action) {
          if (!sessionId) { setError(t('sessionMissing')); return }
          setBusy(`iteration:${action}`)
          setError('')
          setNotice('')
          try {
            const result = await call('iterationAction', { sessionId, action })
            if (currentSessionRef.current !== sessionId) return
            setData(result.panel)
            if (activeTab === 'versions') await loadVersions(true)
          } catch (err) {
            if (currentSessionRef.current === sessionId) setError(err instanceof Error ? err.message : String(err))
          } finally {
            if (currentSessionRef.current === sessionId) setBusy('')
          }
        }

        function versionDefaultSteps() {
          const allowed = new Set((data?.roles ?? []).filter(role => role.assignable !== false && role.role !== 'pm').map(role => role.role))
          const defaults = Array.isArray(data?.default_steps) ? data.default_steps.filter(roleId => allowed.has(roleId)) : []
          if (defaults.length > 0) return defaults
          return [...allowed]
        }

        function versionRoleName(roleId) {
          const role = (data?.roles ?? []).find(item => item.role === roleId)
          return role?.name ?? role?.role ?? roleId
        }

        function versionDateInput(value) {
          if (!value) return ''
          const date = new Date(value)
          if (!Number.isFinite(date.getTime())) return ''
          const pad = number => String(number).padStart(2, '0')
          return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
        }

        function openVersionCreate() {
          setVersionPlanForm({
            label: '',
            title: '',
            objective: '',
            release_criteria: '',
            target_at: '',
          })
          setVersionPlanCreating(true)
          setVersionPlanEditingId(null)
          setVersionConfirm(null)
          setVersionTicketPickerOpen(false)
          setVersionTicketPickerIds([])
          setVersionsError('')
          setVersionsNotice('')
        }

        function openVersionPlanEdit(version) {
          if (!version) return
          setVersionPlanEditForm({
            label: version.label ?? '',
            title: version.title ?? '',
            objective: version.objective ?? '',
            release_criteria: version.release_criteria ?? '',
            target_at: versionDateInput(version.target_at),
          })
          setVersionPlanEditingId(version.id)
          setVersionPlanCreating(false)
          setVersionConfirm(null)
          setVersionTicketPickerOpen(false)
          setVersionTicketPickerIds([])
          setVersionsError('')
          setVersionsNotice('')
        }

        async function versionActionRequest(action, payload, busyKey, noticeKey, onSuccess) {
          if (!sessionId || versionsBusy) return
          const requestSession = sessionId
          setVersionsBusy(busyKey)
          setVersionsError('')
          setVersionsNotice('')
          try {
            const result = await call('versionAction', { sessionId, action, ...payload })
            if (currentSessionRef.current !== requestSession) return
            if (result?.panel) setData(result.panel)
            if (noticeKey) {
              setVersionsNotice(t(
                action === 'update_plan' && result?.version_result?.retired_gate_task_id
                  ? 'versionPlanGateResetNotice'
                  : noticeKey,
              ))
            }
            if (typeof onSuccess === 'function') onSuccess(result)
            await loadVersions(true)
          } catch (err) {
            if (currentSessionRef.current === requestSession) {
              setVersionsError(`${t('versionsActionFailed')}${friendlyHostError(err instanceof Error ? err.message : String(err), t)}`)
            }
          } finally {
            if (currentSessionRef.current === requestSession) setVersionsBusy('')
          }
        }

        async function createVersionPlan() {
          const form = versionPlanForm
          const title = form.title.trim()
          const objective = form.objective.trim()
          const criteria = form.release_criteria.trim()
          if (!title || !objective || !criteria) {
            setVersionsError(t('versionPlanRequired'))
            return
          }
          await versionActionRequest('create', {
            label: form.label.trim() || null,
            title,
            objective,
            release_criteria: criteria,
            target_at: form.target_at || null,
            ticket_ids: [],
          }, 'create', 'versionPlanCreatedNotice', result => {
            const createdId = result?.version_result?.version_id
            if (createdId) {
              setSelectedVersionId(createdId)
              setVersionExpanded(true)
            }
            setVersionPlanCreating(false)
            setVersionPlanForm({
              label: '',
              title: '',
              objective: '',
              release_criteria: '',
              target_at: '',
            })
          })
        }

        async function saveVersionPlanEdit(version) {
          if (!version) return
          const form = versionPlanEditForm
          const title = form.title.trim()
          const objective = form.objective.trim()
          const criteria = form.release_criteria.trim()
          if (!title || !objective || !criteria) {
            setVersionsError(t('versionPlanRequired'))
            return
          }
          await versionActionRequest('update_plan', {
            version_id: version.id,
            expected_revision: version.revision,
            label: form.label.trim() || null,
            title,
            objective,
            release_criteria: criteria,
            target_at: form.target_at || null,
          }, `plan:${version.id}`, 'versionPlanSavedNotice', () => setVersionPlanEditingId(null))
        }

        function openVersionTicketPicker() {
          setVersionTicketPickerOpen(true)
          setVersionTicketPickerQuery('')
          setVersionTicketPickerIds([])
          setVersionConfirm(null)
          setVersionsError('')
          setVersionsNotice('')
        }

        async function addVersionTickets(version) {
          if (!version) return
          const ids = Array.isArray(version.ticket_ids) ? version.ticket_ids : []
          const nextIds = [...ids]
          for (const ticketId of versionTicketPickerIds) {
            if (!nextIds.includes(ticketId)) nextIds.push(ticketId)
          }
          if (nextIds.length === ids.length) return
          await versionActionRequest('update_plan', {
            version_id: version.id,
            expected_revision: version.revision,
            ticket_ids: nextIds,
          }, `tickets:${version.id}`, 'versionTicketAddedNotice', () => {
            setVersionTicketPickerOpen(false)
            setVersionTicketPickerIds([])
            setVersionTicketPickerQuery('')
          })
        }

        async function removeVersionTicket(version, ticketId) {
          if (!version || !ticketId) return
          const nextIds = (Array.isArray(version.ticket_ids) ? version.ticket_ids : []).filter(id => id !== ticketId)
          await versionActionRequest('update_plan', {
            version_id: version.id,
            expected_revision: version.revision,
            ticket_ids: nextIds,
          }, `remove:${version.id}:${ticketId}`, 'versionTicketRemovedNotice', () => setVersionConfirm(null))
        }

        async function activateVersionPlan(version) {
          if (!version) return
          await versionActionRequest('activate', {
            version_id: version.id,
            expected_revision: version.revision,
          }, `activate:${version.id}`, 'versionActivateNotice', () => setVersionConfirm(null))
        }

        async function cancelVersionPlan(version) {
          if (!version) return
          await versionActionRequest('cancel', {
            version_id: version.id,
            expected_revision: version.revision,
            reason: t('versionCancelPlanReason'),
          }, `cancel:${version.id}`, 'versionCancelPlanNotice', () => {
            setVersionConfirm(null)
            setVersionPlanEditingId(null)
          })
        }

        async function cleanupVersion(version) {
          if (!version) return
          await versionActionRequest('cleanup', {
            version_id: version.id,
            expected_revision: version.revision,
            confirm: true,
            reason: t('versionCleanupReason'),
          }, `cleanup:${version.id}`, 'versionCleanupNotice', () => {
            setVersionConfirm(null)
            setVersionPlanEditingId(null)
            setVersionTicketPickerOpen(false)
            setVersionTicketPickerIds([])
            setVersionTicketPickerQuery('')
            if (selectedVersionId === version.id) setSelectedVersionId(null)
          })
        }

        async function loadVersions(force = false) {
          if (!sessionId || (versionsLoading && !force)) return
          const requestSession = sessionId
          setVersionsLoading(true)
          setVersionsError('')
          try {
            const result = await call('getVersions', { sessionId })
            if (currentSessionRef.current !== requestSession) return
            setVersionsData(result)
          } catch (err) {
            if (currentSessionRef.current === requestSession) {
              setVersionsError(`${t('versionsActionFailed')}${friendlyHostError(err instanceof Error ? err.message : String(err), t)}`)
            }
          } finally {
            if (currentSessionRef.current === requestSession) setVersionsLoading(false)
          }
        }

        async function approveVersion(version) {
          if (!version || versionsBusy) return
          const requestSession = sessionId
          setVersionsBusy(`approve:${version.id}`)
          setVersionsError('')
          setVersionsNotice('')
          try {
            const result = await call('approveVersionRelease', {
              sessionId,
              version_id: version.id,
              expected_revision: version.revision,
            })
            if (currentSessionRef.current !== requestSession) return
            if (result?.panel) setData(result.panel)
            setVersionsNotice(t('versionApprovedNotice'))
            await loadVersions(true)
          } catch (err) {
            if (currentSessionRef.current === requestSession) {
              setVersionsError(`${t('versionsActionFailed')}${friendlyHostError(err instanceof Error ? err.message : String(err), t)}`)
            }
          } finally {
            if (currentSessionRef.current === requestSession) setVersionsBusy('')
          }
        }

        function toggleTaskExpanded(taskId, task) {
          const opening = !expandedTaskIds.includes(taskId)
          setExpandedTaskIds(previous => opening ? [...previous, taskId] : previous.filter(id => id !== taskId))
          if (!opening) return
          const cached = taskDetailCache[taskId]
          if (cached?.ticket?.revision === task?.revision) return
          void ensureTaskDetail(task)
        }

        function toggleVersionTicketExpanded(versionId, ticket) {
          if (!versionId || !ticket?.ticket_id) return
          const key = `${versionId}:${ticket.ticket_id}`
          const opening = !expandedVersionTicketIds.includes(key)
          setExpandedVersionTicketIds(previous => opening ? [...previous, key] : previous.filter(id => id !== key))
          if (!opening) return
          void ensureTaskDetail({ id: ticket.ticket_id, revision: ticket.revision })
        }

        async function ensureTaskDetail(task) {
          if (!sessionId || !task?.id) return
          const requestSession = sessionId
          setTaskDetailLoadingIds(previous => previous.includes(task.id) ? previous : [...previous, task.id])
          setTaskDetailErrors(previous => {
            if (!previous[task.id]) return previous
            const next = { ...previous }
            delete next[task.id]
            return next
          })
          try {
            const result = await call('getTicketDetail', { sessionId, task_id: task.id })
            if (currentSessionRef.current !== requestSession) return
            setTaskDetailCache(previous => ({ ...previous, [task.id]: result }))
          } catch (err) {
            if (currentSessionRef.current === requestSession) {
              setTaskDetailErrors(previous => ({
                ...previous,
                [task.id]: friendlyHostError(err instanceof Error ? err.message : String(err), t),
              }))
            }
          } finally {
            if (currentSessionRef.current === requestSession) {
              setTaskDetailLoadingIds(previous => previous.filter(id => id !== task.id))
            }
          }
        }

        function ticketTypeDefinitionByKey(key) {
          return ticketTypeDefinitions.find(item => item.key === key) ?? null
        }

        function ticketWorkflowForType(key) {
          const definition = ticketTypeDefinitionByKey(key)
          const steps = Array.isArray(definition?.steps) && definition.steps.length > 0
            ? definition.steps
            : (Array.isArray(data?.default_steps) ? data.default_steps : [])
          return [...steps]
        }

        function openTicketCreateForm() {
          const preferred = ticketTypeDefinitions.some(type => type.key === 'task')
            ? 'task'
            : (ticketTypeDefinitions[0]?.key ?? 'task')
          setTicketCreateForm({
            type: preferred,
            repo_id: (data?.repos ?? []).find(repo => repo.enabled !== false && repo.id === (data?.default_repo_id ?? 'main'))?.id
              ?? (data?.repos ?? []).find(repo => repo.enabled !== false)?.id
              ?? 'main',
            repo_ids: [],
            title: '',
            objective: '',
            acceptance: '',
            priority: 'normal',
            reporter_role: 'pm',
            steps: ticketWorkflowForType(preferred),
            step_assignees: [],
            assignee_roles: [],
          })
          setTicketCreateForm((previous) => ({ ...previous, step_assignees: previous.steps.map(() => null) }))
          setTicketCreating(true)
          setTicketCreateError('')
          setTicketCreateNotice('')
        }

        function toggleTicketCreateStep(roleId) {
          setTicketCreateForm(previous => {
            const steps = previous.steps.includes(roleId)
              ? previous.steps.filter(id => id !== roleId)
              : [...previous.steps, roleId]
            return { ...previous, steps, step_assignees: steps.map(() => null) }
          })
        }

        function setTicketCreateStepAssignee(index, uid) {
          setTicketCreateForm(previous => ({
            ...previous,
            step_assignees: previous.steps.map((_, stepIndex) => stepIndex === index ? (uid || null) : (previous.step_assignees?.[stepIndex] ?? null)),
          }))
        }

        function toggleTicketCreateAssignee(roleId) {
          setTicketCreateForm(previous => ({
            ...previous,
            assignee_roles: previous.assignee_roles.includes(roleId)
              ? previous.assignee_roles.filter(id => id !== roleId)
              : [...previous.assignee_roles, roleId],
          }))
        }

        async function createTicketFromForm() {
          if (!sessionId || ticketCreateBusy) return
          const form = ticketCreateForm
          const title = form.title.trim()
          const objective = form.objective.trim()
          const acceptance = form.acceptance.trim()
          if (!title || !objective || !acceptance) {
            setTicketCreateError(t('ticketCreateRequired'))
            return
          }
          setTicketCreateBusy(true)
          setTicketCreateError('')
          setTicketCreateNotice('')
          const requestSession = sessionId
          try {
            const payload = {
              sessionId,
              type: form.type,
              title,
              objective,
              acceptance,
              priority: form.priority || 'normal',
              reporter_role: form.reporter_role || 'pm',
            }
            if (form.repo_id) payload.repo_id = form.repo_id
            const extraRepos = (form.repo_ids ?? []).filter(id => id !== form.repo_id)
            if (form.repo_id && extraRepos.length > 0) payload.repo_ids = [form.repo_id, ...extraRepos]
            if (form.steps.length > 0) payload.steps = form.steps
            if (Array.isArray(form.step_assignees) && form.step_assignees.some(Boolean)) {
              payload.step_assignees = form.steps.map((_, index) => form.step_assignees[index] ?? null)
            }
            if (form.assignee_roles.length > 0) payload.assignee_roles = form.assignee_roles
            const result = await call('createTicket', payload)
            if (currentSessionRef.current !== requestSession) return
            if (result?.panel) setData(result.panel)
            setTicketCreating(false)
            setTicketCreateNotice(t('ticketCreatedNotice'))
          } catch (err) {
            if (currentSessionRef.current === requestSession) {
              setTicketCreateError(friendlyHostError(err instanceof Error ? err.message : String(err), t))
            }
          } finally {
            if (currentSessionRef.current === requestSession) setTicketCreateBusy(false)
          }
        }

        function openTicketTypeEditor(type = null) {
          setTicketTypeEditingKey(type?.key ?? '')
          setTicketTypeForm({
            key: type?.key ?? '',
            label: type?.label ?? '',
            description: type?.description ?? '',
            color: type ? ticketTypeTone(type.key, ticketTypeDefinitions) : 'teal',
            steps: Array.isArray(type?.steps) ? [...type.steps] : [],
          })
          setTicketTypeError('')
          setTicketTypeNotice('')
        }

        function toggleTicketTypeStep(roleId) {
          setTicketTypeForm(previous => ({
            ...previous,
            steps: previous.steps.includes(roleId)
              ? previous.steps.filter(id => id !== roleId)
              : [...previous.steps, roleId],
          }))
        }

        async function saveTicketTypeDef() {
          if (!sessionId || ticketTypeBusy) return
          const form = ticketTypeForm
          const key = form.key.trim()
          const label = form.label.trim()
          if (!key || !label || form.steps.length === 0) {
            setTicketTypeError(t('ticketTypesRequired'))
            return
          }
          setTicketTypeBusy('save')
          setTicketTypeError('')
          setTicketTypeNotice('')
          const requestSession = sessionId
          try {
            const result = await call('saveTicketType', {
              sessionId,
              key,
              label,
              description: form.description.trim(),
              color: form.color || 'teal',
              steps: form.steps,
            })
            if (currentSessionRef.current !== requestSession) return
            if (result?.panel) setData(result.panel)
            setTicketTypeNotice(t('ticketTypeSavedNotice'))
            setTicketTypeEditingKey('')
            setTicketTypeForm({ key: '', label: '', description: '', color: 'teal', steps: [] })
          } catch (err) {
            if (currentSessionRef.current === requestSession) {
              setTicketTypeError(friendlyHostError(err instanceof Error ? err.message : String(err), t))
            }
          } finally {
            if (currentSessionRef.current === requestSession) setTicketTypeBusy(false)
          }
        }

        async function deleteTicketTypeDef(key) {
          if (!sessionId || ticketTypeBusy) return
          setTicketTypeBusy('delete')
          setTicketTypeError('')
          setTicketTypeNotice('')
          const requestSession = sessionId
          try {
            const result = await call('deleteTicketType', { sessionId, key })
            if (currentSessionRef.current !== requestSession) return
            if (result?.panel) setData(result.panel)
            setTicketTypeNotice(t('ticketTypeDeletedNotice'))
            if (ticketTypeEditingKey === key) {
              setTicketTypeEditingKey('')
              setTicketTypeForm({ key: '', label: '', description: '', color: 'teal', steps: [] })
            }
          } catch (err) {
            if (currentSessionRef.current === requestSession) {
              setTicketTypeError(friendlyHostError(err instanceof Error ? err.message : String(err), t))
            }
          } finally {
            if (currentSessionRef.current === requestSession) setTicketTypeBusy(false)
          }
        }

        function switchTab(tabId) {
          if (busy || editing || adoptConfirm) return
          setError('')
          if (tabId === activeTab) return
          topTabFocusTargetRef.current = tabId
          setActiveTab(tabId)
        }

        function moveTopTab(event, tabId) {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
          event.preventDefault()
          const currentIndex = TOP_TAB_IDS.indexOf(tabId)
          const nextIndex = event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? TOP_TAB_IDS.length - 1
              : (currentIndex + (event.key === 'ArrowRight' ? 1 : -1) + TOP_TAB_IDS.length) % TOP_TAB_IDS.length
          switchTab(TOP_TAB_IDS[nextIndex])
        }

        function moveDetailTab(event, tabId) {
          if (busy || deleteConfirmRole) return
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
          event.preventDefault()
          const currentIndex = DETAIL_TAB_IDS.indexOf(tabId)
          const nextIndex = event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? DETAIL_TAB_IDS.length - 1
              : (currentIndex + (event.key === 'ArrowRight' ? 1 : -1) + DETAIL_TAB_IDS.length) % DETAIL_TAB_IDS.length
          const nextTab = DETAIL_TAB_IDS[nextIndex]
          tabFocusTargetRef.current = nextTab
          focusAfterLoadMoreRef.current = null
          setDetailTab(nextTab)
          setDetailError('')
        }

        function statusLabel(status) {
          switch (status) {
            case 'pending': return t('pending')
            case 'active': return t('active')
            case 'delivering': return t('delivering')
            case 'ready_delivery': return t('readyDelivery')
            case 'needs_human': return t('needsHuman')
            case 'delivered': return t('delivered')
            case 'cancelled': return t('taskCancelled')
            default: return status
          }
        }

        function statusTone(status) {
          switch (status) {
            case 'active':
            case 'delivering':
            case 'ready_delivery': return 'accent'
            case 'needs_human': return 'warn'
            case 'delivered': return 'success'
            default: return 'neutral'
          }
        }

        function focusRank(task) {
          switch (task.status) {
            case 'needs_human': return 0
            case 'active': return 1
            case 'delivering': return 2
            case 'ready_delivery': return 3
            case 'pending': return 4
            default: return 5
          }
        }

        function activityLabel(activity) {
          switch (activity?.status) {
            case 'working': return t('activityWorking')
            case 'waiting': return t('activityWaiting')
            default: return t('activityIdle')
          }
        }

        function activityTone(activity) {
          switch (activity?.status) {
            case 'working': return 'success'
            case 'waiting': return 'warn'
            default: return 'neutral'
          }
        }

        function outcomeLabel(outcome) {
          switch (outcome) {
            case 'done': return t('outcomeDone')
            case 'changes': return t('outcomeChanges')
            case 'blocked': return t('outcomeBlocked')
            case 'retry': return t('outcomeRetry')
            case 'delivered': return t('outcomeDelivered')
            default: return outcome ?? '-'
          }
        }

        function outcomeTone(outcome) {
          switch (outcome) {
            case 'done':
            case 'delivered': return 'success'
            case 'changes':
            case 'retry': return 'warn'
            case 'blocked': return 'error'
            default: return 'neutral'
          }
        }

        function priorityLabel(priority) {
          switch (priority) {
            case 'high': return t('priorityHigh')
            case 'low': return t('priorityLow')
            default: return t('priorityNormal')
          }
        }

        function nextRunLabel(value) {
          if (!value) return '-'
          try { return new Date(value).toLocaleString() } catch { return String(value) }
        }

        function dateLabel(value) {
          if (!value) return '-'
          try { return new Date(value).toLocaleString() } catch { return String(value) }
        }

        function displayName(roleId) {
          const role = data?.roles?.find((candidate) => candidate.role === roleId)
          return role ? roleDisplayName(role) : (roleId ?? '-')
        }

        function assigneeLabel(roleId) {
          return roleWithHoldersLabel(roleId, data?.roles ?? [], data?.employees ?? [])
        }

        function roleMemoryStat(roleId) {
          return (data?.memory ?? []).find((item) => item.role === roleId) ?? null
        }

        function memoryNeedsCompaction(chars) {
          const warn = data?.settings?.memoryWarnChars
          return Number.isFinite(warn) && Number(chars) > warn
        }

        function clearTaskFilters() {
          setTaskQuery('')
          setTaskStatusFilter('all')
          setTaskTypeFilter('all')
          setTaskLabelFilter('all')
          setTaskAssigneeEmployeeFilter('all')
          setTaskReporterEmployeeFilter('all')
          setTaskFieldFilters({})
          setFieldFiltersOpen(false)
          setSelectedSharedViewId(null)
          setSelectedViewId(null)
          setTaskViewName('')
          taskSearchRef.current?.focus?.()
        }

        function ticketMovesFor(task) {
          if (!task) return []
          const moves = []
          if (task.status === 'pending') {
            moves.push({ action: 'escalate', target: 'needs_human' })
            if (!task.version_gate) moves.push({ action: 'close', target: 'cancelled' })
          } else if (task.status === 'needs_human') {
            const resumeTarget = task.gate_resume_status === 'ready_delivery' ? 'ready_delivery' : 'pending'
            moves.push({ action: 'resume', target: resumeTarget })
            if (!task.version_gate && task.gate_resume_status !== 'ready_delivery') {
              moves.push({ action: 'close', target: 'cancelled' })
            }
          } else if (task.status === 'cancelled' && task.closed_by === 'ticket') {
            moves.push({
              action: 'reopen',
              target: task.reopen_status === 'needs_human' ? 'needs_human' : 'pending',
            })
          }
          return moves
        }

        function beginTicketMove(task, target) {
          const move = ticketMovesFor(task).find(item => item.target === target)
          setTaskViewError('')
          setTaskViewNotice('')
          if (!move) {
            setTicketMoveNotice('')
            setTicketMoveError(t('ticketMoveInvalid'))
            return
          }
          setTicketMoveError('')
          setTicketMoveNotice('')
          if (move.action === 'reopen') {
            void reopenTicketFromBoard(task)
            return
          }
          setTicketMove({ task, action: move.action, target: move.target })
        }

        async function reopenTicketFromBoard(task) {
          if (ticketMoving) return
          const requestSession = sessionId
          setTicketMoving(task.id)
          setTicketMoveError('')
          setTicketMoveNotice('')
          try {
            const result = await call('ticketTransition', {
              sessionId,
              action: 'reopen',
              task_id: task.id,
              expected_revision: task.revision,
            })
            if (currentSessionRef.current !== requestSession) return
            setTicketMoveNotice(t(result?.status === 'needs_human' ? 'ticketReopenedToHumanNotice' : 'ticketReopenedNotice'))
            await load()
          } catch (err) {
            if (currentSessionRef.current === requestSession) {
              setTicketMoveError(`${t('ticketMoveFailed')}${friendlyHostError(err instanceof Error ? err.message : String(err), t)}`)
            }
          } finally {
            if (currentSessionRef.current === requestSession) setTicketMoving(null)
          }
        }

        function handleTicketMoveDone(result) {
          const action = ticketMove?.action
          setTicketMove(null)
          setTicketMoveError('')
          let notice = t('ticketReopenedNotice')
          if (action === 'close') notice = t('ticketClosedNotice')
          else if (action === 'escalate') notice = t('ticketEscalatedNotice')
          else if (action === 'resume') {
            notice = t(result?.status === 'ready_delivery' ? 'ticketResumedDeliveryNotice' : 'ticketResumedNotice')
          }
          setTicketMoveNotice(notice)
          void load()
        }

        function applyTaskView(viewId) {
          setTaskViewError('')
          setTaskViewNotice('')
          setTicketMoveError('')
          setTicketMoveNotice('')
          if (!viewId) {
            setSelectedViewId(null)
            setTaskViewName('')
            return
          }
          const view = (data?.task_views ?? []).find(item => item.id === viewId)
          if (!view) return
          const filters = view.filters ?? {}
          setTaskQuery(typeof filters.query === 'string' ? filters.query : '')
          setTaskStatusFilter(typeof filters.status === 'string' ? filters.status : 'all')
          setTaskTypeFilter(typeof filters.type === 'string' ? filters.type : 'all')
          setTaskLabelFilter(typeof filters.label === 'string' ? filters.label : 'all')
          const fieldDefs = Array.isArray(data?.ticket_fields) ? data.ticket_fields : []
          const nextFieldFilters = ticketFieldFilterStateFromView(filters.custom_fields, fieldDefs)
          setTaskFieldFilters(nextFieldFilters)
          setFieldFiltersOpen(Object.keys(nextFieldFilters).length > 0)
          setTaskLayout(view.layout === 'board' ? 'board' : 'list')
          setSelectedViewId(view.id)
          setTaskViewName(view.name)
          setSelectedSharedViewId(null)
        }

        function applySharedTaskView(sharedViewId) {
          setTaskViewError('')
          setTaskViewNotice('')
          setTicketMoveError('')
          setTicketMoveNotice('')
          if (!sharedViewId) {
            setSelectedSharedViewId(null)
            return
          }
          const view = (data?.shared_task_views ?? []).find(item => item.id === sharedViewId)
          if (!view) return
          const filters = view.filters ?? {}
          setTaskQuery(typeof filters.query === 'string' ? filters.query : '')
          setTaskStatusFilter(typeof filters.status === 'string' ? filters.status : 'all')
          setTaskTypeFilter(typeof filters.type === 'string' ? filters.type : 'all')
          setTaskLabelFilter(typeof filters.label === 'string' ? filters.label : 'all')
          const fieldDefs = Array.isArray(data?.ticket_fields) ? data.ticket_fields : []
          const nextFieldFilters = ticketFieldFilterStateFromView(filters.custom_fields, fieldDefs)
          setTaskFieldFilters(nextFieldFilters)
          setFieldFiltersOpen(Object.keys(nextFieldFilters).length > 0)
          setTaskLayout(view.layout === 'board' ? 'board' : 'list')
          setSelectedViewId(null)
          setTaskViewName('')
          setSelectedSharedViewId(view.id)
        }

        async function shareSelectedTaskView() {
          if (sharedViewBusy) return
          const view = (data?.task_views ?? []).find(item => item.id === selectedViewId)
          if (!view) return
          const requestSession = sessionId
          setSharedViewBusy('share')
          setTaskViewError('')
          setTaskViewNotice('')
          setTicketMoveError('')
          setTicketMoveNotice('')
          try {
            const result = await call('shareTaskView', { sessionId, view_id: view.id })
            if (currentSessionRef.current !== requestSession) return
            setTaskViewNotice(t(result?.created ? 'sharedViewPublished' : 'sharedViewUpdated'))
            await load()
          } catch (err) {
            if (currentSessionRef.current === requestSession) {
              setTaskViewError(`${t('sharedViewActionFailed')}${friendlyHostError(err instanceof Error ? err.message : String(err), t)}`)
            }
          } finally {
            if (currentSessionRef.current === requestSession) setSharedViewBusy('')
          }
        }

        async function removeSelectedSharedTaskView() {
          if (sharedViewBusy) return
          const view = (data?.shared_task_views ?? []).find(item => item.id === selectedSharedViewId)
          if (!view || !view.can_remove) return
          const requestSession = sessionId
          setSharedViewBusy('remove')
          setTaskViewError('')
          setTaskViewNotice('')
          setTicketMoveError('')
          setTicketMoveNotice('')
          try {
            await call('removeSharedTaskView', { sessionId, view_id: view.id })
            if (currentSessionRef.current !== requestSession) return
            setSelectedSharedViewId(null)
            setTaskViewNotice(t('sharedViewRemoved'))
            await load()
          } catch (err) {
            if (currentSessionRef.current === requestSession) {
              setTaskViewError(`${t('sharedViewActionFailed')}${friendlyHostError(err instanceof Error ? err.message : String(err), t)}`)
            }
          } finally {
            if (currentSessionRef.current === requestSession) setSharedViewBusy('')
          }
        }

        async function saveCurrentView() {
          if (taskViewBusy) return
          const name = taskViewName.trim()
          if (!name) {
            setTaskViewError(t('viewNameRequired'))
            return
          }
          const requestSession = sessionId
          setTaskViewBusy(true)
          setTaskViewError('')
          setTaskViewNotice('')
          setTicketMoveError('')
          setTicketMoveNotice('')
          try {
            const result = await call('saveTaskView', {
              sessionId,
              name,
              layout: taskLayout,
              filters: {
                status: taskStatusFilter,
                type: taskTypeFilter,
                label: taskLabelFilter,
                query: taskQuery.trim(),
                custom_fields: ticketFieldFiltersForSave(taskFieldFilters, data?.ticket_fields ?? []),
              },
            })
            if (currentSessionRef.current !== requestSession) return
            setSelectedViewId(result.view?.id ?? null)
            setTaskViewName(result.view?.name ?? name)
            setSelectedSharedViewId(null)
            setTaskViewNotice(t('viewSaved'))
            await load()
          } catch (err) {
            if (currentSessionRef.current === requestSession) {
              setTaskViewError(`${t('viewActionFailed')}${friendlyHostError(err instanceof Error ? err.message : String(err), t)}`)
            }
          } finally {
            if (currentSessionRef.current === requestSession) setTaskViewBusy(false)
          }
        }

        async function deleteSelectedView() {
          if (taskViewBusy || !selectedViewId) return
          const requestSession = sessionId
          setTaskViewBusy(true)
          setTaskViewError('')
          setTaskViewNotice('')
          setTicketMoveError('')
          setTicketMoveNotice('')
          try {
            await call('deleteTaskView', { sessionId, view_id: selectedViewId })
            if (currentSessionRef.current !== requestSession) return
            setSelectedViewId(null)
            setTaskViewName('')
            setTaskViewNotice(t('viewDeleted'))
            await load()
          } catch (err) {
            if (currentSessionRef.current === requestSession) {
              setTaskViewError(`${t('viewActionFailed')}${friendlyHostError(err instanceof Error ? err.message : String(err), t)}`)
            }
          } finally {
            if (currentSessionRef.current === requestSession) setTaskViewBusy(false)
          }
        }

        async function moveSelectedView(direction) {
          if (taskViewBusy || !selectedViewId) return
          const views = Array.isArray(data?.task_views) ? data.task_views : []
          const index = views.findIndex(view => view.id === selectedViewId)
          if (index < 0) return
          const swapWith = direction === 'up' ? index - 1 : index + 1
          if (swapWith < 0 || swapWith >= views.length) return
          const requestSession = sessionId
          setTaskViewBusy(true)
          setTaskViewError('')
          setTaskViewNotice('')
          setTicketMoveError('')
          setTicketMoveNotice('')
          try {
            await call('moveTaskView', {
              sessionId,
              view_id: selectedViewId,
              direction,
            })
            if (currentSessionRef.current !== requestSession) return
            setTaskViewNotice(t('viewMoved'))
            await load()
          } catch (err) {
            if (currentSessionRef.current === requestSession) {
              setTaskViewError(`${t('viewActionFailed')}${friendlyHostError(err instanceof Error ? err.message : String(err), t)}`)
            }
          } finally {
            if (currentSessionRef.current === requestSession) setTaskViewBusy(false)
          }
        }

        async function saveTicketFieldDefinition() {
          if (ticketFieldBusy) return
          const key = ticketFieldForm.key.trim()
          const label = ticketFieldForm.label.trim()
          setTicketFieldError('')
          setTicketFieldNotice('')
          if (!key) {
            setTicketFieldError(t('ticketFieldKeyRequired'))
            return
          }
          if (!label) {
            setTicketFieldError(t('ticketFieldLabelRequired'))
            return
          }
          const options = ticketFieldForm.type === 'select'
            ? ticketFieldForm.options.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
            : []
          if (ticketFieldForm.type === 'select' && options.length === 0) {
            setTicketFieldError(t('ticketFieldOptionsRequired'))
            return
          }
          const optionColors = {}
          if (ticketFieldForm.type === 'select') {
            for (const option of options) {
              const tone = ticketFieldForm.option_colors?.[option]
              if (TICKET_TONES.includes(tone)) optionColors[option] = tone
            }
          }
          const requestSession = sessionId
          setTicketFieldBusy(true)
          try {
            await call('saveTicketField', {
              sessionId,
              key,
              label,
              type: ticketFieldForm.type,
              options,
              option_colors: optionColors,
              description: ticketFieldForm.description.trim(),
            })
            if (currentSessionRef.current !== requestSession) return
            setTicketFieldEditingKey('')
            setTicketFieldForm(emptyTicketFieldForm())
            setTicketFieldNotice(t('ticketFieldSaved'))
            await load()
          } catch (err) {
            if (currentSessionRef.current === requestSession) {
              setTicketFieldError(`${t('ticketFieldActionFailed')}${friendlyHostError(err instanceof Error ? err.message : String(err), t)}`)
            }
          } finally {
            if (currentSessionRef.current === requestSession) setTicketFieldBusy(false)
          }
        }

        function editTicketFieldDefinition(field) {
          setTicketFieldError('')
          setTicketFieldNotice('')
          setTicketFieldEditingKey(field.key)
          setTicketFieldForm({
            key: field.key,
            label: field.label,
            type: field.type,
            options: (field.options ?? []).join('\n'),
            option_colors: field.option_colors && typeof field.option_colors === 'object' ? { ...field.option_colors } : {},
            description: field.description ?? '',
          })
        }

        function cancelTicketFieldEdit() {
          setTicketFieldEditingKey('')
          setTicketFieldForm(emptyTicketFieldForm())
          setTicketFieldError('')
          setTicketFieldNotice('')
        }

        async function deleteTicketFieldDefinition(field) {
          if (ticketFieldBusy) return
          const requestSession = sessionId
          setTicketFieldBusy(true)
          setTicketFieldError('')
          setTicketFieldNotice('')
          try {
            await call('deleteTicketField', { sessionId, key: field.key })
            if (currentSessionRef.current !== requestSession) return
            if (ticketFieldEditingKey === field.key) {
              setTicketFieldEditingKey('')
              setTicketFieldForm(emptyTicketFieldForm())
            }
            setTicketFieldNotice(t('ticketFieldDeleted'))
            await load()
          } catch (err) {
            if (currentSessionRef.current === requestSession) {
              setTicketFieldError(`${t('ticketFieldActionFailed')}${friendlyHostError(err instanceof Error ? err.message : String(err), t)}`)
            }
          } finally {
            if (currentSessionRef.current === requestSession) setTicketFieldBusy(false)
          }
        }

        function taskMatchesQuery(task, query, ticketFieldDefs = []) {
          if (!query) return true
          const fieldDefs = Array.isArray(ticketFieldDefs) ? ticketFieldDefs : []
          const customValues = task.custom_fields && typeof task.custom_fields === 'object' && !Array.isArray(task.custom_fields)
            ? task.custom_fields
            : {}
          const haystack = [
            task.id,
            task.title,
            task.question,
            statusLabel(task.status),
            task.current_role ? displayName(task.current_role) : '',
            task.current_employee_name ?? '',
            task.assignee_employee_name ?? '',
            task.reporter_employee_uid ?? '',
            task.priority ? priorityLabel(task.priority) : '',
            ticketTypeText(task.type, t),
            task.severity ? ticketSeverityText(task.severity, t) : '',
            ...(Array.isArray(task.labels) ? task.labels : []),
            task.resolution ? ticketResolutionText(task.resolution, t) : '',
            ...fieldDefs.map(field => field.label),
            ...Object.entries(customValues).flatMap(([key, value]) => [key, value === true ? 'true' : value === false ? 'false' : String(value ?? '')]),
          ].map((value) => String(value ?? '')).join(' ').toLowerCase()
          return haystack.includes(query)
        }

        function initialFor(name, fallback) {
          const text = String(name || fallback || '?').trim()
          const chars = Array.from(text)
          return (chars[0] || '?').toUpperCase()
        }

        function metaItem(label, value) {
          return h('div', { className: 'st-meta-item' },
            h('span', { className: 'st-meta-label' }, label),
            h('span', { className: 'st-meta-value' }, value))
        }

        function statTile(label, value, tone, key) {
          return h('div', { key, className: 'st-stat' },
            h('span', { className: 'st-stat-label' }, label),
            h('span', { className: `st-stat-value${tone ? ` st-text-${tone}` : ''}` }, String(value)))
        }

        function emptyState(options) {
          const { icon, title, text, action, large, role } = options
          return h('div', { className: `st-empty${large ? ' st-empty--large' : ''}`, role },
            icon ? h('div', { className: 'st-empty-icon', 'aria-hidden': true }, h(Icon, { name: icon, size: large ? 22 : 18 })) : null,
            h('h3', { className: 'st-empty-title' }, title),
            text ? h('div', { className: 'st-empty-text' }, text) : null,
            action || null)
        }

        function banner(tone, icon, text, key) {
          return h('div', { key, className: `st-banner st-banner--${tone}`, role: tone === 'neutral' ? undefined : 'status' },
            h(Icon, { name: icon, size: 15 }),
            h('span', {}, text))
        }

        function readOnlyText(allowAdopt, withLabel) {
          return h(React.Fragment, null,
            h('span', { className: 'st-banner-line' }, withLabel ? `${t('readOnly')} · ${t('readOnlyHint')}` : t('readOnlyHint')),
            h('span', { className: 'st-banner-line' }, allowAdopt ? t('readOnlyAdoptHint') : t('readOnlyNoAdoptHint')))
        }

        function renderTaskFocusItem(task) {
          return h('div', { key: task.id, className: 'st-focus-item' },
            h('div', { className: 'st-item-head' },
              h('div', { className: 'st-item-title' },
                h('span', { className: 'st-id' }, task.id ?? '-'),
                ticketTypeTag(task.type, t, (typeof data !== 'undefined' ? data?.ticket_types : team?.ticket_types) ?? []),
                h('button', {
                  type: 'button',
                  className: 'st-task-title-btn',
                  title: t('ticketOpen'),
                  onClick: () => setTicketTaskId(task.id),
                }, task.title || '-')),
              h(Badge, { tone: statusTone(task.status), dot: true }, statusLabel(task.status))),
            h('div', { className: 'st-item-meta' },
              task.status !== 'delivered' && task.current_role ? h('span', {}, `${t('taskCurrentRole')} · ${displayName(task.current_role)}`) : null,
              task.current_employee_name ? h('span', {}, `${t('ticketAssignee')} · ${task.current_employee_name}`) : null,
              task.failures > 0 ? h('span', { className: 'st-text-warn' }, `${t('retries')} ${task.failures}`) : null,
              ...ticketMetaItems(task, t, ticketFieldDefinitions, (typeof data !== 'undefined' ? data?.ticket_types : team?.ticket_types) ?? []),
              h('button', { type: 'button', className: 'st-btn st-btn--ghost st-btn--sm', onClick: () => setTicketTaskId(task.id) }, t('ticketOpen')),
              task.priority && task.priority !== 'normal' ? h('span', {}, priorityLabel(task.priority)) : null),
            task.question ? h('div', { className: 'st-task-question' },
              h(Icon, { name: 'alert', size: 14 }),
              h('span', {}, task.question)) : null)
        }

        function renderTicketExpandedContent(task, options = {}) {
          const showVersionLink = options.showVersionLink !== false
          const cached = taskDetailCache[task.id] ?? null
          const detail = cached?.ticket ?? null
          const detailError = taskDetailErrors[task.id] ?? ''
          const detailLoading = taskDetailLoadingIds.includes(task.id)
          const merged = { ...task, ...(detail ?? {}), id: task.id }
          const workflowSteps = Array.isArray(merged.steps) ? merged.steps : []
          const assignees = ticketAssigneeRoles(merged)
          const reporter = merged.reporter_role ?? 'pm'
          const currentStepIndex = Number.isInteger(merged.current_index) ? merged.current_index : -1
          const showCurrentStep = !['delivered', 'cancelled'].includes(merged.status)
          const versionId = merged.version_id ?? null
          const openVersion = versionId && showVersionLink
            ? () => {
                setSelectedVersionId(versionId)
                setVersionExpanded(true)
                setVersionPlanEditingId(null)
                setVersionPlanCreating(false)
                setVersionTicketPickerOpen(false)
                setVersionTicketPickerIds([])
                setVersionConfirm(null)
                setVersionsError('')
                setVersionsNotice('')
                switchTab('versions')
              }
            : null
          const dependencyIds = Array.isArray(merged.depends_on) ? merged.depends_on : []
          const relations = Array.isArray(merged.relations) ? merged.relations : []
          const customEntries = Object.entries(merged.custom_fields && typeof merged.custom_fields === 'object' ? merged.custom_fields : {})
            .filter(([, value]) => value !== null && value !== undefined)
            .map(([key, value]) => {
              const definition = ticketFieldDefinitions.find(field => field.key === key)
              return {
                key,
                text: `${definition?.label ?? key} · ${definition ? ticketFieldValueText(definition, value, t) : String(value)}`,
                tone: ticketFieldValueTone(definition, value),
              }
            })
          const expandedMeta = [
            metaItem(t('ticketAssignee'), assignees.length > 0
              ? h('div', { className: 'st-assignee-chips' }, ...assignees.map(roleId => h('span', {
                  key: roleId,
                  className: `st-assignee-chip${roleId === merged.assignee_role ? ' st-assignee-chip--primary' : ''}`,
                }, assigneeLabel(roleId))))
              : '-'),
            merged.assignee_employee_name || merged.current_employee_name
              ? metaItem(t('taskCurrentEmployee'), merged.assignee_employee_name || merged.current_employee_name)
              : null,
            metaItem(t('ticketReporter'), h('span', { className: 'st-assignee-chip' }, displayName(reporter))),
            metaItem(t('ticketPriority'), h('span', {
              className: `st-version-priority-pill st-version-priority-pill--${merged.priority ?? 'normal'}`,
            }, priorityLabel(merged.priority))),
            ...(merged.severity ? [metaItem(t('ticketSeverity'), h('span', {
              className: `st-version-severity-pill st-version-severity-pill--${merged.severity}`,
            }, ticketSeverityText(merged.severity, t)))] : []),
            ...(versionId ? [metaItem(t('ticketVersion'), openVersion
              ? h('button', {
                  type: 'button',
                  className: 'st-version-tag st-task-version-link',
                  onClick: openVersion,
                }, versionId)
              : h('span', { className: 'st-version-tag' }, versionId))] : []),
            ...(merged.parent_id ? [metaItem(t('ticketParent'), merged.parent_id)] : []),
            ...(Array.isArray(merged.labels) && merged.labels.length > 0 ? [metaItem(t('ticketLabels'), h('div', { className: 'st-task-label-list' },
              ...merged.labels.map(label => h('span', { key: label, className: 'st-task-label' }, label))))] : []),
            ...(merged.created_at ? [metaItem(t('ticketCreatedAt'), dateLabel(merged.created_at))] : []),
            ...(merged.updated_at ? [metaItem(t('ticketUpdatedAt'), dateLabel(merged.updated_at))] : []),
            ...(merged.delivered_at ? [metaItem(t('ticketDeliveredAt'), dateLabel(merged.delivered_at))] : []),
          ]
          return h('section', { className: 'st-task-expanded', 'aria-label': t('ticketDetailsSummary') },
            detailError ? h('p', { className: 'st-gate-error', role: 'alert' }, detailError) : null,
            detail
              ? h('div', { className: 'st-task-expanded-grid' },
                  h('div', { className: 'st-record-field' },
                    h('span', { className: 'st-record-field-label' }, t('ticketObjective')),
                    h('p', { className: 'st-record-field-text' }, detail.objective || '-')),
                  h('div', { className: 'st-record-field' },
                    h('span', { className: 'st-record-field-label' }, t('ticketAcceptance')),
                    h('p', { className: 'st-record-field-text' }, detail.acceptance || '-')))
              : detailLoading
                ? h('p', { className: 'st-muted' }, t('ticketLoading'))
                : null,
            h('div', { className: 'st-meta-grid st-task-expanded-meta' }, ...expandedMeta),
            workflowSteps.length > 0
              ? h('div', { className: 'st-task-expanded-block' },
                  h('span', { className: 'st-record-field-label' }, t('ticketWorkflow')),
                  h('div', { className: 'st-version-role-flow' },
                    ...workflowSteps.flatMap((roleId, index) => [
                      index > 0 ? h('span', { key: `task-arrow-${index}`, className: 'st-version-role-arrow' }, '→') : null,
                      h('span', {
                        key: `task-role-${index}-${roleId}`,
                        className: `st-version-role-chip${showCurrentStep && index === currentStepIndex ? ' is-current' : ''}`,
                      }, versionRoleName(roleId)),
                    ])))
              : null,
            dependencyIds.length > 0
              ? h('div', { className: 'st-task-expanded-block' },
                  h('span', { className: 'st-record-field-label' }, t('ticketDependencies')),
                  h('div', { className: 'st-task-label-list' },
                    ...dependencyIds.map(dependencyId => h('span', { key: dependencyId, className: 'st-task-label' }, dependencyId))))
              : null,
            relations.length > 0
              ? h('div', { className: 'st-task-expanded-block' },
                  h('span', { className: 'st-record-field-label' }, t('ticketRelations')),
                  h('div', { className: 'st-task-label-list' },
                    ...relations.map(relation => h('span', { key: `${relation.type}-${relation.task_id}`, className: 'st-task-label' }, `${relation.type} · ${relation.task_id}`))))
              : null,
            customEntries.length > 0
              ? h('div', { className: 'st-task-expanded-block' },
                  h('span', { className: 'st-record-field-label' }, t('ticketFields')),
                  h('div', { className: 'st-task-label-list' },
                    ...customEntries.map(entry => h('span', {
                      key: entry.key,
                      className: entry.tone ? `st-tone-pill st-tone-pill--${entry.tone}` : 'st-task-label',
                    }, entry.text))))
              : null)
        }

        function renderTaskRow(task) {
          const expanded = expandedTaskIds.includes(task.id)
          return h('div', { key: task.id, className: `st-task-row${expanded ? ' is-expanded' : ''}` },
            h('div', { className: 'st-item-head' },
              h('div', { className: 'st-item-title' },
                h('button', {
                  type: 'button',
                  className: 'st-task-expand',
                  'aria-expanded': expanded,
                  'aria-label': expanded ? t('collapseDetails') : t('expandDetails'),
                  title: expanded ? t('collapseDetails') : t('expandDetails'),
                  onClick: () => toggleTaskExpanded(task.id, task),
                }, expanded ? '▾' : '▸'),
                h('span', { className: 'st-id' }, task.id ?? '-'),
                ticketTypeTag(task.type, t, ticketTypeDefinitions),
                h('button', {
                  type: 'button',
                  className: 'st-task-title-btn',
                  title: t('ticketOpen'),
                  onClick: () => setTicketTaskId(task.id),
                }, task.title || '-'),
                task.priority === 'high'
                  ? h(Badge, { tone: 'warn' }, t('priorityHigh'))
                  : task.priority === 'low' ? h(Badge, { tone: 'neutral' }, t('priorityLow')) : null),
              h(Badge, { tone: statusTone(task.status), dot: true }, statusLabel(task.status))),
            h('div', { className: 'st-item-meta' },
              task.status !== 'delivered' && task.current_role ? h('span', {}, `${t('taskCurrentRole')} · ${displayName(task.current_role)}`) : null,
              task.current_employee_name ? h('span', {}, `${t('ticketAssignee')} · ${task.current_employee_name}`) : null,
              task.status === 'delivered'
                ? h('span', {}, `${t('delivered')} · ${dateLabel(task.delivered_at ?? task.updated_at)}`)
                : h('span', {}, dateLabel(task.updated_at)),
              task.failures > 0 ? h('span', { className: 'st-text-warn' }, `${t('retries')} ${task.failures}`) : null,
              ...ticketMetaItems(task, t, ticketFieldDefinitions, (typeof data !== 'undefined' ? data?.ticket_types : team?.ticket_types) ?? []),
              h('button', { type: 'button', className: 'st-btn st-btn--ghost st-btn--sm', onClick: () => setTicketTaskId(task.id) }, t('ticketOpen'))),
            task.question ? h('div', { className: 'st-task-question' },
              h(Icon, { name: 'alert', size: 14 }),
              h('span', {}, task.question)) : null,
            expanded ? renderTicketExpandedContent(task, { showVersionLink: true }) : null)
        }

        function renderRecord(record, index) {
          return h('div', { key: `${record.id ?? record.task_id}-${record.at}-${record.step_index}-${index}`, className: 'st-record' },
            h('div', { className: 'st-record-head' },
              h('div', { className: 'st-record-title' },
                h('span', { className: 'st-id' }, record.task_id ?? '-'),
                h('span', {}, record.task_title ?? '')),
              h(Badge, { tone: outcomeTone(record.outcome ?? record.task_status) }, outcomeLabel(record.outcome ?? record.task_status ?? '-'))),
            h('div', { className: 'st-record-meta' }, `${dateLabel(record.at)} · ${displayName(record.role ?? detailEmployeeUid)}`),
            record.summary ? h('p', { className: 'st-record-summary' }, record.summary) : null,
            record.evidence ? h('div', { className: 'st-record-field' },
              h('span', { className: 'st-record-field-label' }, t('evidence')),
              h('p', { className: 'st-record-field-text' }, record.evidence)) : null,
            record.risks ? h('div', { className: 'st-record-field' },
              h('span', { className: 'st-record-field-label' }, t('risks')),
              h('p', { className: 'st-record-field-text' }, record.risks)) : null)
        }

        const isPrimary = Boolean(data?.office?.is_primary_pm)
        const hasPrimary = Boolean(data?.office?.pm_session_id)
        const canWrite = Boolean(data?.can_write)
        const canAdopt = Boolean(data?.can_adopt)
        const tick = data?.office?.tick ?? null
        const live = data?.tick_live ?? null
        const tickSeconds = live?.every_seconds ?? tick?.everySeconds ?? null
        const tickLabel = live
          ? (live.status === 'paused' ? t('tickPaused') : t('tickActive'))
          : (tick ? t('tickUnknown') : t('tickNone'))
        const tickTone = live ? (live.status === 'paused' ? 'warn' : 'success') : 'neutral'
        const tickDotTone = live ? (live.status === 'paused' ? 'warn' : 'success') : 'idle'
        const tickPrimaryLabel = !(tick || live)
          ? t('tickStart')
          : live?.status === 'paused'
            ? t('tickResume')
            : live ? t('tickUpdate') : t('tickEnable')
        const summary = data?.summary ?? {}
        const roles = data?.roles ?? []
        const tasks = data?.tasks ?? []
        const defaultSteps = data?.default_steps ?? []
        const headerBadgeLabel = isPrimary ? t('hqBadge') : !hasPrimary ? t('unboundBadge') : t('readOnly')
        const headerBadgeTone = isPrimary ? 'success' : 'neutral'
        const detailRole = detailData?.employee ?? data?.employees?.find((employee) => employee.uid === detailEmployeeUid)

        React.useEffect(() => {
          if (!editing) return
          const currentEmployees = data?.employees ?? []
          const missing = editingEmployeeUid !== null && !currentEmployees.some((employee) => employee.uid === editingEmployeeUid)
          if (!canWrite || missing) {
            restoreEditFocusRef.current = false
            setEditing(false)
            setEditingEmployeeUid(null)
            setFormError('')
          }
        }, [data, editing, editingEmployeeUid, canWrite])

        const templateRoleOpen = templateRoleForm !== null
        React.useEffect(() => {
          if (!editing && !templateRoleOpen) return undefined
          const service = ctx.get('modelDirectories')
          if (!service || typeof service.readCatalog !== 'function'
            || !service.catalogState || typeof service.catalogState.getSnapshot !== 'function') {
            setModelCatalog({ value: null, status: 'error', error: t('modelsUnavailable') })
            return undefined
          }
          let active = true
          const sync = () => {
            if (!active) return
            const snapshot = service.catalogState.getSnapshot()
            setModelCatalog({
              value: snapshot?.value ?? null,
              status: snapshot?.status ?? 'idle',
              error: snapshot?.error ?? null,
            })
          }
          const unsubscribe = typeof service.catalogState.subscribe === 'function'
            ? service.catalogState.subscribe(sync)
            : null
          sync()
          const initial = service.catalogState.getSnapshot()
          const load = initial?.status === 'error' && typeof service.refreshCatalog === 'function'
            ? service.refreshCatalog()
            : service.readCatalog()
          Promise.resolve(load).then(sync).catch((err) => {
            if (active) {
              setModelCatalog((previous) => ({
                ...previous,
                status: 'error',
                error: err instanceof Error ? err.message : String(err),
              }))
            }
          })
          return () => {
            active = false
            if (typeof unsubscribe === 'function') unsubscribe()
          }
        }, [editing, templateRoleOpen])

        React.useEffect(() => {
          if (!open) return
          if (activeTab !== 'templates' && !showTemplateBeforeInit) return
          void loadTemplates()
        }, [open, activeTab, showTemplateBeforeInit])

        React.useEffect(() => {
          if (!open || !data?.initialized || activeTab !== 'versions') return
          void loadVersions()
        }, [open, activeTab, data?.initialized, sessionId])

        React.useEffect(() => {
          if (!open || !data?.initialized || activeTab !== 'tools') return
          if (toolLibrary) return
          void loadToolLibrary()
        }, [open, activeTab, data?.initialized, sessionId, canWrite, toolLibrary])

        React.useEffect(() => {
          if (!open || !data?.initialized || activeTab !== 'documents') return
          if (documentLibrary) return
          void loadDocumentLibrary()
        }, [open, activeTab, data?.initialized, sessionId, documentLibrary])

        React.useEffect(() => {
          if (!open || !data?.initialized || activeTab !== 'mailbox') return
          if (mailboxView) return
          void loadMailboxView()
        }, [open, activeTab, data?.initialized, sessionId, mailboxView])

        React.useEffect(() => {
          if (!documentLibrary) return
          const employees = documentLibrary.employees ?? []
          if (documentOwnerUid && !employees.some(employee => employee.uid === documentOwnerUid)) {
            setDocumentOwnerUid('')
            setDocumentFolderId('')
            setDocumentDetail(null)
            return
          }
          const folders = documentLibrary.folders ?? []
          if (documentFolderId && (!documentOwnerUid || !folders.some(folder => folder.id === documentFolderId && folder.owner_uid === documentOwnerUid))) {
            setDocumentFolderId('')
            setDocumentDetail(null)
          }
        }, [documentLibrary, documentOwnerUid, documentFolderId])


        React.useEffect(() => {
          if (activeTab !== 'versions') return
          const list = Array.isArray(versionsData?.versions) ? versionsData.versions : []
          if (list.length === 0) {
            if (selectedVersionId) setSelectedVersionId(null)
            return
          }
          if (selectedVersionId && versionsLoading) return
          if (!selectedVersionId || !list.some(version => version.id === selectedVersionId)) {
            const fallback = versionsData?.iteration?.active?.id ?? list[list.length - 1]?.id ?? list[0]?.id ?? null
            setSelectedVersionId(fallback)
            setVersionExpanded(true)
          }
        }, [activeTab, versionsData, selectedVersionId, versionsLoading])

        React.useEffect(() => {
          if (!open || activeTab !== 'versions') return
          const currentId = versionsData?.iteration?.active?.id
          if (currentId) {
            setSelectedVersionId(currentId)
            setVersionExpanded(true)
          }
        }, [open, activeTab, versionsData?.iteration?.active?.id])

        function renderHqCard() {
          const badgeLabel = isPrimary ? t('hqBadge') : !hasPrimary ? t('unboundBadge') : t('readOnly')
          const badgeTone = isPrimary ? 'success' : 'neutral'
          let content
          if (isPrimary) {
            content = h(React.Fragment, null,
              h('p', { className: 'st-lead' }, t('primary')),
              h('dl', { className: 'st-kv' },
                h('dt', {}, t('primaryPm')),
                h('dd', {}, data.office?.title ?? '-', h('span', { className: 'st-code' }, data.office?.pm_session_id ?? '-')),
                h('dt', {}, t('currentSession')),
                h('dd', {}, h('span', { className: 'st-code' }, data.session_id ?? '-'), h('span', { className: 'st-kv-inline' }, `${t('preset')}: ${data.session_preset ?? '-'}`))))
          } else if (!hasPrimary) {
            content = h(React.Fragment, null,
              h('p', { className: 'st-lead' }, t('hqUnboundTitle')),
              h('p', { className: 'st-help' }, t('hqUnboundHint')),
              h('dl', { className: 'st-kv' },
                h('dt', {}, t('currentSession')),
                h('dd', {}, h('span', { className: 'st-code' }, data.session_id ?? '-'), h('span', { className: 'st-kv-inline' }, `${t('preset')}: ${data.session_preset ?? '-'}`))),
              !data.can_bind
                ? h('div', { className: 'st-banner st-banner--neutral' },
                    h(Icon, { name: 'shield', size: 15 }),
                    h('span', {}, readOnlyText(false, false)))
                : null,
              h('div', { className: 'st-card-actions' },
                data.can_bind
                  ? h('button', { type: 'button', className: 'st-btn st-btn--primary', onClick: () => { void bindSession() }, disabled: Boolean(busy) },
                      h(Icon, { name: 'team', size: 15 }),
                      busy === 'bind' ? t('binding') : t('bind'))
                  : null,
                h('button', {
                  type: 'button',
                  className: data.can_bind ? 'st-btn st-btn--secondary' : 'st-btn st-btn--primary',
                  onClick: () => { void quickCreateTeam() },
                  disabled: Boolean(busy),
                  title: t('quickCreateTeamHint'),
                }, h(Icon, { name: 'plus', size: 15 }),
                  busy === 'createTeam' ? t('creatingTeam') : t('quickCreateTeam'))))
          } else {
            content = h(React.Fragment, null,
              h('p', { className: 'st-lead' }, canAdopt ? t('notPrimary') : t('readOnly')),
              h('dl', { className: 'st-kv' },
                h('dt', {}, t('primaryPm')),
                h('dd', {}, data.office?.title ?? '-', h('span', { className: 'st-code' }, data.office?.pm_session_id ?? '-')),
                h('dt', {}, t('currentSession')),
                h('dd', {}, h('span', { className: 'st-code' }, data.session_id ?? '-'), h('span', { className: 'st-kv-inline' }, `${t('preset')}: ${data.session_preset ?? '-'}`))),
              canAdopt
                ? h(React.Fragment, null,
                    h('p', { className: 'st-help' }, t('adoptHint')),
                    !adoptConfirm
                      ? h('div', { className: 'st-card-actions' },
                          h('button', { ref: adoptButtonRef, type: 'button', className: 'st-btn st-btn--primary', onClick: () => setAdoptConfirm(true), disabled: Boolean(busy) }, t('adopt')))
                      : h('div', { className: 'st-card-actions' },
                          h('button', { type: 'button', className: 'st-btn st-btn--primary', onClick: () => { void adoptSession() }, disabled: Boolean(busy) }, busy === 'adopt' ? t('adopting') : t('adoptConfirm')),
                          h('button', { ref: adoptCancelRef, type: 'button', className: 'st-btn st-btn--secondary', onClick: () => { restoreAdoptFocusRef.current = true; setAdoptConfirm(false) }, disabled: Boolean(busy) }, t('adoptCancel'))))
                : h('div', { className: 'st-banner st-banner--neutral' },
                    h(Icon, { name: 'shield', size: 15 }),
                    h('span', {}, readOnlyText(false, false))))
          }
          return h('section', { key: 'hq', className: 'st-card' },
            h('div', { className: 'st-card-head' },
              h('h3', { className: 'st-card-title' }, h(Icon, { name: 'shield', size: 16 }), t('hq')),
              h(Badge, { tone: badgeTone }, badgeLabel)),
            content)
        }

        function renderIterationCard() {
          const iteration = data.iteration ?? null
          const state = iteration?.state ?? 'off'
          const stateTone = state === 'active' ? 'accent' : state === 'paused' ? 'warn' : 'neutral'
          const active = iteration?.active ?? null
          const queue = iteration?.queue ?? []
          const rows = []
          if (active) {
            rows.push(h('div', { key: 'current', className: 'st-meta-item' },
              h('span', { className: 'st-meta-label' }, t('iterationCurrent')),
              h('span', { className: 'st-meta-value' }, `${active.label || active.id} · ${active.title} · ${iterationVersionStatusText(active.status, t)}`)))
            rows.push(h('div', { key: 'progress', className: 'st-meta-item' },
              h('span', { className: 'st-meta-label' }, t('iterationProgress')),
              h('span', { className: 'st-meta-value' }, `${active.tickets_delivered}/${active.tickets_total}`)))
            const gateText = !active.gate_task_id
              ? t('iterationGateNone')
              : active.gate_status === 'delivered'
                ? t('iterationStatusReleaseReady')
                : statusLabel(active.gate_status)
            rows.push(h('div', { key: 'gate', className: 'st-meta-item' },
              h('span', { className: 'st-meta-label' }, t('iterationGate')),
              h('span', { className: 'st-meta-value' }, gateText)))
            if (active.release_approval?.state === 'pending') {
              rows.push(h('div', { key: 'approval', className: 'st-meta-item' },
                h('span', { className: 'st-meta-label' }, t('iterationGate')),
                h('span', { className: 'st-meta-value' }, t('iterationAwaitingApproval'))))
            }
          } else {
            rows.push(h('p', { key: 'noPlan', className: 'st-muted' }, t('iterationNoPlan')))
          }
          rows.push(h('div', { key: 'queue', className: 'st-meta-item' },
            h('span', { className: 'st-meta-label' }, t('iterationQueue')),
            h('span', { className: 'st-meta-value' }, queue.length > 0
              ? queue.map(item => `${item.label || item.id} · ${item.title}`).join(' / ')
              : t('iterationNoNext'))))
          if (iteration?.grant) {
            rows.push(h('div', { key: 'budget', className: 'st-meta-item' },
              h('span', { className: 'st-meta-label' }, t('iterationBudget')),
              h('span', { className: 'st-meta-value' }, `${iteration.grant.versions_started}/${iteration.grant.max_versions}`)))
          }
          const controls = isPrimary && iteration && ['active', 'paused'].includes(state)
            ? h('div', { className: 'st-card-actions' },
                h('button', {
                  type: 'button',
                  className: 'st-btn st-btn--secondary st-btn--sm',
                  disabled: Boolean(busy),
                  onClick: () => { void iterationAction(state === 'active' ? 'pause' : 'resume') },
                }, state === 'active' ? t('iterationPause') : t('iterationResume')))
            : null
          return h('section', { key: 'iteration', className: 'st-card' },
            h('div', { className: 'st-card-head' },
              h('h3', { className: 'st-card-title' }, h(Icon, { name: 'activity', size: 16 }), t('iteration')),
              h(Badge, { tone: stateTone, dot: state === 'active' }, iterationStateText(state, t))),
            h('div', { className: 'st-meta-grid' }, ...rows),
            state === 'paused' ? h('p', { className: 'st-muted' }, t('iterationPausedHint')) : null,
            controls)
        }

        function renderOverview() {
          const goal = data.project?.goal ? data.project.goal : t('noGoal')
          const hero = h('section', { key: 'project', className: 'st-card' },
            h('div', { className: 'st-eyebrow' }, t('project')),
            h('h3', { className: 'st-hero-title' }, data.project?.name ?? '-'),
            h('p', { className: `st-hero-goal${data.project?.goal ? '' : ' st-hero-goal--empty'}` }, goal),
            h('div', { className: 'st-hero-workspace' },
              h(Icon, { name: 'folder', size: 14 }),
              h('span', { className: 'st-mono' }, data.workspace ?? '-')))
          const hqCard = renderHqCard()
          const overviewStats = [
            [t('pending'), summary.pending ?? 0, ''],
            [t('active'), (summary.active ?? 0) + (summary.delivering ?? 0), 'accent'],
            [t('readyDelivery'), summary.ready_delivery ?? 0, ''],
            [t('needsHuman'), summary.needs_human ?? 0, 'warn'],
            [t('delivered'), summary.delivered ?? 0, 'success'],
          ]
          const stats = h('section', { key: 'stats', className: 'st-card' },
            h('div', { className: 'st-card-head' },
              h('h3', { className: 'st-card-title' }, h(Icon, { name: 'list', size: 16 }), t('ticketStatusSummary'))),
            h('div', { className: 'st-stat-grid st-overview-stats' },
              ...overviewStats.map(([label, value, tone]) => statTile(label, value, Number(value) > 0 ? tone : '', label))))
          const focusPool = tasks.filter((task) => !['delivered', 'cancelled'].includes(task.status) && task.status !== 'pending')
          const focusSource = focusPool.length > 0 ? focusPool : tasks.filter((task) => task.status === 'pending')
          const focusTasks = focusSource.slice()
            .sort((a, b) => focusRank(a) - focusRank(b) || String(b.updated_at ?? '').localeCompare(String(a.updated_at ?? '')))
            .slice(0, 3)
          const focusCard = h('section', { key: 'focus', className: 'st-card' },
            h('div', { className: 'st-card-head' },
              h('h3', { className: 'st-card-title' }, h(Icon, { name: 'activity', size: 16 }), t('focus'))),
            focusTasks.length === 0
              ? h('p', { className: 'st-muted' }, t('noFocus'))
              : h('div', { className: 'st-focus-list' }, ...focusTasks.map(renderTaskFocusItem)))
          return [hero, hqCard, renderIterationCard(), stats, focusCard]
        }

        function findCatalogModel(provider, modelId, catalog) {
          if (!provider || !modelId || !catalog) return null
          for (const group of catalog.groups ?? []) {
            if (group.id !== provider) continue
            for (const model of group.models ?? []) {
              if (model.id === modelId) return { group, model }
            }
          }
          return null
        }

        async function refreshModelCatalog() {
          const service = ctx.get('modelDirectories')
          if (!service || typeof service.refreshCatalog !== 'function' || !service.catalogState) {
            setModelCatalog({ value: null, status: 'error', error: t('modelsUnavailable') })
            return
          }
          try {
            await service.refreshCatalog()
            const snapshot = service.catalogState.getSnapshot()
            setModelCatalog({
              value: snapshot?.value ?? null,
              status: snapshot?.status ?? 'idle',
              error: snapshot?.error ?? null,
            })
          } catch (err) {
            const snapshot = service.catalogState.getSnapshot?.()
            setModelCatalog({
              value: snapshot?.value ?? null,
              status: 'error',
              error: err instanceof Error ? err.message : String(err),
            })
          }
        }

        function renderModelFieldsFor(draft, updateDraft, idPrefix) {
          const catalog = modelCatalog.value
          const groups = catalog?.groups ?? []
          const failures = catalog?.failures ?? []
          const status = modelCatalog.status
          const currentFound = findCatalogModel(draft.provider, draft.modelId, catalog)
          const routeValue = currentFound
            ? `${draft.provider}\u0000${draft.modelId}`
            : (draft.provider || draft.modelId ? '__current' : '')
          const modelOptions = [h('option', { key: '__placeholder', value: '', disabled: true }, t('chooseModel'))]
          if ((draft.provider || draft.modelId) && !currentFound) {
            const currentModelLabel = status === 'ready' ? t('modelCurrentUnavailable') : t('currentConfigPending')
            modelOptions.push(h('option', { key: '__current', value: '__current', disabled: true },
              `${draft.provider || '?'} / ${draft.modelId || '?'} · ${currentModelLabel}`))
          }
          for (const group of groups) {
            const options = (group.models ?? []).map((model) => {
              const label = model.name && model.name !== model.id ? `${model.name} (${model.id})` : (model.name || model.id)
              return h('option', { key: `${group.id}\u0000${model.id}`, value: `${group.id}\u0000${model.id}` }, label)
            })
            if (options.length > 0) {
              const groupLabel = group.name && group.name !== group.id ? `${group.name} (${group.id})` : (group.name || group.id)
              modelOptions.push(h('optgroup', { key: group.id, label: groupLabel }, ...options))
            }
          }
          const fields = [h('div', { key: 'model', className: 'st-field st-field--full' },
            h('label', { className: 'st-label', htmlFor: `${idPrefix}-model-route` }, t('model')),
            h('div', { className: 'st-model-picker-row' },
              h('select', {
                id: `${idPrefix}-model-route`,
                className: 'st-input st-select',
                value: routeValue,
                disabled: groups.length === 0,
                onChange: (event) => {
                  const value = event.target.value
                  if (!value || value === '__current') return
                  const separator = value.indexOf('\u0000')
                  if (separator <= 0) return
                  const provider = value.slice(0, separator)
                  const modelId = value.slice(separator + 1)
                  const found = findCatalogModel(provider, modelId, modelCatalog.value)
                  updateDraft((previous) => ({
                    ...previous,
                    provider,
                    modelId,
                    effort: found?.model?.reasoning?.defaultEffort ?? '',
                  }))
                },
              }, ...modelOptions),
              h('button', {
                type: 'button',
                className: 'st-btn st-btn--secondary st-btn--sm',
                onClick: () => { void refreshModelCatalog() },
                disabled: status === 'loading',
              }, h(Icon, { name: 'refresh', size: 14 }), status === 'loading' ? t('refreshing') : t('modelsRefresh'))))]
          const selectedFound = findCatalogModel(draft.provider, draft.modelId, catalog)
          const efforts = selectedFound?.model?.reasoning?.efforts ?? []
          if (efforts.length > 0 || draft.effort) {
            const effortListed = !draft.effort || efforts.some((effort) => effort.id === draft.effort)
            const effortOptions = [h('option', { key: '__default', value: '' }, t('effortDefault'))]
            if (draft.effort && !effortListed) {
              const currentEffortLabel = status === 'ready' && selectedFound
                ? t('effortCurrentUnavailable')
                : t('currentConfigPending')
              effortOptions.push(h('option', { key: '__current_effort', value: '__current_effort', disabled: true },
                `${draft.effort} · ${currentEffortLabel}`))
            }
            for (const effort of efforts) {
              effortOptions.push(h('option', { key: effort.id, value: effort.id }, effort.name || effort.id))
            }
            fields.push(h('div', { key: 'effort', className: 'st-field st-field--full' },
              h('label', { className: 'st-label', htmlFor: `${idPrefix}-model-effort` }, t('effort')),
              h('select', {
                id: `${idPrefix}-model-effort`,
                className: 'st-input st-select',
                value: draft.effort && !effortListed ? '__current_effort' : draft.effort,
                onChange: (event) => {
                  const value = event.target.value
                  if (value === '__current_effort') return
                  updateDraft((previous) => ({ ...previous, effort: value }))
                },
              }, ...effortOptions)))
          }
          if (status === 'loading' || (status === 'idle' && !catalog)) {
            fields.push(h('div', { key: 'models-loading', className: 'st-banner st-banner--neutral', role: 'status' },
              h(Icon, { name: 'refresh', size: 15 }),
              h('span', {}, t('modelsLoading'))))
          }
          if (status === 'error') {
            fields.push(h('div', { key: 'models-error', className: 'st-alert', role: 'alert' },
              h(Icon, { name: 'alert', size: 16 }),
              h('span', {}, modelCatalog.error || t('modelsUnavailable'))))
          }
          if (failures.length > 0) {
            fields.push(h('div', { key: 'models-failures', className: 'st-banner st-banner--warn', role: 'status' },
              h(Icon, { name: 'alert', size: 15 }),
              h('span', {}, `${t('modelsPartialFailed')} ${failures.map((failure) => failure.name || failure.id).join(', ')}`)))
          }
          if (status === 'ready' && groups.length === 0) {
            fields.push(h('div', { key: 'models-empty', className: 'st-banner st-banner--warn', role: 'status' },
              h(Icon, { name: 'alert', size: 15 }),
              h('span', {}, t('modelsEmpty'))))
          }
          return fields
        }

        function renderModelFields() {
          return renderModelFieldsFor(form, (updater) => {
            setForm(updater)
            setFormError('')
          }, uid)
        }

        function toggleFormRole(roleId) {
          setForm((previous) => ({
            ...previous,
            roles: previous.roles.includes(roleId)
              ? previous.roles.filter(id => id !== roleId)
              : [...previous.roles, roleId],
          }))
          setFormError('')
        }

        function renderRoleForm() {
          const editingEmployee = editingEmployeeUid ? (data?.employees ?? []).find(employee => employee.uid === editingEmployeeUid) : null
          const isPrimaryPm = Boolean(editingEmployee?.is_primary_pm)
          const hasPmRole = form.roles.includes('pm')
          const modelFields = form.inherit ? null : renderModelFields()
          const wakeRow = form.wakeEnabled && !hasPmRole
            ? h('label', { className: 'st-field st-field--inline' },
                h('span', { className: 'st-label' }, t('roleWakeEvery')),
                h('input', { type: 'number', min: 5, max: 1440, step: 1, className: 'st-input st-input--short', value: form.wakeMinutes, onChange: (event) => changeField('wakeMinutes', event.target.value) }),
                h('span', { className: 'st-help' }, t('roleWakeEveryUnit')))
            : h('span', { className: 'st-help' }, hasPmRole ? t('roleWakePm') : t('roleWakeHelp'))
          const rolePicker = h('div', { className: 'st-field st-field--full' },
            h('span', { className: 'st-label' }, t('employeeRoles')),
            h('div', { className: 'st-check-row', role: 'group', 'aria-label': t('employeeRoles') },
              ...(data?.roles ?? []).map(role => h('label', { key: role.role, className: 'st-check' },
                h('input', {
                  type: 'checkbox',
                  checked: form.roles.includes(role.role),
                  onChange: () => toggleFormRole(role.role),
                }),
                h('span', {}, `${role.name} (${role.role})`)))),
            h('span', { className: 'st-help' }, t('employeeRolesHelp')))
          const wakeField = h('div', { className: 'st-field st-field--full' },
            h('div', { className: 'st-check-row' },
              h('label', { className: 'st-check' },
                h('input', { type: 'checkbox', checked: Boolean(form.inherit), onChange: (event) => changeField('inherit', event.target.checked) }),
                h('span', {}, t('inheritModel'))),
              h('label', { className: 'st-check' },
                h('input', { type: 'checkbox', checked: Boolean(form.wakeEnabled), disabled: hasPmRole, onChange: (event) => changeField('wakeEnabled', event.target.checked) }),
                h('span', {}, t('roleWakeEnabled'))),
              h('label', { className: 'st-check' },
                h('input', { type: 'checkbox', checked: Boolean(form.dispatchViaChat), disabled: hasPmRole, onChange: (event) => changeField('dispatchViaChat', event.target.checked) }),
                h('span', {}, t('roleDispatchViaChat')))),
            h('p', { className: 'st-help' }, t('roleDispatchHelp')),
            h('div', { className: 'st-wake-row' }, wakeRow))
          return h('section', { key: 'employee-form', className: 'st-form-card', 'aria-label': editingEmployeeUid ? t('editEmployeeTitle') : t('newEmployeeTitle') },
            h('div', { className: 'st-form-head' },
              h('h3', { className: 'st-form-title' }, editingEmployeeUid ? `${t('editEmployeeTitle')} · ${form.name || editingEmployeeUid}` : t('newEmployeeTitle'))),
            h('div', { className: 'st-form-grid' },
              h('label', { className: 'st-field' },
                h('span', { className: 'st-label' }, t('employeeUid')),
                h('input', { type: 'text', className: 'st-input', value: editingEmployeeUid ?? '', readOnly: true, placeholder: t('employeeUidAuto') }),
                h('span', { className: 'st-help' }, t('employeeUidHelp'))),
              h('label', { className: 'st-field' },
                h('span', { className: 'st-label' }, t('name')),
                h('input', { ref: formFirstInputRef, type: 'text', className: 'st-input', value: form.name, maxLength: 40, onChange: (event) => changeField('name', event.target.value) }),
                h('span', { className: 'st-help' }, t('employeeNameHelp'))),
              h('label', { className: 'st-field st-field--inline' },
                h('span', { className: 'st-label' }, t('employeeEnabled')),
                h('div', { className: 'st-check-row' },
                  h('label', { className: `st-check${isPrimaryPm ? ' st-check--disabled' : ''}` },
                    h('input', { type: 'checkbox', checked: Boolean(form.enabled), disabled: isPrimaryPm, onChange: (event) => changeField('enabled', event.target.checked) }),
                    h('span', {}, t('employeeEnabledHelp')))),
                isPrimaryPm ? h('span', { className: 'st-help' }, t('employeePrimaryPmHelp')) : null),
              rolePicker,
              h('label', { className: 'st-field st-field--full' },
                h('span', { className: 'st-label' }, t('charter')),
                h('textarea', { className: 'st-input', value: form.charter, onChange: (event) => changeField('charter', event.target.value) })),
              wakeField,
              modelFields),
            !form.inherit ? h('p', { className: 'st-help' }, t('saveHint')) : null,
            formError ? h('div', { ref: formErrorRef, tabIndex: -1, className: 'st-alert', role: 'alert' },
              h(Icon, { name: 'alert', size: 16 }),
              h('span', {}, formError)) : null,
            h('div', { className: 'st-form-actions' },
              h('button', { type: 'button', className: 'st-btn st-btn--primary', onClick: () => { void saveEmployee() }, disabled: Boolean(busy) }, busy === 'saveEmployee' ? t('saving') : t('save')),
              h('button', { type: 'button', className: 'st-btn st-btn--secondary', onClick: cancelEditing, disabled: Boolean(busy) }, t('cancel'))))
        }

        async function openRoleChat(employeeOrUid) {
          const employee = typeof employeeOrUid === 'string'
            ? ((data?.employees ?? []).find((candidate) => candidate.uid === employeeOrUid) ?? { uid: employeeOrUid })
            : employeeOrUid
          if (!sessionId || busy || !employee || employee.is_primary_pm || employee.enabled === false) return
          setBusy('roleChat')
          setError('')
          setNotice('')
          try {
            const outcome = await openEmployeeChatSession({ sessionId, employeeUid: employee.uid, t })
            if (outcome.status === 'working') {
              setRoleChatGate({ key: `${employee.uid}:${Date.now()}`, uid: employee.uid, lookup: outcome.lookup })
            }
          } catch (err) {
            if (currentSessionRef.current === sessionId) {
              setError(`${t('roleChatOpenFailed')} ${err instanceof Error ? err.message : String(err)}`)
            }
          } finally {
            if (currentSessionRef.current === sessionId) setBusy('')
          }
        }

        async function resetRoleContext(targetEmployeeUid = null) {
          const workspaceUi = ctx.get('uiWorkspace')
          const employeeUid = targetEmployeeUid || data?.employee_chat?.employee_uid
          if (!employeeUid || busy) return
          if (!workspaceUi || typeof workspaceUi.openSession !== 'function') {
            setError(`${t('roleResetFailed')} ${t('roleChatUiUnavailable')}`)
            return
          }
          setBusy('roleReset')
          setError('')
          setNotice('')
          try {
            const result = await call('resetEmployeeChat', { employee_uid: employeeUid, sessionId, confirm: true })
            if (currentSessionRef.current === sessionId) setRoleResetConfirm(null)
            pendingResetNoticeRef.current = result?.archived === false
              ? t('roleResetArchiveFailed')
              : t('roleResetDone')
            const sessionsUi = ctx.get('sessions')
            if (sessionsUi && typeof sessionsUi.refresh === 'function') {
              try {
                await sessionsUi.refresh()
              } catch {
                // The Host's session-added event also catalogues the new session; opening still follows.
              }
            }
            workspaceUi.openSession(result.chat.session_id)
          } catch (err) {
            if (currentSessionRef.current === sessionId) {
              setError(`${t('roleResetFailed')} ${err instanceof Error ? err.message : String(err)}`)
            }
          } finally {
            if (currentSessionRef.current === sessionId) setBusy('')
          }
        }

        async function leaveRoleChatMessage(content) {
          const gate = roleChatGate
          if (!gate) return
          await call('leaveEmployeeMessage', {
            workspace_id: gate.lookup?.workspace_id,
            employee_uid: gate.uid,
            content,
          })
        }

        async function forceRoleChatMeeting() {
          const gate = roleChatGate
          if (!gate) return
          await call('forceEmployeeMeeting', {
            workspace_id: gate.lookup?.workspace_id,
            employee_uid: gate.uid,
            confirm: true,
          })
          setRoleChatGate(null)
          setNotice(t('roleForceStarted'))
          await openRoleChat(gate.uid)
        }

        function employeeMemoryStat(uid) {
          return (data?.memory ?? []).find((item) => item.employee_uid === uid) ?? null
        }

        function renderRoleRow(employee, groupRoleId = '') {
          const activity = employee.activity ?? {}
          const memoryStat = employeeMemoryStat(employee.uid)
          const modelNode = employee.model
            ? h('span', { className: 'st-model-value' },
                h('span', { className: 'st-code' }, employee.model.provider),
                ' / ',
                h('span', { className: 'st-code' }, employee.model.model),
                employee.model.reasoning_effort ? h(Badge, { tone: 'neutral' }, employee.model.reasoning_effort) : null)
            : h('span', { className: 'st-model-value st-model-value--muted' }, t('modelInherited'))
          return h('div', { key: `${groupRoleId}:${employee.uid}`, className: 'st-role-row' },
            h('div', { className: `st-role-avatar${employee.is_primary_pm ? ' st-role-avatar--lead' : ''}`, 'aria-hidden': true }, initialFor(employee.name, employee.uid)),
            h('div', { className: 'st-role-main' },
              h('div', { className: 'st-role-name' },
                h('span', {}, employee.name),
                h('span', { className: 'st-id' }, employee.uid),
                employee.is_primary_pm ? h(Badge, { tone: 'accent' }, t('pmRole')) : null,
                employee.enabled === false ? h(Badge, { tone: 'neutral' }, t('employeeDisabled')) : null),
              h('div', { className: 'st-role-meta' },
                h(Badge, { tone: activityTone(activity), dot: true }, activityLabel(activity)),
                h('span', {}, `${activity.open_task_count ?? 0} ${t('openTaskCount')}`),
                h('span', { className: 'st-role-flag' }, (employee.role_names ?? []).join(' / ') || t('employeeNoRoles')),
                employee.wake?.enabled ? h(Badge, { tone: 'accent' }, t('autonomousBadge')) : null,
              employee.dispatch_via_chat ? h(Badge, { tone: 'accent' }, t('roleDispatchBadge')) : null,
                memoryStat?.needs_compaction ? h(Badge, { tone: 'warn' }, t('memoryNeedsCompaction')) : null),
              roleStatsLine(employee, t)),
            h('div', { className: 'st-role-model' },
              h('span', { className: 'st-mini-label' }, t('model')),
              modelNode),
            h('div', { className: 'st-role-actions' },
              h('button', { ref: (node) => { employeeDetailButtonRefs.current[employee.uid] = node }, type: 'button', className: 'st-btn st-btn--secondary st-btn--sm', 'aria-label': `${t('viewDetails')}: ${employeeDisplayName(employee)}`, onClick: () => openRoleDetail(employee), disabled: Boolean(busy) || editing || Boolean(roleEditing) || Boolean(deleteConfirmRole) }, t('viewDetails')),
              !employee.is_primary_pm && employee.enabled !== false
                ? h('button', { type: 'button', className: 'st-btn st-btn--secondary st-btn--sm', 'aria-label': `${t('roleChat')}: ${employeeDisplayName(employee)}`, onClick: () => { void openRoleChat(employee) }, disabled: Boolean(busy) || editing || Boolean(roleEditing) || Boolean(deleteConfirmRole) }, busy === 'roleChat' ? t('roleChatOpening') : t('roleChat'))
                : null,
              canWrite
                ? h('button', { type: 'button', className: 'st-btn st-btn--ghost st-btn--sm', 'aria-label': `${t('edit')}: ${employeeDisplayName(employee)}`, onClick: () => beginEdit(employee), disabled: Boolean(busy) || editing || Boolean(roleEditing) || Boolean(deleteConfirmRole) }, t('edit'))
                : null))
        }

        function renderTeam() {
          const children = []
          const employees = [...(data?.employees ?? [])].sort((left, right) => left.uid.localeCompare(right.uid))
          if (!canWrite) {
            children.push(banner('neutral', 'shield', readOnlyText(canAdopt, true), 'readonly'))
          }
          children.push(h('div', { key: 'head', className: 'st-section-head' },
            h('div', {},
              h('h3', { className: 'st-section-title' }, h(Icon, { name: 'team', size: 16 }), t('tabTeam')),
              h('p', { className: 'st-section-desc' }, t('teamIntro'))),
            canWrite
              ? h('button', { type: 'button', className: 'st-btn st-btn--primary st-btn--sm', onClick: beginNew, disabled: Boolean(busy) || editing || Boolean(roleEditing) || Boolean(deleteConfirmRole) },
                  h(Icon, { name: 'plus', size: 14 }),
                  t('addEmployee'))
              : null))
          if (editing) children.push(renderRoleForm())
          if (employees.length === 0) {
            children.push(h('div', { key: 'empty-employees' }, emptyState({ icon: 'team', title: t('noEmployees') })))
          } else {
            children.push(h('section', { key: 'employee-roster', className: 'st-card' },
              h('div', { className: 'st-card-head' },
                h('h3', { className: 'st-card-title' }, h(Icon, { name: 'team', size: 16 }), t('tabTeam')),
                h('span', { className: 'st-muted' }, `${employees.length} ${t('employeeCount')}`)),
              h('div', { className: 'st-role-list' }, ...employees.map(employee => renderRoleRow(employee, 'roster')))))
          }
          children.push(h('p', { key: 'save-hint', className: 'st-help' }, t('employeeRosterHint')))
          return children
        }

        function renderRoles() {
          const children = []
          const roles = data?.roles ?? []
          if (!canWrite) {
            children.push(banner('neutral', 'shield', readOnlyText(canAdopt, true), 'readonly'))
          }
          children.push(h('div', { key: 'roles-head', className: 'st-section-head' },
            h('div', {},
              h('h3', { className: 'st-section-title' }, h(Icon, { name: 'shield', size: 16 }), t('roleManageTitle')),
              h('p', { className: 'st-section-desc' }, t('roleManageHint'))),
            canWrite
              ? h('button', { type: 'button', className: 'st-btn st-btn--secondary st-btn--sm', onClick: beginNewRole, disabled: Boolean(busy) || editing || Boolean(roleEditing) || Boolean(deleteConfirmRole) },
                  h(Icon, { name: 'plus', size: 14 }),
                  t('addRole'))
              : null))
          if (defaultSteps.length > 0) {
            children.push(h('div', { key: 'flow', className: 'st-flow' },
              h('span', { className: 'st-flow-label' }, t('defaultFlow')),
              ...defaultSteps.flatMap((step, index) => [
                index > 0 ? h('span', { key: `arrow-${index}`, className: 'st-flow-arrow', 'aria-hidden': true }, '→') : null,
                h('span', { key: `step-${index}-${step}`, className: 'st-flow-chip' }, displayName(step)),
              ]).filter(Boolean)))
          }
          children.push(h('section', { key: 'role-management', className: 'st-card' },
            roleEditing ? renderRoleManageForm() : null,
            deleteConfirmRole ? renderRoleDeleteConfirm() : null,
            roles.length > 0
              ? h('div', { className: 'st-role-list' },
                  ...roles.map(role =>
                    h('div', { key: `role-manage-${role.role}`, className: 'st-role-row' },
                      h('div', { className: 'st-role-main' },
                        h('div', { className: 'st-role-name' },
                          h('span', {}, role.name),
                          h('span', { className: 'st-id' }, role.role),
                          h(Badge, { tone: role.assignable ? 'success' : 'neutral' }, role.assignable ? t('assignableShort') : t('nonAssignableShort'))),
                        h('div', { className: 'st-role-meta' },
                          h('span', {}, `${(role.employee_uids ?? []).length} ${t('employeeCount')}`))),
                      canWrite
                        ? h('div', { className: 'st-role-actions' },
                            h('button', { type: 'button', className: 'st-btn st-btn--secondary st-btn--sm', onClick: () => beginEditRole(role), disabled: Boolean(busy) || editing || Boolean(roleEditing) || Boolean(deleteConfirmRole) }, t('edit')),
                            role.role !== 'pm'
                              ? h('button', { type: 'button', className: 'st-btn st-btn--danger-ghost st-btn--sm', onClick: () => { setRoleEditing(null); setRoleFormError(''); setDeleteConfirmRole(role.role); setDeleteError('') }, disabled: Boolean(busy) || editing || Boolean(roleEditing) || Boolean(deleteConfirmRole) }, t('deleteRole'))
                              : null)
                        : null)))
              : h('p', { className: 'st-muted' }, t('noRoles'))))
          return children
        }

        function renderWatch() {
          const hasTick = Boolean(tick || live)
          const canPause = Boolean(live && live.status !== 'paused')
          const children = []
          if (!canWrite) children.push(banner('neutral', 'shield', readOnlyText(canAdopt, true), 'readonly'))
          children.push(h('section', { key: 'watch', className: 'st-card st-tick-card' },
            h('div', { className: 'st-card-head' },
              h('h3', { ref: tickTitleRef, tabIndex: -1, className: 'st-card-title' }, h(Icon, { name: 'clock', size: 16 }), t('tick')),
              h(Badge, { tone: tickTone, dot: true }, tickLabel)),
            hasTick
              ? (tickSeconds || live?.next_occurrence || live?.title
                  ? h('div', { className: 'st-meta-grid' },
                      tickSeconds ? metaItem(t('tickInterval'), `${Math.round(tickSeconds / 60)} ${t('tickUnit')}`) : null,
                      live?.next_occurrence ? metaItem(t('tickNext'), nextRunLabel(live.next_occurrence)) : null,
                      live?.title ? metaItem(t('tickSchedule'), live.title) : null)
                  : h('p', { className: 'st-muted' }, t('tickUnknown')))
              : h('p', { className: 'st-muted' }, t('tickNone')),
            h('p', { className: 'st-help st-tick-hint' }, t('tickHint')),
            data.schedule_available === false
              ? h('div', { className: 'st-banner st-banner--warn', role: 'status' },
                  h(Icon, { name: 'alert', size: 15 }),
                  h('span', {}, t('tickUnavailable')))
              : data.tick_error
                ? h('div', { className: 'st-banner st-banner--warn', role: 'status' },
                    h(Icon, { name: 'alert', size: 15 }),
                    h('span', {}, data.tick_error))
                : null,
            canWrite && data.schedule_available !== false
              ? h('div', { className: 'st-tick-controls' },
                  h('label', { className: 'st-tick-field' },
                    h('span', { className: 'st-label' }, t('tickEvery')),
                    h('span', { className: 'st-input-wrap' },
                      h('input', { type: 'number', min: 1, max: 10080, className: 'st-input st-input--minutes', value: minutes, onChange: (event) => { setMinutes(event.target.value); setError('') } }),
                      h('span', { className: 'st-input-suffix' }, t('tickUnit')))),
                  h('div', { className: 'st-tick-actions' },
                    h('button', { type: 'button', className: 'st-btn st-btn--primary', onClick: () => { void tickAction('ensure') }, disabled: Boolean(busy) }, busy === 'tick:ensure' ? t('applying') : tickPrimaryLabel),
                    h('button', { type: 'button', className: 'st-btn st-btn--secondary', onClick: () => { void tickAction('pause') }, disabled: Boolean(busy) || !canPause }, busy === 'tick:pause' ? t('applying') : t('tickPause')),
                    h('button', { type: 'button', className: 'st-btn st-btn--danger-ghost', onClick: () => { void tickAction('disable') }, disabled: Boolean(busy) || !hasTick }, busy === 'tick:disable' ? t('removing') : t('tickDisable'))))
              : null))
          return children
        }

        function renderVersions() {
          const iteration = data?.iteration ?? {}
          const state = iteration.state ?? 'off'
          const stateTone = state === 'active' ? 'success' : state === 'paused' ? 'warn' : 'neutral'
          const active = iteration.active ?? null
          const versionSummaries = Array.isArray(versionsData?.versions) ? versionsData.versions : []
          const approvalState = active?.release_approval?.state ?? null
          const assignableRoles = (data?.roles ?? []).filter(role => role.assignable !== false && role.role !== 'pm')
          const defaultSteps = versionDefaultSteps()
          const selectedVersion = selectedVersionId
            ? versionSummaries.find(version => version.id === selectedVersionId) ?? null
            : null
          const versionStatusTone = (status) => status === 'released'
            ? 'success'
            : status === 'release_ready'
              ? 'warn'
              : ['active', 'verifying'].includes(status) ? 'accent' : 'neutral'
          const versionApprovalInfo = (version) => {
            const requiresApproval = version.policy?.release_approval === 'human'
            const approval = version.release_approval?.state ?? (requiresApproval ? 'not_requested' : 'not_required')
            return {
              requiresApproval,
              approval,
              text: requiresApproval ? versionApprovalText(approval, t) : t('versionApprovalNotRequired'),
            }
          }
          const cell = (label, content) => h('div', { className: 'st-version-cell' },
            h('span', { className: 'st-version-cell-label' }, label),
            content)
          const field = (label, control, full = false) => h('div', { className: `st-field${full ? ' st-field--full' : ''}` },
            h('span', { className: 'st-label' }, label),
            control)
          const textInput = (value, placeholder, onChange, extra = {}) => h('input', {
            className: 'st-input',
            type: 'text',
            value,
            placeholder,
            onChange: event => onChange(event.target.value),
            ...extra,
          })
          const textArea = (value, placeholder, onChange, rows = 3) => h('textarea', {
            className: 'st-input',
            rows,
            value,
            placeholder,
            onChange: event => onChange(event.target.value),
          })
          const prioritySelect = (value, onChange) => h('select', {
            className: 'st-input st-select',
            value,
            onChange: event => onChange(event.target.value),
          }, ...['high', 'normal', 'low'].map(priority => h('option', { key: priority, value: priority }, priorityLabel(priority))))
          const stepsEditor = (steps, onToggle) => h('div', { className: 'st-version-steps-editor' },
            h('div', { className: 'st-version-role-flow' },
              steps.length === 0
                ? h('span', { className: 'st-muted' }, t('versionItemStepsEmpty'))
                : steps.flatMap((roleId, index) => [
                    index > 0 ? h('span', { key: `arrow-${index}-${roleId}`, className: 'st-version-role-arrow' }, '→') : null,
                    h('span', { key: `step-${index}-${roleId}`, className: 'st-version-role-chip' }, `${index + 1}. ${versionRoleName(roleId)}`),
                  ])),
            h('div', { className: 'st-check-row' },
              ...assignableRoles.map(role => h('label', { key: role.role, className: 'st-check' },
                h('input', {
                  type: 'checkbox',
                  checked: steps.includes(role.role),
                  onChange: () => onToggle(role.role),
                }),
                h('span', {}, roleDisplayName(role))))),
            h('p', { className: 'st-help' }, t('versionItemStepsHint')))
          const statusRows = [
            metaItem(t('iteration'), iterationStateText(state, t)),
            metaItem(t('iterationCurrent'), active
              ? `${active.label || active.id} · ${active.title} · ${iterationVersionStatusText(active.status, t)}`
              : t('iterationNoPlan')),
            metaItem(t('versionProgressLabel'), active
              ? `${active.tickets_delivered ?? 0} / ${active.tickets_total ?? 0}`
              : '-'),
            metaItem(t('versionGate'), active?.gate_status ? statusLabel(active.gate_status) : t('iterationGateNone')),
          ]
          if (active && approvalState) statusRows.push(metaItem(t('versionApproval'), versionApprovalText(approvalState, t)))
          if (iteration.grant) statusRows.push(metaItem(t('iterationBudget'), `${iteration.grant.versions_started}/${iteration.grant.max_versions}`))
          const headerActions = []
          if (isPrimary && canWrite && data?.initialized) {
            headerActions.push(h('button', {
              key: 'version-create',
              type: 'button',
              className: 'st-btn st-btn--primary st-btn--sm',
              disabled: Boolean(busy) || Boolean(versionsBusy) || versionsLoading || versionsData === null,
              onClick: openVersionCreate,
            }, h(Icon, { name: 'plus', size: 14 }), t('versionPlanCreate')))
          }
          if (isPrimary && ['active', 'paused'].includes(state)) {
            headerActions.push(h('button', {
              key: 'iteration-toggle',
              type: 'button',
              className: 'st-btn st-btn--secondary st-btn--sm',
              disabled: Boolean(busy) || Boolean(versionsBusy),
              onClick: () => { void iterationAction(state === 'active' ? 'pause' : 'resume') },
            }, state === 'active' ? t('iterationPause') : t('iterationResume')))
          }
          headerActions.push(h('button', {
            key: 'versions-refresh',
            type: 'button',
            className: 'st-btn st-btn--ghost st-btn--sm',
            disabled: versionsLoading,
            onClick: () => { void loadVersions() },
          }, h(Icon, { name: 'refresh', size: 14 }), versionsLoading ? t('refreshing') : t('versionsRefresh')))
          const items = [
            h('section', { key: 'versions-summary', className: 'st-card' },
              h('div', { className: 'st-card-head' },
                h('h3', { className: 'st-card-title' }, h(Icon, { name: 'activity', size: 16 }), t('versionsTitle')),
                h(Badge, { tone: stateTone, dot: state === 'active' }, iterationStateText(state, t))),
              h('p', { className: 'st-muted' }, t('versionsIntro')),
              h('div', { className: 'st-meta-grid' }, ...statusRows),
              state === 'paused' ? h('p', { className: 'st-muted' }, t('iterationPausedHint')) : null,
              h('div', { className: 'st-card-actions' }, ...headerActions)),
          ]
          if (versionsNotice) items.push(h('p', { key: 'versions-notice', className: 'st-muted', role: 'status' }, versionsNotice))
          if (versionsError) items.push(banner('warn', 'alert', versionsError, 'versions-error'))
          if (versionsData === null) {
            if (!versionsError) {
              items.push(h('div', { key: 'versions-loading', className: 'st-loader', role: 'status' },
                h('span', { className: 'st-spinner', 'aria-hidden': true }),
                h('span', {}, t('versionsLoading'))))
            }
          } else {
            if (versionPlanCreating) {
              items.push(h('section', { key: 'version-create-form', className: 'st-form-card' },
                h('div', { className: 'st-form-head' },
                  h('h3', { className: 'st-form-title' }, t('versionPlanCreateTitle')),
                  h('button', {
                    type: 'button',
                    className: 'st-btn st-btn--ghost st-btn--sm',
                    disabled: Boolean(versionsBusy),
                    onClick: () => setVersionPlanCreating(false),
                  }, t('versionPlanCancel'))),
                h('div', { className: 'st-form-grid' },
                  field(t('versionPlanLabel'), textInput(versionPlanForm.label, t('versionPlanLabelPlaceholder'), value => setVersionPlanForm(previous => ({ ...previous, label: value })), { maxLength: 80 })),
                  field(t('versionPlanTitleLabel'), textInput(versionPlanForm.title, t('versionPlanTitlePlaceholder'), value => setVersionPlanForm(previous => ({ ...previous, title: value })), { maxLength: 300 })),
                  field(t('versionTarget'), h('input', {
                    className: 'st-input',
                    type: 'date',
                    value: versionPlanForm.target_at,
                    onChange: event => setVersionPlanForm(previous => ({ ...previous, target_at: event.target.value })),
                  })),
                  field(t('versionPlanObjective'), textArea(versionPlanForm.objective, t('versionPlanObjectivePlaceholder'), value => setVersionPlanForm(previous => ({ ...previous, objective: value })), 2), true),
                  field(t('versionPlanCriteria'), textArea(versionPlanForm.release_criteria, t('versionPlanCriteriaPlaceholder'), value => setVersionPlanForm(previous => ({ ...previous, release_criteria: value })), 2), true)),
                h('div', { className: 'st-form-actions' },
                  h('button', {
                    type: 'button',
                    className: 'st-btn st-btn--secondary st-btn--sm',
                    disabled: Boolean(versionsBusy),
                    onClick: () => setVersionPlanCreating(false),
                  }, t('versionPlanCancel')),
                  h('button', {
                    type: 'button',
                    className: 'st-btn st-btn--primary st-btn--sm',
                    disabled: Boolean(versionsBusy),
                    onClick: () => { void createVersionPlan() },
                  }, versionsBusy === 'create' ? t('versionPlanSaving') : t('versionPlanCreate')))))
            }
            if (versionSummaries.length === 0) {
              items.push(h('div', { key: 'versions-empty' },
                emptyState({ icon: 'activity', title: t('versionsEmpty'), text: t('versionsEmptyHint') })))
            } else {
              const versionRowButtons = versionSummaries.map(version => {
                    const progress = version.progress ?? {}
                    const approvalInfo = versionApprovalInfo(version)
                    return h('button', {
                      key: version.id,
                      type: 'button',
                      className: `st-version-row${version.id === selectedVersionId ? ' is-selected' : ''}`,
                      'aria-pressed': version.id === selectedVersionId,
                      'aria-expanded': version.id === selectedVersionId ? versionExpanded : false,
                      onClick: () => {
                        if (version.id === selectedVersionId) {
                          setVersionExpanded(previous => !previous)
                        } else {
                          setSelectedVersionId(version.id)
                          setVersionExpanded(true)
                        }
                        setVersionPlanCreating(false)
                        setVersionPlanEditingId(null)
                        setVersionTicketPickerOpen(false)
                        setVersionTicketPickerIds([])
                        setVersionConfirm(null)
                        setVersionsError('')
                        setVersionsNotice('')
                      },
                    },
                      h('span', { className: 'st-version-row-main' },
                        h('span', { className: 'st-version-caret', 'aria-hidden': true }, version.id === selectedVersionId && versionExpanded ? '▾' : '▸'),
                        h('span', { className: 'st-id' }, version.id),
                        h('span', { className: 'st-version-row-title' }, version.label ? `${version.label} · ${version.title}` : version.title)),
                      cell(t('versionStatusColumn'), h(Badge, { tone: versionStatusTone(version.status) }, iterationVersionStatusText(version.status, t))),
                      cell(t('versionTargetColumn'), version.target_at ? dateLabel(version.target_at) : t('versionNoTarget')),
                      cell(t('versionProgressColumn'), `${progress.tickets_delivered ?? 0} / ${progress.tickets_total ?? 0}`),
                      cell(t('versionApprovalColumn'), approvalInfo.text))
                  })
              let versionDetailCard = null
              if (selectedVersion && versionExpanded) {
                const version = selectedVersion
                const progress = version.progress ?? {}
                const isPlanned = version.status === 'planned'
                const isEditable = !['released', 'cancelled'].includes(version.status)
                const canManage = isPrimary && canWrite && isEditable
                const approvalInfo = versionApprovalInfo(version)
                const pendingApproval = isPrimary && version.status === 'release_ready' && approvalInfo.requiresApproval && approvalInfo.approval === 'pending'
                const ticketsOfVersion = Array.isArray(version.tickets) ? version.tickets : []
                const versionActions = []
                versionActions.push(h('button', {
                  key: 'collapse-version',
                  type: 'button',
                  className: 'st-btn st-btn--ghost st-btn--sm',
                  onClick: () => setVersionExpanded(false),
                }, t('versionCollapse')))
                if (canManage) {
                  versionActions.push(h('button', {
                    key: 'edit-plan',
                    type: 'button',
                    className: 'st-btn st-btn--secondary st-btn--sm',
                    disabled: Boolean(versionsBusy),
                    onClick: () => openVersionPlanEdit(version),
                  }, t('versionPlanEdit')))
                }
                if (isPrimary && canWrite && isPlanned) {
                  let activationBlocked = ''
                  if (ticketsOfVersion.length === 0) activationBlocked = t('versionActivateEmptyHint')
                  else if (state === 'paused') activationBlocked = t('versionActivatePausedHint')
                  else if (active && active.id !== version.id) activationBlocked = t('versionActivateCurrentHint')
                  else if (state === 'active' && (iteration.grant?.remaining ?? 0) <= 0) activationBlocked = t('versionActivateBudgetHint')
                  versionActions.push(h('button', {
                    key: 'activate-version',
                    type: 'button',
                    className: 'st-btn st-btn--primary st-btn--sm',
                    disabled: Boolean(versionsBusy) || versionsLoading || Boolean(activationBlocked),
                    title: activationBlocked || t('versionActivateConfirmText'),
                    onClick: () => setVersionConfirm({ kind: 'activate', versionId: version.id }),
                  }, versionsBusy === `activate:${version.id}` ? t('versionActivating') : t('versionActivate')))
                  versionActions.push(h('button', {
                    key: 'cancel-plan',
                    type: 'button',
                    className: 'st-btn st-btn--danger-ghost st-btn--sm',
                    disabled: Boolean(versionsBusy),
                    onClick: () => setVersionConfirm({ kind: 'cancel-plan', versionId: version.id }),
                  }, t('versionCancelPlan')))
                }
                if (pendingApproval) {
                  versionActions.push(h('button', {
                    key: 'approve-release',
                    type: 'button',
                    className: 'st-btn st-btn--secondary st-btn--sm',
                    disabled: Boolean(versionsBusy),
                    onClick: () => { void approveVersion(version) },
                  }, versionsBusy === `approve:${version.id}` ? t('versionApproving') : t('versionApprove')))
                }
                if (isPrimary && canWrite && version.status === 'cancelled') {
                  versionActions.push(h('button', {
                    key: 'cleanup-version',
                    type: 'button',
                    className: 'st-btn st-btn--danger-ghost st-btn--sm',
                    disabled: Boolean(versionsBusy),
                    onClick: () => setVersionConfirm({ kind: 'cleanup-version', versionId: version.id }),
                  }, t('versionCleanup')))
                }
                const metaRows = [
                  metaItem(t('versionTarget'), version.target_at ? dateLabel(version.target_at) : t('versionNoTarget')),
                  metaItem(t('versionItems'), String(progress.tickets_total ?? ticketsOfVersion.length)),
                  metaItem(t('versionProgressLabel'), `${progress.tickets_delivered ?? 0} / ${progress.tickets_total ?? ticketsOfVersion.length}`),
                  metaItem(t('versionGate'), progress.gate_status ? statusLabel(progress.gate_status) : (progress.gate_task_id ? '-' : t('iterationGateNone'))),
                  metaItem(t('versionApproval'), approvalInfo.text),
                ]
                if (progress.gate_task_id) {
                  metaRows.push(metaItem(t('versionGateTask'), h('button', {
                    type: 'button',
                    className: 'st-btn st-btn--ghost st-btn--sm',
                    onClick: () => setTicketTaskId(progress.gate_task_id),
                  }, progress.gate_task_id)))
                }
                if (version.released_at) metaRows.push(metaItem(t('versionReleasedAt'), dateLabel(version.released_at)))
                if (version.origin) metaRows.push(metaItem(t('versionOrigin'), version.origin === 'user' ? t('versionOriginUser') : 'PM'))
                const planEditor = versionPlanEditingId === version.id && canManage
                  ? h('div', { className: 'st-form-card' },
                      h('div', { className: 'st-form-head' },
                        h('h4', { className: 'st-form-title' }, t('versionPlanEditTitle'))),
                      h('div', { className: 'st-form-grid' },
                        field(t('versionPlanLabel'), textInput(versionPlanEditForm.label, t('versionPlanLabelPlaceholder'), value => setVersionPlanEditForm(previous => ({ ...previous, label: value })), { maxLength: 80 })),
                        field(t('versionPlanTitleLabel'), textInput(versionPlanEditForm.title, t('versionPlanTitlePlaceholder'), value => setVersionPlanEditForm(previous => ({ ...previous, title: value })), { maxLength: 300 })),
                        field(t('versionTarget'), h('input', {
                          className: 'st-input',
                          type: 'date',
                          value: versionPlanEditForm.target_at,
                          onChange: event => setVersionPlanEditForm(previous => ({ ...previous, target_at: event.target.value })),
                        })),
                        field(t('versionPlanObjective'), textArea(versionPlanEditForm.objective, t('versionPlanObjectivePlaceholder'), value => setVersionPlanEditForm(previous => ({ ...previous, objective: value })), 3), true),
                        field(t('versionPlanCriteria'), textArea(versionPlanEditForm.release_criteria, t('versionPlanCriteriaPlaceholder'), value => setVersionPlanEditForm(previous => ({ ...previous, release_criteria: value })), 3), true)),
                      h('div', { className: 'st-form-actions' },
                        h('button', {
                          type: 'button',
                          className: 'st-btn st-btn--secondary st-btn--sm',
                          disabled: Boolean(versionsBusy),
                          onClick: () => setVersionPlanEditingId(null),
                        }, t('versionPlanCancel')),
                        h('button', {
                          type: 'button',
                          className: 'st-btn st-btn--primary st-btn--sm',
                          disabled: Boolean(versionsBusy),
                          onClick: () => { void saveVersionPlanEdit(version) },
                        }, versionsBusy === `plan:${version.id}` ? t('versionPlanSaving') : t('versionPlanSave'))))
                  : null
                const planCopy = h('div', { className: 'st-version-plan-copy' },
                  h('div', { className: 'st-record-field' },
                    h('span', { className: 'st-record-field-label' }, t('versionPlanObjective')),
                    h('p', { className: 'st-record-field-text' }, version.objective || '-')),
                  h('div', { className: 'st-record-field' },
                    h('span', { className: 'st-record-field-label' }, t('versionPlanCriteria')),
                    h('p', { className: 'st-record-field-text' }, version.release_criteria || '-')))
                const planHint = !isEditable
                  ? t('versionPlanReadOnly')
                  : !isPrimary || !canWrite
                    ? t('versionPlanWriteHint')
                    : t('versionPlanHint')
                const ticketRows = ticketsOfVersion.map(ticket => {
                  const ticketStatus = { tone: statusTone(ticket.status), label: statusLabel(ticket.status), dot: true }
                  const steps = Array.isArray(ticket.steps) ? ticket.steps : []
                  const assigneeRoles = ticketAssigneeRoles(ticket)
                  const currentIndex = Number.isInteger(ticket.current_index) ? ticket.current_index : -1
                  const showingCurrent = !['delivered', 'cancelled'].includes(ticket.status)
                  const roleFlow = steps.length === 0
                    ? h('span', { className: 'st-muted' }, '-')
                    : h('div', { className: 'st-version-role-flow' },
                        ...steps.flatMap((roleId, index) => [
                          index > 0 ? h('span', { key: `arrow-${index}-${roleId}`, className: 'st-version-role-arrow' }, '→') : null,
                          h('span', {
                            key: `role-${index}-${roleId}`,
                            className: `st-version-role-chip${showingCurrent && index === currentIndex ? ' is-current' : ''}`,
                          }, versionRoleName(roleId)),
                        ]))
                  const ticketActions = canManage
                    ? h('div', { className: 'st-version-item-actions' },
                        h('button', {
                          type: 'button',
                          className: 'st-btn st-btn--danger-ghost st-btn--sm st-version-ticket-remove',
                          disabled: Boolean(versionsBusy),
                          'aria-label': `${t('versionTicketColumnActions')}: ${ticket.ticket_id}`,
                          onClick: () => setVersionConfirm({ kind: 'remove-ticket', versionId: version.id, ticketId: ticket.ticket_id, ticketTitle: ticket.title }),
                        }, t('versionTicketRemove')))
                    : h('span', { className: 'st-muted' }, t('versionItemReadOnly'))
                  const priority = ticket.priority ?? 'normal'
                  const expandKey = `${version.id}:${ticket.ticket_id}`
                  const expanded = expandedVersionTicketIds.includes(expandKey)
                  const cachedTicket = taskDetailCache[ticket.ticket_id]?.ticket ?? null
                  const richTicket = {
                    ...ticket,
                    ...(cachedTicket ?? {}),
                    id: ticket.ticket_id,
                    ticket_id: ticket.ticket_id,
                    version_id: ticket.version_id ?? cachedTicket?.version_id ?? version.id,
                    steps: Array.isArray(cachedTicket?.steps) && cachedTicket.steps.length > 0 ? cachedTicket.steps : steps,
                    current_index: Number.isInteger(cachedTicket?.current_index) ? cachedTicket.current_index : currentIndex,
                  }
                  return h('article', { key: ticket.ticket_id, className: `st-version-item-row st-version-ticket${expanded ? ' is-expanded' : ''}` },
                    h('div', { className: 'st-version-ticket-top' },
                      h('div', { className: 'st-version-item-main' },
                        h('div', { className: 'st-version-item-title', 'aria-label': t('versionTicketColumnTicket') },
                          h('button', {
                            type: 'button',
                            className: 'st-task-expand',
                            'aria-expanded': expanded,
                            'aria-label': expanded ? t('collapseDetails') : t('expandDetails'),
                            title: expanded ? t('collapseDetails') : t('expandDetails'),
                            onClick: () => toggleVersionTicketExpanded(version.id, ticket),
                          }, expanded ? '▾' : '▸'),
                          h('button', {
                            type: 'button',
                            className: 'st-id st-version-ticket-id',
                            title: t('ticketOpen'),
                            onClick: () => setTicketTaskId(ticket.ticket_id),
                          }, ticket.ticket_id),
                          ticketTypeTag(ticket.type, t, ticketTypeDefinitions),
                          h('span', { className: 'st-version-ticket-title' }, ticket.title ?? '-')),
                        h('div', { className: 'st-version-ticket-tags' },
                          h('span', {
                            className: `st-version-priority-pill st-version-priority-pill--${priority}`,
                            'aria-label': `${t('versionTicketColumnPriority')}: ${priorityLabel(priority)}`,
                          }, priorityLabel(priority)),
                          h('span', {
                            className: 'st-version-status-pill',
                            'aria-label': `${t('versionTicketColumnStatus')}: ${ticketStatus.label}`,
                          }, h(Badge, { tone: ticketStatus.tone, dot: ticketStatus.dot }, ticketStatus.label)))),
                      ticketActions),
                    h('div', { className: 'st-version-ticket-meta' },
                      h('div', { className: 'st-version-ticket-field' },
                        h('span', { className: 'st-version-ticket-label' }, t('versionTicketColumnAssignee')),
                        assigneeRoles.length === 0
                          ? h('span', { className: 'st-muted' }, '-')
                          : h('div', { className: 'st-assignee-chips' },
                              ...assigneeRoles.map(roleId => h('span', {
                                key: roleId,
                                className: `st-assignee-chip${roleId === ticket.assignee_role ? ' st-assignee-chip--primary' : ''}`,
                              }, assigneeLabel(roleId))))),
                      h('div', { className: 'st-version-ticket-field st-version-ticket-field--flow' },
                        h('span', { className: 'st-version-ticket-label' }, t('versionTicketFlow')),
                        roleFlow)),
                    expanded ? renderTicketExpandedContent(richTicket, { showVersionLink: false }) : null)
                })
                const pickerQuery = versionTicketPickerQuery.trim().toLowerCase()
                const currentTicketIds = new Set(version.ticket_ids ?? [])
                const selectableTickets = canManage && versionTicketPickerOpen
                  ? tasks.filter(task => {
                      if (task.version_gate || ['delivered', 'cancelled'].includes(task.status) || currentTicketIds.has(task.id)) return false
                      if (task.version_id && task.version_id !== version.id) {
                        const owner = versionSummaries.find(item => item.id === task.version_id)
                        if (!owner || !['released', 'cancelled'].includes(owner.status)) return false
                      }
                      if (!pickerQuery) return true
                      const haystack = `${task.id} ${task.title} ${task.type} ${ticketTypeText(task.type, t, ticketTypeDefinitions)} ${ticketAssigneeRoles(task).join(' ')}`.toLowerCase()
                      return haystack.includes(pickerQuery)
                    })
                  : []
                const ticketPicker = canManage && versionTicketPickerOpen
                  ? h('div', { className: 'st-form-card st-version-item-form' },
                      h('div', { className: 'st-form-head' },
                        h('h4', { className: 'st-form-title' }, t('versionTicketPickerTitle')),
                        h('button', {
                          type: 'button',
                          className: 'st-btn st-btn--ghost st-btn--sm',
                          disabled: Boolean(versionsBusy),
                          onClick: () => { setVersionTicketPickerOpen(false); setVersionTicketPickerIds([]) },
                        }, t('cancel'))),
                      h('p', { className: 'st-help' }, t('versionTicketPickerHint')),
                      h('input', {
                        className: 'st-input',
                        type: 'search',
                        value: versionTicketPickerQuery,
                        placeholder: t('versionTicketPickerSearch'),
                        onChange: event => setVersionTicketPickerQuery(event.target.value),
                      }),
                      selectableTickets.length === 0
                        ? h('p', { className: 'st-muted' }, t('versionTicketPickerEmpty'))
                        : h('div', { className: 'st-field-list' },
                            ...selectableTickets.slice(0, 100).map(task => h('label', { key: task.id, className: 'st-check' },
                              h('input', {
                                type: 'checkbox',
                                checked: versionTicketPickerIds.includes(task.id),
                                onChange: () => setVersionTicketPickerIds(previous => previous.includes(task.id)
                                  ? previous.filter(id => id !== task.id)
                                  : [...previous, task.id]),
                              }),
                            h('span', {}, `${task.id} · ${ticketTypeText(task.type, t, ticketTypeDefinitions)} · ${task.title} · ${statusLabel(task.status)} · ${ticketAssigneeRoles(task).map(assigneeLabel).join(' / ') || '-'}`)))),
                      h('div', { className: 'st-form-actions' },
                        h('span', { className: 'st-muted' }, `${t('versionTicketPickerSelected')} ${versionTicketPickerIds.length}`),
                        h('button', {
                          type: 'button',
                          className: 'st-btn st-btn--secondary st-btn--sm',
                          disabled: Boolean(versionsBusy),
                          onClick: () => { setVersionTicketPickerOpen(false); setVersionTicketPickerIds([]) },
                        }, t('cancel')),
                        h('button', {
                          type: 'button',
                          className: 'st-btn st-btn--primary st-btn--sm',
                          disabled: Boolean(versionsBusy) || versionTicketPickerIds.length === 0,
                          onClick: () => { void addVersionTickets(version) },
                        }, versionsBusy === `tickets:${version.id}` ? t('applying') : t('versionTicketPickerAdd'))))
                  : null
                const itemsSection = h('div', { className: 'st-version-items' },
                  h('div', { className: 'st-version-items-head' },
                    h('div', { className: 'st-version-items-title' },
                      h('h4', { className: 'st-form-title' }, t('versionItemsTitle')),
                      h('span', { className: 'st-version-count' }, String(ticketsOfVersion.length))),
                    canManage && !versionTicketPickerOpen
                      ? h('button', {
                          type: 'button',
                          className: 'st-btn st-btn--secondary st-btn--sm',
                          disabled: Boolean(versionsBusy),
                          onClick: openVersionTicketPicker,
                        }, h(Icon, { name: 'plus', size: 14 }), t('versionTicketPickerTitle'))
                      : null),
                  ticketsOfVersion.length === 0
                    ? h('div', { className: 'st-version-empty-tickets' },
                        h('p', { className: 'st-muted' }, t('versionTicketNoTickets')),
                        h('p', { className: 'st-help' }, t('versionTicketNoTicketsHint')))
                    : h('div', { className: 'st-version-ticket-list' }, ...ticketRows),
                  ticketPicker)
                let confirmCard = null
                if (versionConfirm && versionConfirm.versionId === version.id) {
                  let title = ''
                  let text = ''
                  let confirmLabel = ''
                  let confirmClass = 'st-btn st-btn--primary st-btn--sm'
                  let onConfirm = () => {}
                  if (versionConfirm.kind === 'activate') {
                    title = t('versionActivateConfirmTitle')
                    text = t('versionActivateConfirmText')
                    confirmLabel = t('versionActivateConfirm')
                    onConfirm = () => { void activateVersionPlan(version) }
                  } else if (versionConfirm.kind === 'cancel-plan') {
                    title = t('versionCancelPlanConfirmTitle')
                    text = t('versionCancelPlanConfirmText')
                    confirmLabel = t('versionCancelPlanConfirm')
                    confirmClass = 'st-btn st-btn--danger-ghost st-btn--sm'
                    onConfirm = () => { void cancelVersionPlan(version) }
                  } else if (versionConfirm.kind === 'remove-ticket') {
                    const ticket = ticketsOfVersion.find(candidate => candidate.ticket_id === versionConfirm.ticketId) ?? null
                    title = t('versionTicketRemoveConfirmTitle')
                    text = ticket ? `${ticket.ticket_id} · ${ticket.title} · ${t('versionTicketRemoveConfirmText')}` : t('versionTicketRemoveConfirmText')
                    confirmLabel = t('versionTicketRemove')
                    confirmClass = 'st-btn st-btn--danger-ghost st-btn--sm'
                    onConfirm = () => { void removeVersionTicket(version, versionConfirm.ticketId) }
                  } else if (versionConfirm.kind === 'cleanup-version') {
                    title = t('versionCleanupConfirmTitle')
                    text = `${version.id} · ${version.title} · ${t('versionCleanupConfirmText')}`
                    confirmLabel = t('versionCleanupConfirm')
                    confirmClass = 'st-btn st-btn--danger st-btn--sm'
                    onConfirm = () => { void cleanupVersion(version) }
                  }
                  confirmCard = h('div', { className: 'st-confirm-card', role: 'alert' },
                    h('div', { className: 'st-confirm-title' }, title),
                    h('div', { className: 'st-confirm-text' }, text),
                    h('div', { className: 'st-confirm-actions' },
                      h('button', {
                        type: 'button',
                        className: 'st-btn st-btn--secondary st-btn--sm',
                        disabled: Boolean(versionsBusy),
                        onClick: () => setVersionConfirm(null),
                      }, t('versionConfirmCancel')),
                      h('button', {
                        type: 'button',
                        className: confirmClass,
                        disabled: Boolean(versionsBusy),
                        onClick: onConfirm,
                      }, confirmLabel)))
                }
                const releaseRows = []
                if (version.release?.summary) {
                  releaseRows.push(h('p', { key: 'release-summary', className: 'st-record-summary' }, `${t('versionReleaseReport')}: ${version.release.summary}`))
                }
                if (version.release?.path) {
                  releaseRows.push(h('p', { key: 'release-path', className: 'st-muted' }, `${t('versionReleasePath')}: ${version.release.path}`))
                }
                versionDetailCard = h('section', { key: 'version-detail', className: 'st-card st-version-detail' },
                  h('div', { className: 'st-card-head' },
                    h('h3', { className: 'st-card-title' },
                      h(Icon, { name: 'list', size: 16 }),
                      `${t('versionPlanSection')} · ${version.label ? `${version.label} · ` : ''}${version.title}`),
                    h(Badge, { tone: versionStatusTone(version.status) }, iterationVersionStatusText(version.status, t))),
                  versionActions.length > 0 ? h('div', { className: 'st-card-actions' }, ...versionActions) : null,
                  confirmCard,
                  h('div', { className: 'st-meta-grid st-version-meta-grid' }, ...metaRows),
                  planEditor ?? planCopy,
                  h('p', { className: 'st-help' }, planHint),
                  itemsSection,
                  ...releaseRows)
              }
              const versionListSection = h('section', { key: 'version-list-section', className: 'st-card' },
                h('div', { className: 'st-card-head' },
                  h('h3', { className: 'st-card-title' }, h(Icon, { name: 'activity', size: 16 }), t('versionsListTitle')),
                  h('span', { className: 'st-muted' }, String(versionSummaries.length))),
                h('div', { className: 'st-version-list', role: 'group', 'aria-label': t('versionSelectLabel') },
                  h('div', { className: 'st-version-table-head', 'aria-hidden': true },
                    h('span', {}, t('tabVersions')),
                    h('span', {}, t('versionStatusColumn')),
                    h('span', {}, t('versionTargetColumn')),
                    h('span', {}, t('versionProgressColumn')),
                    h('span', {}, t('versionApprovalColumn'))),
                  ...versionSummaries.flatMap((version, index) => {
                    const row = versionRowButtons[index]
                    return versionDetailCard && version.id === selectedVersionId && versionExpanded
                      ? [row, versionDetailCard]
                      : [row]
                  })))
              items.push(versionListSection)
            }
          }
          return items
        }

        function renderTicketFieldManager() {
          const fields = Array.isArray(data?.ticket_fields) ? data.ticket_fields : []
          if (!canWrite || !Array.isArray(data?.ticket_fields)) return null
          const parsedOptions = ticketFieldForm.type === 'select'
            ? ticketFieldForm.options.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
            : []
          return h('details', { key: 'ticket-field-manager', className: 'st-field-manager' },
            h('summary', { className: 'st-field-manager-summary' }, `${t('ticketFields')} · ${fields.length}`),
            h('p', { className: 'st-muted' }, t('ticketFieldManagerHint')),
            fields.length === 0
              ? h('p', { className: 'st-muted' }, t('ticketFieldNone'))
              : h('div', { className: 'st-field-list' },
                  ...fields.map(field => h('div', { key: field.key, className: 'st-field-row' },
                    h('div', { className: 'st-item-title' },
                      h('span', { className: 'st-id' }, field.key),
                      h('span', {}, field.label),
                      h('span', { className: 'st-muted' }, ticketFieldTypeText(field.type, t))),
                    field.description ? h('span', { className: 'st-muted' }, field.description) : null,
                    field.options.length > 0
                      ? h('div', { className: 'st-task-label-list' },
                          ...field.options.map(option => {
                            const tone = field.option_colors?.[option]
                            return h('span', {
                              key: option,
                              className: `st-tone-pill st-tone-pill--${TICKET_TONES.includes(tone) ? tone : 'neutral'}`,
                            }, option)
                          }))
                      : null,
                    h('div', { className: 'st-field-actions' },
                      h('button', { type: 'button', className: 'st-btn st-btn--ghost st-btn--sm', disabled: ticketFieldBusy, onClick: () => editTicketFieldDefinition(field) }, t('ticketFieldEdit')),
                      h('button', { type: 'button', className: 'st-btn st-btn--ghost st-btn--sm', disabled: ticketFieldBusy, onClick: () => { void deleteTicketFieldDefinition(field) } }, t('ticketFieldDelete')))))),
            h('div', { className: 'st-field-form st-field-form--three' },
              h('label', { className: 'st-move-field' },
                h('span', { className: 'st-move-label' }, t('ticketFieldKey')),
                h('input', {
                  className: 'st-input',
                  type: 'text',
                  value: ticketFieldForm.key,
                  maxLength: 32,
                  disabled: Boolean(ticketFieldEditingKey),
                  placeholder: t('ticketFieldKeyPlaceholder'),
                  onChange: (event) => setTicketFieldForm(prev => ({ ...prev, key: event.target.value })),
                }),
                ticketFieldEditingKey ? h('span', { className: 'st-mini-label' }, t('ticketFieldKeyLocked')) : null),
              h('label', { className: 'st-move-field' },
                h('span', { className: 'st-move-label' }, t('ticketFieldLabel')),
                h('input', {
                  className: 'st-input',
                  type: 'text',
                  value: ticketFieldForm.label,
                  maxLength: 60,
                  placeholder: t('ticketFieldLabelPlaceholder'),
                  onChange: (event) => setTicketFieldForm(prev => ({ ...prev, label: event.target.value })),
                })),
              h('label', { className: 'st-move-field' },
                h('span', { className: 'st-move-label' }, t('ticketFieldType')),
                h('select', {
                  className: 'st-input st-select',
                  value: ticketFieldForm.type,
                  onChange: (event) => setTicketFieldForm(prev => ({ ...prev, type: event.target.value })),
                }, ...['text', 'number', 'date', 'checkbox', 'select'].map(type => h('option', { key: type, value: type }, ticketFieldTypeText(type, t))))),
              ticketFieldForm.type === 'select'
                ? h('div', { className: 'st-move-field st-field--full' },
                    h('span', { className: 'st-move-label' }, t('ticketFieldOptions')),
                    h('textarea', {
                      className: 'st-input',
                      rows: 3,
                      value: ticketFieldForm.options,
                      placeholder: t('ticketFieldOptionsPlaceholder'),
                      onChange: (event) => setTicketFieldForm(prev => ({ ...prev, options: event.target.value })),
                    }),
                    parsedOptions.length > 0
                      ? h('div', { className: 'st-ticket-option-colors' },
                          h('span', { className: 'st-mini-label' }, t('ticketFieldOptionColors')),
                          ...parsedOptions.map(option => {
                            const tone = ticketFieldForm.option_colors?.[option] ?? 'neutral'
                            return h('label', { key: option, className: 'st-ticket-option-color-row' },
                              h('span', { className: `st-tone-pill st-tone-pill--${TICKET_TONES.includes(tone) ? tone : 'neutral'}` }, option),
                              h('select', {
                                className: 'st-input st-select',
                                value: TICKET_TONES.includes(tone) ? tone : 'neutral',
                                onChange: event => setTicketFieldForm(prev => ({
                                  ...prev,
                                  option_colors: { ...(prev.option_colors ?? {}), [option]: event.target.value },
                                })),
                              }, ...TICKET_TONES.map(value => h('option', { key: value, value }, ticketToneLabel(value, t)))))
                          }),
                          h('p', { className: 'st-help' }, t('ticketFieldOptionColorsHint')))
                      : null)
                : null,
              h('label', { className: 'st-move-field st-field--full' },
                h('span', { className: 'st-move-label' }, t('ticketFieldDescription')),
                h('input', {
                  className: 'st-input',
                  type: 'text',
                  value: ticketFieldForm.description,
                  maxLength: 200,
                  placeholder: t('ticketFieldDescriptionPlaceholder'),
                  onChange: (event) => setTicketFieldForm(prev => ({ ...prev, description: event.target.value })),
                }))),
            h('div', { className: 'st-field-actions st-field--full' },
              h('button', {
                type: 'button',
                className: 'st-btn st-btn--secondary st-btn--sm',
                disabled: ticketFieldBusy,
                onClick: () => { void saveTicketFieldDefinition() },
              }, ticketFieldBusy ? t('ticketFieldSaving') : t('ticketFieldSave')),
              ticketFieldEditingKey
                ? h('button', { type: 'button', className: 'st-btn st-btn--ghost st-btn--sm', disabled: ticketFieldBusy, onClick: cancelTicketFieldEdit }, t('ticketFieldCancelEdit'))
                : null),
            ticketFieldError ? h('p', { className: 'st-gate-error', role: 'alert' }, ticketFieldError) : null,
            ticketFieldNotice ? h('p', { className: 'st-muted', role: 'status' }, ticketFieldNotice) : null)
        }

        function renderTicketTypeManager() {
          if (!Array.isArray(data?.ticket_types)) return null
          const roles = (data?.roles ?? []).filter(role => role.assignable !== false && role.role !== 'pm')
          const form = ticketTypeForm
          return h('details', { key: 'ticket-type-manager', className: 'st-field-manager' },
            h('summary', { className: 'st-field-manager-summary' }, `${t('ticketTypeManager')} · ${ticketTypeDefinitions.length}`),
            h('p', { className: 'st-muted' }, t('ticketTypeManagerHint')),
            h('p', { className: 'st-help' }, t('ticketCustomizationHint')),
            !canWrite ? h('p', { className: 'st-muted' }, t('ticketTypeReadOnly')) : null,
            ticketTypeNotice ? h('p', { className: 'st-muted', role: 'status' }, ticketTypeNotice) : null,
            ticketTypeError ? h('p', { className: 'st-gate-error', role: 'alert' }, ticketTypeError) : null,
            h('div', { className: 'st-field-list' },
              ticketTypeDefinitions.length === 0
                ? h('p', { className: 'st-muted' }, t('ticketTypeEmpty'))
                : ticketTypeDefinitions.map(type => h('div', { key: type.key, className: 'st-field-row' },
                    h('div', { className: 'st-item-title' },
                      h('span', { className: 'st-id' }, type.key),
                    h('span', { className: `st-tone-pill st-tone-pill--${ticketTypeTone(type.key, ticketTypeDefinitions)}` }, type.label)),
                    type.description ? h('span', { className: 'st-muted' }, type.description) : null,
                    h('div', { className: 'st-version-role-flow' },
                      ...type.steps.map((roleId, index) => h('span', { key: `${type.key}-${index}`, className: 'st-version-role-chip' }, versionRoleName(roleId)))),
                    canWrite ? h('div', { className: 'st-field-actions' },
                      h('button', {
                        type: 'button',
                        className: 'st-btn st-btn--ghost st-btn--sm',
                        disabled: Boolean(ticketTypeBusy),
                        onClick: () => openTicketTypeEditor(type),
                      }, t('ticketTypeEdit')),
                      h('button', {
                        type: 'button',
                        className: 'st-btn st-btn--ghost st-btn--sm',
                        disabled: Boolean(ticketTypeBusy),
                        onClick: () => { void deleteTicketTypeDef(type.key) },
                      }, t('ticketTypeDelete'))) : null))),
            canWrite ? h('div', { className: 'st-field-form st-field-form--three' },
              h('div', { className: 'st-form-head st-field--full' },
                h('h4', { className: 'st-form-title' }, ticketTypeEditingKey ? `${t('ticketTypeEdit')} · ${ticketTypeEditingKey}` : t('ticketTypeAdd'))),
              h('label', { className: 'st-move-field' },
                h('span', { className: 'st-move-label' }, t('ticketTypeKey')),
                h('input', {
                  className: 'st-input',
                  type: 'text',
                  value: form.key,
                  maxLength: 32,
                  disabled: Boolean(ticketTypeEditingKey) || Boolean(ticketTypeBusy),
                  placeholder: 'feature / bug / custom-type',
                  onChange: event => setTicketTypeForm(previous => ({ ...previous, key: event.target.value })),
                }),
                ticketTypeEditingKey ? h('span', { className: 'st-mini-label' }, t('ticketTypeKeyLocked')) : null),
              h('label', { className: 'st-move-field' },
                h('span', { className: 'st-move-label' }, t('ticketTypeLabel')),
                h('input', {
                  className: 'st-input',
                  type: 'text',
                  value: form.label,
                  maxLength: 60,
                  placeholder: t('ticketTypeLabel'),
                  onChange: event => setTicketTypeForm(previous => ({ ...previous, label: event.target.value })),
                })),
              h('label', { className: 'st-move-field' },
                h('span', { className: 'st-move-label' }, t('ticketTypeColor')),
                h('select', {
                  className: 'st-input st-select',
                  value: form.color ?? 'teal',
                  disabled: Boolean(ticketTypeBusy),
                  onChange: event => setTicketTypeForm(previous => ({ ...previous, color: event.target.value })),
                }, ...TICKET_TONES.map(tone => h('option', { key: tone, value: tone }, ticketToneLabel(tone, t)))),
                h('span', { className: 'st-mini-label' }, t('ticketTypeColorHint'))),
              h('label', { className: 'st-move-field st-field--full' },
                h('span', { className: 'st-move-label' }, t('ticketTypeDescription')),
                h('input', {
                  className: 'st-input',
                  type: 'text',
                  value: form.description,
                  maxLength: 500,
                  placeholder: t('ticketTypeDescription'),
                  onChange: event => setTicketTypeForm(previous => ({ ...previous, description: event.target.value })),
                })),
              h('div', { className: 'st-move-field st-field--full' },
                h('span', { className: 'st-move-label' }, t('ticketTypeSteps')),
                h('div', { className: 'st-version-steps-editor' },
                  h('div', { className: 'st-version-role-flow' },
                    form.steps.length === 0
                      ? h('span', { className: 'st-muted' }, t('versionItemStepsEmpty'))
                      : form.steps.map((roleId, index) => h('span', { key: `${roleId}-${index}`, className: 'st-version-role-chip' }, `${index + 1}. ${versionRoleName(roleId)}`))),
                  h('div', { className: 'st-check-row' },
                    ...roles.map(role => h('label', { key: role.role, className: 'st-check' },
                      h('input', {
                        type: 'checkbox',
                        checked: form.steps.includes(role.role),
                        onChange: () => toggleTicketTypeStep(role.role),
                      }),
                      h('span', {}, displayName(role.role))))),
                  h('p', { className: 'st-help' }, t('ticketTypeStepsHint')))),
              h('div', { className: 'st-field-actions st-field--full' },
                h('button', {
                  type: 'button',
                  className: 'st-btn st-btn--secondary st-btn--sm',
                  disabled: Boolean(ticketTypeBusy),
                  onClick: () => openTicketTypeEditor(null),
                }, t('cancel')),
                h('button', {
                  type: 'button',
                  className: 'st-btn st-btn--primary st-btn--sm',
                  disabled: Boolean(ticketTypeBusy),
                  onClick: () => { void saveTicketTypeDef() },
                }, ticketTypeBusy === 'save' ? t('ticketTypeSaving') : t('ticketTypeSave')))) : null)
        }

        function renderTicketCreateForm() {
          if (!ticketCreating) return null
          const roles = (data?.roles ?? []).filter(role => role.assignable !== false && role.role !== 'pm')
          const employees = data?.employees ?? []
          const form = ticketCreateForm
          return h('section', { key: 'ticket-create-form', className: 'st-form-card' },
            h('div', { className: 'st-form-head' },
              h('h3', { className: 'st-form-title' }, t('ticketCreateTitle')),
              h('button', {
                type: 'button',
                className: 'st-btn st-btn--ghost st-btn--sm',
                disabled: ticketCreateBusy,
                onClick: () => setTicketCreating(false),
              }, t('cancel'))),
            ticketCreateError ? h('p', { className: 'st-gate-error', role: 'alert' }, ticketCreateError) : null,
            h('div', { className: 'st-form-grid' },
              h('label', { className: 'st-field' },
                h('span', { className: 'st-label' }, t('ticketType')),
                h('select', {
                  className: 'st-input st-select',
                  value: form.type,
                  disabled: ticketCreateBusy,
                  onChange: event => {
                    const type = event.target.value
                    const steps = ticketWorkflowForType(type)
                    setTicketCreateForm(previous => ({ ...previous, type, steps, step_assignees: steps.map(() => null) }))
                  },
                }, ...ticketTypeDefinitions.map(type => h('option', { key: type.key, value: type.key }, type.label)))),
              (data?.repos ?? []).filter(repo => repo.enabled !== false).length > 0
                ? h('label', { className: 'st-field' },
                    h('span', { className: 'st-label' }, t('ticketRepo')),
                    h('select', {
                      className: 'st-input st-select',
                      value: form.repo_id || (data?.repos ?? []).find(repo => repo.enabled !== false)?.id || 'main',
                      disabled: ticketCreateBusy,
                      onChange: event => setTicketCreateForm(previous => ({
                        ...previous,
                        repo_id: event.target.value,
                        repo_ids: (previous.repo_ids ?? []).filter(id => id !== event.target.value),
                      })),
                    }, ...(data?.repos ?? []).filter(repo => repo.enabled !== false).map(repo => h('option', { key: repo.id, value: repo.id }, `${repo.name} (${repo.id})`))),
                    h('p', { className: 'st-help' }, t('ticketRepoHint')))
                : null,
              (data?.repos ?? []).filter(repo => repo.enabled !== false && repo.id !== form.repo_id).length > 0
                ? h('div', { className: 'st-field st-field--full' },
                    h('span', { className: 'st-label' }, t('reposAdditional')),
                    h('div', { className: 'st-check-row' },
                      ...(data?.repos ?? []).filter(repo => repo.enabled !== false && repo.id !== form.repo_id).map(repo => h('label', { key: repo.id, className: 'st-check' },
                        h('input', {
                          type: 'checkbox',
                          checked: (form.repo_ids ?? []).includes(repo.id),
                          disabled: ticketCreateBusy,
                          onChange: event => setTicketCreateForm(previous => ({
                            ...previous,
                            repo_ids: event.target.checked
                              ? [...new Set([...(previous.repo_ids ?? []), repo.id])]
                              : (previous.repo_ids ?? []).filter(id => id !== repo.id),
                          })),
                        }),
                        h('span', {}, `${repo.name} (${repo.id})`)))))
                : null,
              h('label', { className: 'st-field' },
                h('span', { className: 'st-label' }, t('ticketReporter')),
                h('select', {
                  className: 'st-input st-select',
                  value: form.reporter_role,
                  disabled: ticketCreateBusy,
                  onChange: event => setTicketCreateForm(previous => ({ ...previous, reporter_role: event.target.value })),
                }, ...(data?.roles ?? []).map(role => h('option', { key: role.role, value: role.role }, displayName(role.role))))),
              h('div', { className: 'st-field st-field--full' },
                h('span', { className: 'st-label' }, t('ticketCoAssignees')),
                h('div', { className: 'st-check-row' },
                  ...roles.map(role => h('label', { key: role.role, className: 'st-check' },
                    h('input', {
                      type: 'checkbox',
                      checked: form.assignee_roles.includes(role.role),
                      disabled: ticketCreateBusy,
                      onChange: () => toggleTicketCreateAssignee(role.role),
                    }),
                    h('span', {}, assigneeLabel(role.role))))),
                h('p', { className: 'st-help' }, t('ticketCoAssigneesHint'))),
              h('label', { className: 'st-field' },
                h('span', { className: 'st-label' }, t('ticketPriority')),
                h('select', {
                  className: 'st-input st-select',
                  value: form.priority,
                  disabled: ticketCreateBusy,
                  onChange: event => setTicketCreateForm(previous => ({ ...previous, priority: event.target.value })),
                }, ...['high', 'normal', 'low'].map(priority => h('option', { key: priority, value: priority }, priorityLabel(priority))))),
              h('label', { className: 'st-field st-field--full' },
                h('span', { className: 'st-label' }, t('ticketTitleLabel')),
                h('input', {
                  className: 'st-input',
                  type: 'text',
                  value: form.title,
                  maxLength: 300,
                  placeholder: t('ticketTitlePlaceholder'),
                  disabled: ticketCreateBusy,
                  onChange: event => setTicketCreateForm(previous => ({ ...previous, title: event.target.value })),
                })),
              h('label', { className: 'st-field st-field--full' },
                h('span', { className: 'st-label' }, t('ticketObjective')),
                h('textarea', {
                  className: 'st-input',
                  rows: 2,
                  value: form.objective,
                  placeholder: t('ticketCreateObjectivePlaceholder'),
                  disabled: ticketCreateBusy,
                  onChange: event => setTicketCreateForm(previous => ({ ...previous, objective: event.target.value })),
                })),
              h('label', { className: 'st-field st-field--full' },
                h('span', { className: 'st-label' }, t('ticketAcceptance')),
                h('textarea', {
                  className: 'st-input',
                  rows: 2,
                  value: form.acceptance,
                  placeholder: t('ticketCreateAcceptancePlaceholder'),
                  disabled: ticketCreateBusy,
                  onChange: event => setTicketCreateForm(previous => ({ ...previous, acceptance: event.target.value })),
                })),
              h('div', { className: 'st-field st-field--full' },
                h('span', { className: 'st-label' }, t('ticketWorkflow')),
                h('div', { className: 'st-version-steps-editor' },
                  h('div', { className: 'st-version-role-flow' },
                    form.steps.length === 0
                      ? h('span', { className: 'st-muted' }, t('versionItemStepsEmpty'))
                      : form.steps.map((roleId, index) => h('span', { key: `${roleId}-${index}`, className: 'st-version-role-chip' }, `${index + 1}. ${versionRoleName(roleId)}`))),
                  h('div', { className: 'st-check-row' },
                    ...roles.map(role => h('label', { key: role.role, className: 'st-check' },
                      h('input', {
                        type: 'checkbox',
                        checked: form.steps.includes(role.role),
                        disabled: ticketCreateBusy,
                        onChange: () => toggleTicketCreateStep(role.role),
                      }),
                      h('span', {}, displayName(role.role))))),
                  h('p', { className: 'st-help' }, t('ticketWorkflowHint')),
                  form.steps.length > 0
                    ? h('div', { className: 'st-step-assignees' },
                        h('span', { className: 'st-label' }, t('ticketStepAssignees')),
                        h('span', { className: 'st-help' }, t('ticketStepAssigneeHelp')),
                        ...form.steps.map((roleId, index) => h('label', { key: `${roleId}-${index}`, className: 'st-field st-field--inline' },
                          h('span', { className: 'st-label' }, `${index + 1}. ${versionRoleName(roleId)}`),
                          h('select', {
                            className: 'st-input st-select',
                            value: form.step_assignees?.[index] ?? '',
                            disabled: ticketCreateBusy,
                            onChange: event => setTicketCreateStepAssignee(index, event.target.value),
                          },
                            h('option', { value: '' }, t('ticketStepUnassigned')),
                            ...employees
                              .filter(employee => employee.enabled !== false && (employee.roles ?? []).includes(roleId))
                              .map(employee => h('option', { key: employee.uid, value: employee.uid }, `${employee.name} · ${employee.uid}`))))))
                    : null))),
            h('div', { className: 'st-form-actions' },
              h('button', {
                type: 'button',
                className: 'st-btn st-btn--secondary st-btn--sm',
                disabled: ticketCreateBusy,
                onClick: () => setTicketCreating(false),
              }, t('cancel')),
              h('button', {
                type: 'button',
                className: 'st-btn st-btn--primary st-btn--sm',
                disabled: ticketCreateBusy,
                onClick: () => { void createTicketFromForm() },
              }, ticketCreateBusy ? t('ticketCreating') : t('ticketCreateSave'))))
        }

        function renderTasks() {
          if (tasks.length === 0) {
            return [
              renderTicketCreateForm(),
              ticketCreateNotice ? h('p', { key: 'ticket-create-notice', className: 'st-muted', role: 'status' }, ticketCreateNotice) : null,
              ticketCreateError ? banner('warn', 'alert', ticketCreateError, 'ticket-create-error') : null,
              renderTicketTypeManager(),
              h('div', { key: 'empty-tasks' }, emptyState({
                icon: 'list',
                title: t('noTasks'),
                text: t('noTasksHint'),
                action: canWrite
                  ? h('button', { type: 'button', className: 'st-btn st-btn--primary st-btn--sm', onClick: openTicketCreateForm }, h(Icon, { name: 'plus', size: 14 }), t('ticketCreate'))
                  : null,
              })),
              renderTicketFieldManager(),
            ]
          }
          const statusDefs = [
            ['pending', t('pending'), ''],
            ['active', t('active'), 'accent'],
            ['delivering', t('delivering'), 'accent'],
            ['ready_delivery', t('readyDelivery'), 'accent'],
            ['needs_human', t('needsHuman'), 'warn'],
            ['delivered', t('delivered'), 'success'],
            ['cancelled', t('taskCancelled'), ''],
          ]
          const query = taskQuery.trim().toLowerCase()
          const typeDefs = ticketTypeDefinitions.map(type => type.key)
          const labelOptions = [...new Set(tasks.flatMap(task => Array.isArray(task.labels) ? task.labels : []))].sort((a, b) => a.localeCompare(b))
          if (taskLabelFilter !== 'all' && !labelOptions.includes(taskLabelFilter)) labelOptions.push(taskLabelFilter)
          const fieldFilterCount = ticketFieldFilterCount(taskFieldFilters, ticketFieldDefinitions)
          const filterActive = Boolean(query) || taskStatusFilter !== 'all' || taskTypeFilter !== 'all' || taskLabelFilter !== 'all'
            || taskAssigneeFilter !== 'all' || taskReporterFilter !== 'all'
            || taskAssigneeEmployeeFilter !== 'all' || taskReporterEmployeeFilter !== 'all' || fieldFilterCount > 0
          const visibleTasks = tasks.slice()
            .sort((a, b) => String(b.updated_at ?? '').localeCompare(String(a.updated_at ?? '')) || String(b.id ?? '').localeCompare(String(a.id ?? '')))
            .filter((task) => (taskStatusFilter === 'all' || task.status === taskStatusFilter)
              && (taskTypeFilter === 'all' || (task.type ?? 'task') === taskTypeFilter)
              && (taskLabelFilter === 'all' || (Array.isArray(task.labels) && task.labels.includes(taskLabelFilter)))
              && (taskAssigneeFilter === 'all' || ticketAssigneeRoles(task).includes(taskAssigneeFilter))
              && (taskReporterFilter === 'all' || (task.reporter_role ?? 'pm') === taskReporterFilter)
              && (taskAssigneeEmployeeFilter === 'all' || task.assignee_employee_uid === taskAssigneeEmployeeFilter || task.current_employee_uid === taskAssigneeEmployeeFilter)
              && (taskReporterEmployeeFilter === 'all' || task.reporter_employee_uid === taskReporterEmployeeFilter)
              && taskMatchesCustomFieldFilters(task, taskFieldFilters, ticketFieldDefinitions)
              && taskMatchesQuery(task, query, data?.ticket_fields ?? []))
          const countLabel = filterActive
            ? `${t('visibleTasks')} ${visibleTasks.length} / ${tasks.length}`
            : `${t('taskCount')}: ${tasks.length}`
          const toolbar = h('div', { key: 'toolbar', className: 'st-task-toolbar' },
            h('label', { className: 'st-task-search' },
              h('span', { className: 'st-sr-only' }, t('taskSearchLabel')),
              h('input', { ref: taskSearchRef, type: 'search', className: 'st-input', value: taskQuery, onChange: (event) => setTaskQuery(event.target.value), placeholder: t('taskSearchPlaceholder') })),
            h('label', { className: 'st-task-filter' },
              h('span', { className: 'st-sr-only' }, t('taskStatusFilterLabel')),
              h('select', { className: 'st-input st-select', value: taskStatusFilter, onChange: (event) => setTaskStatusFilter(event.target.value) },
                h('option', { value: 'all' }, t('allStatuses')),
                ...statusDefs.map(([key, label]) => h('option', { key, value: key }, label)))),
            h('label', { className: 'st-task-filter' },
              h('span', { className: 'st-sr-only' }, t('ticketTypeFilterLabel')),
              h('select', { className: 'st-input st-select', value: taskTypeFilter, onChange: (event) => setTaskTypeFilter(event.target.value) },
                h('option', { value: 'all' }, t('ticketAllTypes')),
                ...ticketTypeDefinitions.map(type => h('option', { key: type.key, value: type.key }, type.label)))),
            h('label', { className: 'st-task-filter' },
              h('span', { className: 'st-sr-only' }, t('ticketAssignedFilterLabel')),
              h('select', { className: 'st-input st-select', value: taskAssigneeFilter, onChange: (event) => setTaskAssigneeFilter(event.target.value) },
                h('option', { value: 'all' }, t('ticketAllAssignees')),
                ...(data?.roles ?? []).map(role => h('option', { key: role.role, value: role.role }, displayName(role.role))))),
            h('label', { className: 'st-task-filter' },
              h('span', { className: 'st-sr-only' }, t('ticketReporterFilterLabel')),
              h('select', { className: 'st-input st-select', value: taskReporterFilter, onChange: (event) => setTaskReporterFilter(event.target.value) },
                h('option', { value: 'all' }, t('ticketAllReporters')),
                ...(data?.roles ?? []).map(role => h('option', { key: role.role, value: role.role }, displayName(role.role))))),
            h('label', { className: 'st-task-filter' },
              h('span', { className: 'st-sr-only' }, t('ticketAssigneeEmployeeFilterLabel')),
              h('select', { className: 'st-input st-select', value: taskAssigneeEmployeeFilter, onChange: (event) => setTaskAssigneeEmployeeFilter(event.target.value) },
                h('option', { value: 'all' }, t('ticketAllAssigneeEmployees')),
                ...(data?.employees ?? []).map(employee => h('option', { key: employee.uid, value: employee.uid }, employeeDisplayName(employee))))),
            h('label', { className: 'st-task-filter' },
              h('span', { className: 'st-sr-only' }, t('ticketReporterEmployeeFilterLabel')),
              h('select', { className: 'st-input st-select', value: taskReporterEmployeeFilter, onChange: (event) => setTaskReporterEmployeeFilter(event.target.value) },
                h('option', { value: 'all' }, t('ticketAllReporterEmployees')),
                ...(data?.employees ?? []).map(employee => h('option', { key: employee.uid, value: employee.uid }, employeeDisplayName(employee))))),
            h('label', { className: 'st-task-filter' },
              h('span', { className: 'st-sr-only' }, t('ticketLabelFilterLabel')),
              h('select', { className: 'st-input st-select', value: taskLabelFilter, onChange: (event) => setTaskLabelFilter(event.target.value) },
                h('option', { value: 'all' }, t('ticketAllLabels')),
                ...labelOptions.map(label => h('option', { key: label, value: label }, label)))),
            filterActive
              ? h('button', { type: 'button', className: 'st-btn st-btn--ghost st-btn--sm', onClick: clearTaskFilters }, t('clearFilters'))
              : null)
          const fieldFilterPanel = ticketFieldFilterPanel({
            t,
            fields: ticketFieldDefinitions,
            state: taskFieldFilters,
            setState: setTaskFieldFilters,
            open: fieldFiltersOpen,
            setOpen: setFieldFiltersOpen,
            activeCount: fieldFilterCount,
          })
          const taskViews = Array.isArray(data?.task_views) ? data.task_views : []
          const hostStale = !Array.isArray(data?.task_views)
          const viewWritable = canWrite && !hostStale
          const selectedView = selectedViewId ? taskViews.find(view => view.id === selectedViewId) ?? null : null
          const selectedViewIndex = selectedView ? taskViews.findIndex(view => view.id === selectedView.id) : -1
          const viewBar = h('div', { key: 'view-bar', className: 'st-task-views' },
            h('div', { className: 'st-view-switch', role: 'group', 'aria-label': t('taskLayoutLabel') },
              h('button', {
                type: 'button',
                className: `st-view-switch-btn${taskLayout === 'list' ? ' is-active' : ''}`,
                'aria-pressed': taskLayout === 'list',
                onClick: () => setTaskLayout('list'),
              }, t('taskLayoutList')),
              h('button', {
                type: 'button',
                className: `st-view-switch-btn${taskLayout === 'board' ? ' is-active' : ''}`,
                'aria-pressed': taskLayout === 'board',
                onClick: () => setTaskLayout('board'),
              }, t('taskLayoutBoard'))),
            h('label', { className: 'st-task-filter st-view-select' },
              h('span', { className: 'st-sr-only' }, t('savedViews')),
              h('select', {
                className: 'st-input st-select',
                value: selectedView?.id ?? '',
                onChange: (event) => applyTaskView(event.target.value),
              },
                h('option', { value: '' }, taskViews.length > 0 ? t('savedViewsPlaceholder') : t('savedViewsEmpty')),
                ...taskViews.map(view => h('option', { key: view.id, value: view.id }, view.name)))),
            viewWritable
              ? h('label', { className: 'st-view-name' },
                  h('span', { className: 'st-sr-only' }, t('viewNameLabel')),
                  h('input', {
                    type: 'text',
                    className: 'st-input',
                    value: taskViewName,
                    maxLength: 40,
                    placeholder: t('viewNamePlaceholder'),
                    onChange: (event) => setTaskViewName(event.target.value),
                  }))
              : null,
            viewWritable
              ? h('button', {
                  type: 'button',
                  className: 'st-btn st-btn--secondary st-btn--sm',
                  disabled: taskViewBusy || !taskViewName.trim(),
                  onClick: () => { void saveCurrentView() },
                }, taskViewBusy ? t('savingView') : t('saveView'))
              : null,
            viewWritable && selectedView
              ? h('button', {
                  type: 'button',
                  className: 'st-btn st-btn--ghost st-btn--sm',
                  disabled: taskViewBusy || selectedViewIndex <= 0,
                  onClick: () => { void moveSelectedView('up') },
                }, t('moveViewUp'))
              : null,
            viewWritable && selectedView
              ? h('button', {
                  type: 'button',
                  className: 'st-btn st-btn--ghost st-btn--sm',
                  disabled: taskViewBusy || selectedViewIndex < 0 || selectedViewIndex >= taskViews.length - 1,
                  onClick: () => { void moveSelectedView('down') },
                }, t('moveViewDown'))
              : null,
            viewWritable && selectedView
              ? h('button', {
                  type: 'button',
                  className: 'st-btn st-btn--ghost st-btn--sm',
                  disabled: taskViewBusy,
                  onClick: () => { void deleteSelectedView() },
                }, t('deleteView'))
              : null,
            viewWritable && selectedView
              ? h('button', {
                  type: 'button',
                  className: 'st-btn st-btn--ghost st-btn--sm',
                  disabled: taskViewBusy || sharedViewBusy === 'share',
                  onClick: () => { void shareSelectedTaskView() },
                }, sharedViewBusy === 'share' ? t('sharingView') : t('shareView'))
              : null)
          const sharedTaskViews = Array.isArray(data?.shared_task_views) ? data.shared_task_views : null
          const selectedSharedView = selectedSharedViewId && sharedTaskViews
            ? sharedTaskViews.find(view => view.id === selectedSharedViewId) ?? null
            : null
          const sharedBar = sharedViewsBar({
            t,
            views: sharedTaskViews,
            onSelect: applySharedTaskView,
            writable: viewWritable,
            selectedShared: selectedSharedView,
            busyAction: sharedViewBusy,
            onRemove: () => { void removeSelectedSharedTaskView() },
          })
          const statusError = taskViewError || ticketMoveError
          const statusNotice = ticketMoveNotice || taskViewNotice
          const viewStatus = statusError || statusNotice
            ? h('p', { key: 'view-status', className: statusError ? 'st-gate-error' : 'st-muted', role: statusError ? 'alert' : 'status' }, statusError || statusNotice)
            : null
          const canMoveTickets = canWrite && !hostStale
          const boardTaskById = new Map(tasks.map(task => [task.id, task]))
          const renderBoardCard = (task) => {
            const moves = canMoveTickets ? ticketMovesFor(task) : []
            const movable = moves.length > 0
            return h('div', {
              key: task.id,
              className: 'st-board-card',
              title: movable ? t('ticketMoveHint') : undefined,
              draggable: movable,
              onDragStart: movable ? (event) => {
                setDragTicketId(task.id)
                if (event.dataTransfer) {
                  event.dataTransfer.effectAllowed = 'move'
                  event.dataTransfer.setData('text/plain', task.id)
                }
              } : undefined,
              onDragEnd: movable ? () => setDragTicketId(null) : undefined,
            },
              renderTaskRow(task),
              movable
                ? h('label', { className: 'st-board-move' },
                    h('span', { className: 'st-sr-only' }, t('ticketMoveLabel')),
                    h('select', {
                      className: 'st-input st-select',
                      value: '',
                      disabled: Boolean(ticketMoving),
                      'aria-label': t('ticketMoveLabel'),
                      onChange: (event) => {
                        const target = event.target.value
                        if (target) beginTicketMove(task, target)
                      },
                    },
                      h('option', { value: '' }, t('ticketMovePlaceholder')),
                      ...moves.map(move => h('option', { key: move.target, value: move.target }, `${t('ticketMoveTo')} ${statusLabel(move.target)}`))))
                : null)
          }
          const handleBoardDragOver = (event) => {
            if (!canMoveTickets) return
            event.preventDefault()
            if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
          }
          const handleBoardDrop = (event, target) => {
            if (!canMoveTickets) return
            event.preventDefault()
            let draggedId = ''
            try {
              draggedId = event.dataTransfer ? event.dataTransfer.getData('text/plain') : ''
            } catch (error) {
              draggedId = ''
            }
            const task = boardTaskById.get(draggedId || dragTicketId)
            setDragTicketId(null)
            if (!task || task.status === target) return
            const move = ticketMovesFor(task).find(item => item.target === target)
            if (!move) {
              setTaskViewError('')
              setTaskViewNotice('')
              setTicketMoveNotice('')
              setTicketMoveError(t('ticketMoveInvalid'))
              return
            }
            beginTicketMove(task, target)
          }
          const boardColumns = taskLayout === 'board'
            ? statusDefs.filter(([key]) => taskStatusFilter === 'all' || key === taskStatusFilter)
            : []
          const board = taskLayout === 'board'
            ? h('div', { key: 'task-board', className: 'st-task-board' },
                ...boardColumns.map(([key, label]) => {
                  const columnTasks = visibleTasks.filter(task => task.status === key)
                  return h('section', {
                    key,
                    className: 'st-board-col',
                    'aria-label': `${label} · ${columnTasks.length}`,
                    onDragOver: canMoveTickets ? handleBoardDragOver : undefined,
                    onDrop: canMoveTickets ? (event) => handleBoardDrop(event, key) : undefined,
                  },
                    h('div', { className: 'st-board-col-head' },
                      h('h4', { className: 'st-board-col-title' }, label),
                      h('span', { className: 'st-board-count' }, String(columnTasks.length))),
                    columnTasks.length === 0
                      ? h('p', { className: 'st-board-empty' }, t('boardColumnEmpty'))
                      : h('div', { className: 'st-board-cards' }, ...columnTasks.map(renderBoardCard)))
                }))
            : null
          const list = visibleTasks.length === 0
            ? h('div', { key: 'empty-filtered' }, emptyState({
                icon: 'list',
                title: t('noMatchingTasks'),
                text: t('noMatchingTasksHint'),
                action: h('button', { type: 'button', className: 'st-btn st-btn--secondary st-btn--sm', onClick: clearTaskFilters }, t('clearFilters')),
              }))
            : taskLayout === 'board'
              ? board
              : h('div', { key: 'task-scroll', className: 'st-task-scroll' },
                  h('div', { className: 'st-task-list' }, ...visibleTasks.map(renderTaskRow)))
          return [
            h('div', { key: 'stats', className: 'st-stat-grid st-task-stats' },
              ...statusDefs.map(([key, label, tone]) => {
                const value = summary[key] ?? 0
                return statTile(label, value, Number(value) > 0 ? tone : '', key)
              })),
            h('div', { key: 'list-head', className: 'st-section-head' },
              h('h3', { className: 'st-section-title' }, h(Icon, { name: 'list', size: 16 }), t('taskQueue')),
              h('div', { className: 'st-card-actions' },
                h('span', { className: 'st-muted' }, countLabel),
                canWrite
                  ? h('button', { type: 'button', className: 'st-btn st-btn--primary st-btn--sm', onClick: openTicketCreateForm }, h(Icon, { name: 'plus', size: 14 }), t('ticketCreate'))
                  : null)),
            hostStale ? banner('warn', 'alert', t('hostRestartRequired'), 'host-stale') : null,
            renderTicketCreateForm(),
            ticketCreateNotice ? h('p', { key: 'ticket-create-notice', className: 'st-muted', role: 'status' }, ticketCreateNotice) : null,
            ticketCreateError ? banner('warn', 'alert', ticketCreateError, 'ticket-create-error') : null,
            renderTicketTypeManager(),
            h('section', { key: 'ticket-controls', className: 'st-ticket-controls' },
              toolbar,
              fieldFilterPanel,
              viewBar,
              sharedBar,
              viewStatus),
            list,
            renderTicketFieldManager(),
          ]
        }

        function renderDeleteZone() {
          return null
        }

        function renderDetailOverview() {
          const activity = detailData?.activity ?? detailRole?.activity ?? {}
          const currentTasks = activity.current_tasks ?? []
          const activeTaskItems = [...(activity.current_tasks ?? []), ...(activity.recent_tasks ?? [])]
          const uniqueTasks = activeTaskItems.filter((task, index, all) => task?.id && all.findIndex((candidate) => candidate?.id === task.id) === index)
          const currentIds = new Set(currentTasks.map((task) => task.id))
          const recentTasks = uniqueTasks.filter((task) => !currentIds.has(task.id))
          const memoryChars = detailData?.memory?.chars ?? 0
          const detailMemoryNeedsCompaction = memoryNeedsCompaction(memoryChars)
          const mail = detailData?.mail ?? { pending: 0, recent: [] }
          const profile = detailRole ?? detailData?.employee ?? {}
          return [
            h('section', { key: 'employee-profile', className: 'st-card' },
              h('div', { className: 'st-card-head' },
                h('h3', { className: 'st-card-title' }, h(Icon, { name: 'team', size: 16 }), t('employeeProfile')),
                profile.is_primary_pm ? h(Badge, { tone: 'accent' }, t('pmRole')) : null),
              h('div', { className: 'st-meta-grid' },
                metaItem(t('employeeRoles'), (profile.role_names ?? []).join(' / ') || '-'),
                metaItem(t('employeeEnabled'), profile.enabled === false ? t('employeeDisabled') : t('employeeEnabled')),
                metaItem(t('model'), profile.model
                  ? `${profile.model.provider} / ${profile.model.model}${profile.model.reasoning_effort ? ` · ${profile.model.reasoning_effort}` : ''}`
                  : t('modelInherited')),
                metaItem(t('roleWakeEnabled'), profile.wake?.enabled
                  ? `${profile.wake.every_minutes ?? 30} ${t('tickUnit')}`
                  : '-'))),
            h('section', { key: 'activity', className: 'st-card' },
              h('div', { className: 'st-card-head' },
                h('h3', { className: 'st-card-title' }, h(Icon, { name: 'activity', size: 16 }), t('activity')),
                h(Badge, { tone: activityTone(activity), dot: true }, activityLabel(activity))),
              h('div', { className: 'st-meta-grid' },
                metaItem(t('taskCount'), String(activity.task_count ?? 0)),
                metaItem(t('openTaskCount'), String(activity.open_task_count ?? 0)),
                metaItem(t('lastActivity'), dateLabel(activity.last_activity_at)),
                metaItem(t('memoryChars'), h(React.Fragment, null, String(memoryChars), detailMemoryNeedsCompaction ? h(Badge, { tone: 'warn' }, t('memoryNeedsCompaction')) : null)))),
            roleStatsCard(detailData?.stats ?? detailRole?.stats, t),
            h('section', { key: 'repo-access', className: 'st-card' },
              h('h3', { className: 'st-card-title' }, t('employeeRepoAccess')),
              (data?.repos ?? []).length === 0
                ? h('p', { className: 'st-muted' }, t('reposEmpty'))
                : h('div', { className: 'st-focus-list' },
                    ...(data?.repos ?? []).map(repo => {
                      const heldRoles = profile.roles ?? []
                      let level = 'none'
                      for (const roleId of heldRoles) {
                        if ((repo.access?.write ?? []).includes(roleId)) { level = 'write'; break }
                        if (roleId === 'pm' || (repo.access?.read ?? []).includes(roleId)) level = level === 'write' ? 'write' : 'read'
                      }
                      const tone = level === 'write' ? 'accent' : level === 'read' ? 'neutral' : 'idle'
                      const label = level === 'write' ? t('reposAccessWriteLevel') : level === 'read' ? t('reposAccessReadLevel') : t('reposAccessNoneLevel')
                      return h('div', { key: `employee-repo-${repo.id}`, className: 'st-focus-item' },
                        h('div', { className: 'st-item-head' },
                          h('span', { className: 'st-item-title' }, `${repo.name} (${repo.id})`),
                          h(Badge, { tone }, label)))
                    }))),
            h('section', { key: 'charter', className: 'st-card' },
              h('h3', { className: 'st-card-title' }, t('charter')),
              h('p', { className: 'st-record-summary st-charter-text' }, detailRole?.charter ?? '-')),
            h('section', { key: 'employee-mail', className: 'st-card' },
              h('div', { className: 'st-card-head' },
                h('h3', { className: 'st-card-title' }, h(Icon, { name: 'list', size: 16 }), t('employeeMailbox')),
                h('span', { className: 'st-muted' }, `${mail.pending ?? 0} ${t('employeeUnreadMail')}`)),
              (mail.recent ?? []).length === 0
                ? h('p', { className: 'st-muted' }, t('employeeMailboxEmpty'))
                : h('div', { className: 'st-focus-list' },
                    ...(mail.recent ?? []).slice().reverse().map(message => h('div', { key: message.id, className: 'st-focus-item' },
                      h('div', { className: 'st-item-head' },
                        h('span', { className: 'st-item-title' }, message.title || message.type),
                        h(Badge, { tone: message.acked_at ? 'success' : (message.requires_ack ? 'warn' : (message.read_at ? 'neutral' : 'warn')) }, message.acked_at ? t('employeeMailAcked') : (message.requires_ack ? t('employeeMailNeedsAck') : (message.read_at ? t('read') : t('unread'))))),
                      h('div', { className: 'st-item-meta' }, message.summary),
                      h('div', { className: 'st-item-meta' }, `${message.type}${message.resource_id ? ` · ${message.resource_id}` : ''} · ${dateLabel(message.created_at)}`))))),
            h('section', { key: 'current', className: 'st-card' },
              h('div', { className: 'st-card-head' }, h('h3', { className: 'st-card-title' }, t('currentWork'))),
              currentTasks.length === 0
                ? h('p', { className: 'st-muted' }, t('noActivity'))
                : h('div', { className: 'st-focus-list' }, ...currentTasks.map(renderTaskFocusItem))),
            h('section', { key: 'recent', className: 'st-card' },
              h('div', { className: 'st-card-head' }, h('h3', { className: 'st-card-title' }, t('recentWork'))),
              recentTasks.length === 0
                ? h('p', { className: 'st-muted' }, t('noActivity'))
                : h('div', { className: 'st-focus-list' }, ...recentTasks.slice(0, 10).map(renderTaskFocusItem))),
            h('section', { key: 'my-tickets', className: 'st-card' },
              h('div', { className: 'st-card-head' },
                h('h3', { className: 'st-card-title' }, h(Icon, { name: 'list', size: 16 }), t('ticketMyTickets')),
                h('span', { className: 'st-muted' }, String((activity.assigned_tickets ?? []).length))),
              (activity.assigned_tickets ?? []).length === 0
                ? h('p', { className: 'st-muted' }, t('ticketNoAssigned'))
                : h('div', { className: 'st-focus-list' }, ...(activity.assigned_tickets ?? []).slice(0, 20).map(renderTaskFocusItem))),
            (activity.reported_tickets ?? []).length > 0
              ? h('section', { key: 'reported-tickets', className: 'st-card' },
                  h('div', { className: 'st-card-head' },
                    h('h3', { className: 'st-card-title' }, h(Icon, { name: 'list', size: 16 }), t('ticketReportedTickets')),
                    h('span', { className: 'st-muted' }, String((activity.reported_tickets ?? []).length))),
                  h('div', { className: 'st-focus-list' }, ...(activity.reported_tickets ?? []).slice(0, 20).map(renderTaskFocusItem)))
              : null,
            renderDeleteZone(),
          ]
        }

        function renderRecordsTab() {
          const records = detailData?.records ?? { items: [], total: 0, has_more: false }
          const items = records.items ?? []
          const total = records.total ?? items.length
          const range = items.length ? `0–${Math.min(items.length, total)} / ${total}` : `0 / ${total}`
          const loadingRecords = detailLoadingMore === 'records'
          const moreBusy = detailLoading || Boolean(detailLoadingMore)
          const children = [
            h('div', { key: 'head', className: 'st-section-head' },
              h('h3', { className: 'st-section-title' }, h(Icon, { name: 'book', size: 16 }), t('records')),
              h('span', { className: 'st-muted' }, range)),
          ]
          if (items.length === 0) {
            children.push(h('div', { key: 'empty' }, emptyState({ icon: 'book', title: t('noRecords') })))
            return children
          }
          children.push(h('div', { key: 'list', className: 'st-record-list' }, ...items.map(renderRecord)))
          children.push(h('div', { key: 'more', className: 'st-load-more' },
            records.has_more
              ? h('button', {
                  type: 'button',
                  className: 'st-btn st-btn--secondary st-btn--sm',
                  'aria-disabled': moreBusy,
                  'aria-busy': loadingRecords,
                  onClick: () => {
                    if (moreBusy) return
                    focusAfterLoadMoreRef.current = 'records'
                    void loadRoleDetail(detailEmployeeUid, { requestId: detailEmployeeRef.current?.requestId, appendRecords: true })
                  },
                }, loadingRecords ? t('loadingMore') : t('loadMore'))
              : h('span', { ref: recordsEndRef, tabIndex: -1, className: 'st-muted' }, t('noMore'))))
          return children
        }

        function renderMemoryTab() {
          const memory = detailData?.memory ?? { content: '', chars: 0, has_more: false }
          const loadingMemory = detailLoadingMore === 'memory'
          const moreBusy = detailLoading || Boolean(detailLoadingMore)
          const memoryOver = memoryNeedsCompaction(memory.chars ?? 0)
          const children = [
            h('div', { key: 'head', className: 'st-section-head' },
              h('h3', { className: 'st-section-title' }, h(Icon, { name: 'memory', size: 16 }), t('memory')),
              h('div', { className: 'st-memory-meta' },
                h('span', { className: 'st-muted' }, `${t('memoryChars')}: ${memory.chars ?? 0}`),
                memoryOver ? h(Badge, { tone: 'warn' }, t('memoryNeedsCompaction')) : null)),
          ]
          if (!memory.content) {
            children.push(h('div', { key: 'empty' }, emptyState({ icon: 'memory', title: t('noMemory') })))
            return children
          }
          children.push(h('div', { key: 'content', className: 'st-memory' }, memory.content))
          children.push(h('div', { key: 'more', className: 'st-load-more' },
            memory.has_more
              ? h('button', {
                  type: 'button',
                  className: 'st-btn st-btn--secondary st-btn--sm',
                  'aria-disabled': moreBusy,
                  'aria-busy': loadingMemory,
                  onClick: () => {
                    if (moreBusy) return
                    focusAfterLoadMoreRef.current = 'memory'
                    void loadRoleDetail(detailEmployeeUid, { requestId: detailEmployeeRef.current?.requestId, appendMemory: true })
                  },
                }, loadingMemory ? t('loadingMore') : t('loadMore'))
              : h('span', { ref: memoryEndRef, tabIndex: -1, className: 'st-muted' }, t('noMore'))))
          return children
        }

        function resetTemplateInteraction() {
          templatePreviewRequestRef.current += 1
          setTemplatesError('')
          setTemplatePreview(null)
          setTemplatePreviewId(null)
          setTemplatePreviewLoading(false)
          setTemplatePreviewError('')
          setTemplateDraft(null)
          setTemplateDraftError('')
          setTemplateRoleForm(null)
          setTemplateRoleError('')
          setTemplateDeleteConfirmId(null)
          setTemplateNotice('')
          setTemplateActionError('')
          setShowTemplateBeforeInit(false)
        }

        function clearTemplatePreview() {
          templatePreviewRequestRef.current += 1
          setTemplatePreview(null)
          setTemplatePreviewId(null)
          setTemplatePreviewLoading(false)
          setTemplatePreviewError('')
        }

        function clearTemplateDraft() {
          setTemplateDraft(null)
          setTemplateDraftError('')
          setTemplateRoleForm(null)
          setTemplateRoleError('')
        }

        async function loadToolLibrary(force = false) {
          if (!sessionId || toolLibraryLoading && !force) return
          const requestSession = sessionId
          setToolLibraryLoading(true)
          setToolLibraryError('')
          try {
            const result = await call('getToolLibrary', { sessionId })
            if (currentSessionRef.current === requestSession) setToolLibrary(result)
          } catch (err) {
            if (currentSessionRef.current === requestSession) {
              setToolLibraryError(`${t('toolsActionFailed')}${friendlyHostError(err instanceof Error ? err.message : String(err), t)}`)
            }
          } finally {
            if (currentSessionRef.current === requestSession) setToolLibraryLoading(false)
          }
        }

        async function loadDocumentLibrary(force = false) {
          if (!sessionId || documentLibraryLoading && !force) return
          const requestSession = sessionId
          setDocumentLibraryLoading(true)
          setDocumentLibraryError('')
          try {
            const result = await call('getDocumentLibrary', { sessionId })
            if (currentSessionRef.current === requestSession) setDocumentLibrary(result)
          } catch (err) {
            if (currentSessionRef.current === requestSession) {
              setDocumentLibraryError(`${t('documentsActionFailed')}${friendlyHostError(err instanceof Error ? err.message : String(err), t)}`)
            }
          } finally {
            if (currentSessionRef.current === requestSession) setDocumentLibraryLoading(false)
          }
        }

        async function loadDocumentDetail(documentId) {
          if (!sessionId || !documentId) return
          const requestSession = sessionId
          const requestId = ++documentDetailRequestRef.current
          setDocumentDetailLoading(true)
          setDocumentDetailError('')
          try {
            const result = await call('getDocumentDetail', { sessionId, document_id: documentId })
            if (currentSessionRef.current === requestSession && documentDetailRequestRef.current === requestId) {
              setDocumentDetail(result.document ?? null)
            }
          } catch (err) {
            if (currentSessionRef.current === requestSession && documentDetailRequestRef.current === requestId) {
              setDocumentDetail(null)
              setDocumentDetailError(`${t('documentsActionFailed')}${friendlyHostError(err instanceof Error ? err.message : String(err), t)}`)
            }
          } finally {
            if (currentSessionRef.current === requestSession && documentDetailRequestRef.current === requestId) {
              setDocumentDetailLoading(false)
            }
          }
        }

        async function loadMailboxView(force = false) {
          if (!sessionId || mailboxLoading && !force) return
          const requestSession = sessionId
          setMailboxLoading(true)
          setMailboxError('')
          try {
            const result = await call('getMailboxView', { sessionId })
            if (currentSessionRef.current === requestSession) setMailboxView(result)
          } catch (err) {
            if (currentSessionRef.current === requestSession) {
              setMailboxError(`${t('mailboxActionFailed')}${friendlyHostError(err instanceof Error ? err.message : String(err), t)}`)
            }
          } finally {
            if (currentSessionRef.current === requestSession) setMailboxLoading(false)
          }
        }

        function documentFoldersFor(ownerUid) {
          return (documentLibrary?.folders ?? [])
            .filter(folder => folder.owner_uid === ownerUid)
            .slice()
            .sort((a, b) => String(a.folder_path_text || a.name).localeCompare(String(b.folder_path_text || b.name), 'zh-Hans-CN')
              || String(a.id).localeCompare(String(b.id)))
        }

        function documentFolderWithinLocal(folders, candidateId, ancestorId) {
          const byId = new Map(folders.map(folder => [folder.id, folder]))
          const seen = new Set()
          let current = byId.get(candidateId)
          while (current && !seen.has(current.id)) {
            if (current.id === ancestorId) return true
            seen.add(current.id)
            current = byId.get(current.parent_folder_id)
          }
          return false
        }

        function expandDocumentTreePath(ownerUid, folderId = '', library = documentLibrary) {
          if (!ownerUid) return
          const next = { [`employee:${ownerUid}`]: true }
          const folders = library?.folders ?? []
          const byId = new Map(folders.map(folder => [folder.id, folder]))
          const seen = new Set()
          let current = folderId ? byId.get(folderId) : null
          while (current && !seen.has(current.id)) {
            seen.add(current.id)
            next[`folder:${current.id}`] = true
            current = current.parent_folder_id ? byId.get(current.parent_folder_id) : null
          }
          setDocumentTreeExpanded(previous => ({ ...previous, ...next }))
        }

        function selectDocumentTree(ownerUid, folderId = '') {
          setDocumentOwnerUid(ownerUid)
          setDocumentFolderId(folderId)
          setDocumentDetail(null)
          setDocumentDetailLoading(false)
          setDocumentDetailError('')
          setDocumentNotice('')
          setDocumentActionError('')
          setDocumentForm(null)
          setDocumentFormError('')
          setDocumentConfirm(null)
          documentDetailRequestRef.current += 1
          expandDocumentTreePath(ownerUid, folderId)
        }

        function toggleDocumentTreeNode(key) {
          setDocumentTreeExpanded(previous => ({
            ...previous,
            [key]: previous[key] === undefined ? false : !previous[key],
          }))
        }

        function openDocument(documentId) {
          const document = (documentLibrary?.documents ?? []).find(item => item.id === documentId)
          if (document) {
            setDocumentOwnerUid(document.owner_uid)
            setDocumentFolderId(document.folder_id || '')
            expandDocumentTreePath(document.owner_uid, document.folder_id || '')
          }
          setDocumentNotice('')
          setDocumentActionError('')
          setDocumentDetailError('')
          setDocumentForm(null)
          setDocumentFormError('')
          setDocumentConfirm(null)
          setDocumentDetail(null)
          void loadDocumentDetail(documentId)
        }

        function closeDocumentDetail() {
          documentDetailRequestRef.current += 1
          setDocumentDetail(null)
          setDocumentDetailLoading(false)
          setDocumentDetailError('')
        }

        function toggleMailboxMessage(mailId) {
          setMailboxExpanded(previous => ({ ...previous, [mailId]: !previous[mailId] }))
        }

        function clearDocumentMessages() {
          setDocumentNotice('')
          setDocumentActionError('')
          setDocumentFormError('')
          setDocumentDetailError('')
        }

        function newDocumentForm(ownerUid, folderId) {
          clearDocumentMessages()
          setDocumentConfirm(null)
          setDocumentForm({
            type: 'document',
            mode: 'create',
            document_id: null,
            owner_uid: ownerUid,
            folder_id: folderId,
            title: '',
            content: '',
          })
        }

        function editDocumentForm() {
          if (!documentDetail) return
          clearDocumentMessages()
          setDocumentConfirm(null)
          setDocumentForm({
            type: 'document',
            mode: 'edit',
            document_id: documentDetail.id,
            owner_uid: documentDetail.owner_uid,
            folder_id: documentDetail.folder_id ?? '',
            title: documentDetail.title,
            content: documentDetail.content ?? '',
          })
        }

        function newFolderForm(ownerUid, parentFolderId) {
          clearDocumentMessages()
          setDocumentConfirm(null)
          setDocumentForm({
            type: 'folder',
            mode: 'create',
            folder_id: null,
            owner_uid: ownerUid,
            parent_folder_id: parentFolderId,
            name: '',
          })
        }

        function editFolderForm(folder) {
          clearDocumentMessages()
          setDocumentConfirm(null)
          setDocumentForm({
            type: 'folder',
            mode: 'edit',
            folder_id: folder.id,
            owner_uid: folder.owner_uid,
            parent_folder_id: folder.parent_folder_id ?? '',
            name: folder.name,
          })
        }

        function shareDocumentForm() {
          if (!documentDetail) return
          clearDocumentMessages()
          setDocumentConfirm(null)
          setDocumentForm({
            type: 'share',
            document_id: documentDetail.id,
            owner_uid: documentDetail.owner_uid,
            title: documentDetail.title,
            employee_uids: (documentDetail.shared_with ?? []).map(item => item.employee_uid),
          })
        }

        function updateDocumentFormField(field, value) {
          setDocumentForm(previous => previous ? { ...previous, [field]: value } : previous)
        }

        function updateDocumentFormOwner(ownerUid) {
          setDocumentForm(previous => {
            if (!previous) return previous
            if (previous.type === 'document') {
              return {
                ...previous,
                owner_uid: ownerUid,
                ...(previous.mode === 'create' ? { folder_id: '' } : {}),
              }
            }
            if (previous.type === 'folder') {
              return {
                ...previous,
                owner_uid: ownerUid,
                ...(previous.mode === 'create' ? { parent_folder_id: '' } : {}),
              }
            }
            return previous
          })
        }

        function toggleDocumentShare(employeeUid, checked) {
          setDocumentForm(previous => {
            if (!previous || previous.type !== 'share') return previous
            const selected = new Set(previous.employee_uids ?? [])
            if (checked) selected.add(employeeUid)
            else selected.delete(employeeUid)
            return { ...previous, employee_uids: [...selected].sort() }
          })
        }

        async function saveDocumentForm() {
          const form = documentForm
          if (!form || form.type !== 'document') return
          const requestSession = sessionId
          setDocumentBusy('save_document')
          setDocumentFormError('')
          setDocumentActionError('')
          try {
            const payload = {
              sessionId,
              owner_uid: form.owner_uid,
              folder_id: form.folder_id,
              title: form.title,
              content: form.content,
            }
            if (form.mode === 'edit' && form.document_id) payload.document_id = form.document_id
            const result = await call('saveDocument', payload)
            if (currentSessionRef.current !== requestSession) return
            if (result.document_library) setDocumentLibrary(result.document_library)
            if (documentOwnerUid) {
              setDocumentOwnerUid(form.owner_uid)
              setDocumentFolderId(form.folder_id ?? '')
              expandDocumentTreePath(form.owner_uid, form.folder_id ?? '', result.document_library)
            }
            setDocumentForm(null)
            setDocumentNotice(t('documentsSavedNotice'))
            if (result.document?.id) void loadDocumentDetail(result.document.id)
          } catch (err) {
            if (currentSessionRef.current === requestSession) {
              setDocumentFormError(friendlyHostError(err instanceof Error ? err.message : String(err), t))
            }
          } finally {
            if (currentSessionRef.current === requestSession) setDocumentBusy('')
          }
        }

        async function saveDocumentFolderForm() {
          const form = documentForm
          if (!form || form.type !== 'folder') return
          const requestSession = sessionId
          setDocumentBusy('save_folder')
          setDocumentFormError('')
          setDocumentActionError('')
          try {
            const payload = {
              sessionId,
              owner_uid: form.owner_uid,
              parent_folder_id: form.parent_folder_id,
              name: form.name,
            }
            if (form.mode === 'edit' && form.folder_id) payload.folder_id = form.folder_id
            const result = await call('saveDocumentFolder', payload)
            if (currentSessionRef.current !== requestSession) return
            if (result.document_library) setDocumentLibrary(result.document_library)
            setDocumentOwnerUid(form.owner_uid)
            const targetFolderId = form.mode === 'create' && result.folder?.id ? result.folder.id : form.folder_id
            if (targetFolderId) setDocumentFolderId(targetFolderId)
            expandDocumentTreePath(form.owner_uid, targetFolderId ?? '', result.document_library)
            setDocumentDetail(null)
            setDocumentDetailLoading(false)
            setDocumentForm(null)
            setDocumentNotice(t('documentsFolderSavedNotice'))
          } catch (err) {
            if (currentSessionRef.current === requestSession) {
              setDocumentFormError(friendlyHostError(err instanceof Error ? err.message : String(err), t))
            }
          } finally {
            if (currentSessionRef.current === requestSession) setDocumentBusy('')
          }
        }

        async function saveDocumentShareForm() {
          const form = documentForm
          if (!form || form.type !== 'share') return
          const requestSession = sessionId
          setDocumentBusy('save_share')
          setDocumentFormError('')
          setDocumentActionError('')
          try {
            const result = await call('setDocumentShares', {
              sessionId,
              document_id: form.document_id,
              employee_uids: form.employee_uids ?? [],
            })
            if (currentSessionRef.current !== requestSession) return
            if (result.document_library) setDocumentLibrary(result.document_library)
            setDocumentForm(null)
            setDocumentNotice(t('documentsSharedNotice'))
            void loadDocumentDetail(form.document_id)
          } catch (err) {
            if (currentSessionRef.current === requestSession) {
              setDocumentFormError(friendlyHostError(err instanceof Error ? err.message : String(err), t))
            }
          } finally {
            if (currentSessionRef.current === requestSession) setDocumentBusy('')
          }
        }

        async function confirmDocumentDelete() {
          const confirm = documentConfirm
          if (!confirm) return
          const requestSession = sessionId
          setDocumentBusy('delete_document')
          setDocumentActionError('')
          try {
            const result = confirm.type === 'folder'
              ? await call('deleteDocumentFolder', { sessionId, folder_id: confirm.id })
              : await call('deleteDocument', { sessionId, document_id: confirm.id })
            if (currentSessionRef.current !== requestSession) return
            if (result.document_library) setDocumentLibrary(result.document_library)
            setDocumentConfirm(null)
            if (confirm.type === 'folder') {
              setDocumentFolderId(confirm.parent_folder_id ?? '')
              expandDocumentTreePath(documentOwnerUid, confirm.parent_folder_id ?? '', result.document_library)
              setDocumentNotice(t('documentsFolderDeletedNotice'))
            } else {
              documentDetailRequestRef.current += 1
              setDocumentDetail(null)
              setDocumentDetailLoading(false)
              setDocumentNotice(t('documentsDeletedNotice'))
            }
          } catch (err) {
            if (currentSessionRef.current === requestSession) {
              setDocumentActionError(`${t('documentsActionFailed')}${friendlyHostError(err instanceof Error ? err.message : String(err), t)}`)
            }
          } finally {
            if (currentSessionRef.current === requestSession) setDocumentBusy('')
          }
        }

        function stepToolChoices() {
          return [...(toolLibrary?.available_for_steps ?? []), ...(toolLibrary?.available_pipelines ?? [])]
        }

        function newToolForm() {
          setToolNotice('')
          setToolActionError('')
          setToolConfirm(null)
          setToolFormError('')
          const firstStepTool = stepToolChoices()[0]?.tool_id ?? ''
          setToolForm({
            originalId: null,
            tool_id: '',
            kind: 'script',
            name: '',
            description: '',
            risk: 'read',
            timeout_ms: 30000,
            input_schema_text: JSON.stringify({ type: 'object', properties: {}, required: [], additionalProperties: false }, null, 2),
            source: '',
            steps: [{ tool_id: firstStepTool, input_text: '{}' }],
          })
        }

        function editToolDraft(draft) {
          setToolNotice('')
          setToolActionError('')
          setToolConfirm(null)
          setToolFormError('')
          setToolForm({
            originalId: draft.tool_id,
            tool_id: draft.tool_id,
            kind: draft.kind ?? 'script',
            name: draft.name ?? '',
            description: draft.description ?? '',
            risk: draft.risk ?? 'read',
            timeout_ms: draft.timeout_ms ?? 30000,
            input_schema_text: JSON.stringify(draft.input_schema ?? { type: 'object', properties: {} }, null, 2),
            source: draft.source ?? '',
            steps: (draft.steps ?? []).length > 0
              ? draft.steps.map(step => ({ tool_id: step.tool_id, input_text: JSON.stringify(step.input ?? {}, null, 2) }))
              : [{ tool_id: stepToolChoices()[0]?.tool_id ?? '', input_text: '{}' }],
          })
        }

        function updateToolFormField(key, value) {
          setToolForm(previous => previous ? { ...previous, [key]: value } : previous)
          setToolFormError('')
        }

        function updateToolStep(index, key, value) {
          setToolForm(previous => previous
            ? { ...previous, steps: previous.steps.map((step, i) => i === index ? { ...step, [key]: value } : step) }
            : previous)
          setToolFormError('')
        }

        function addToolStep() {
          setToolForm(previous => {
            if (!previous || previous.steps.length >= 8) return previous
            return { ...previous, steps: [...previous.steps, { tool_id: stepToolChoices()[0]?.tool_id ?? '', input_text: '{}' }] }
          })
          setToolFormError('')
        }

        function removeToolStep(index) {
          setToolForm(previous => previous && previous.steps.length > 1
            ? { ...previous, steps: previous.steps.filter((_step, i) => i !== index) }
            : previous)
          setToolFormError('')
        }

        async function readToolSourceFile(event) {
          const file = event?.target?.files?.[0]
          if (!file) return
          if (file.size > 200000) {
            setToolFormError(t('toolsActionFailed') + '200000 bytes max')
            return
          }
          try {
            const text = await file.text()
            setToolForm(previous => {
              if (!previous) return previous
              const base = file.name.replace(/\.[^.]+$/, '')
              const slug = base.toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^[^a-z]+/, '').slice(0, 48)
              return {
                ...previous,
                source: text,
                name: previous.name || base.slice(0, 80),
                tool_id: previous.tool_id || slug,
              }
            })
            setToolFormError('')
          } catch (err) {
            setToolFormError(t('toolsActionFailed') + (err instanceof Error ? err.message : String(err)))
          }
        }

        async function saveToolForm() {
          if (!sessionId || !toolForm || toolBusy) return
          const toolId = toolForm.tool_id.trim()
          const name = toolForm.name.trim()
          const description = toolForm.description.trim()
          const kind = toolForm.kind === 'pipeline' ? 'pipeline' : 'script'
          const timeoutMs = Number(toolForm.timeout_ms)
          if (!/^[a-z][a-z0-9_-]{0,47}$/.test(toolId)) {
            setToolFormError(t('toolsInvalidToolId'))
            return
          }
          if (!name || !description) {
            setToolFormError(t('toolsMissingFields'))
            return
          }
          if (kind === 'script' && !toolForm.source.trim()) {
            setToolFormError(t('toolsSourceRequired'))
            return
          }
          if (kind === 'script' && (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 300000)) {
            setToolFormError(t('toolsActionFailed') + 'timeout_ms 1000-300000')
            return
          }
          let schema
          try {
            schema = JSON.parse(toolForm.input_schema_text)
            if (!schema || typeof schema !== 'object' || Array.isArray(schema)) throw new Error('not an object')
          } catch {
            setToolFormError(t('toolsInvalidSchema'))
            return
          }
          let steps = null
          if (kind === 'pipeline') {
            const tools = stepToolChoices()
            if (tools.length === 0) {
              setToolFormError(t('toolsStepsNeedTools'))
              return
            }
            steps = []
            for (const step of toolForm.steps ?? []) {
              let input
              try {
                input = JSON.parse(step.input_text)
                if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('not an object')
              } catch {
                setToolFormError(t('toolsInvalidSteps'))
                return
              }
              if (!step.tool_id) {
                setToolFormError(t('toolsInvalidSteps'))
                return
              }
              steps.push({ tool_id: step.tool_id, input })
            }
            if (steps.length === 0) {
              setToolFormError(t('toolsInvalidSteps'))
              return
            }
          }
          setToolBusy('save')
          setToolFormError('')
          setToolActionError('')
          setToolNotice('')
          const requestSession = sessionId
          try {
            const payload = {
              sessionId,
              tool_id: toolId,
              kind,
              name,
              description,
              input_schema: schema,
            }
            if (kind === 'pipeline') payload.steps = steps
            else {
              payload.risk = toolForm.risk === 'write' ? 'write' : 'read'
              payload.timeout_ms = timeoutMs
              payload.source = toolForm.source
            }
            const result = await call('saveToolDraft', payload)
            if (currentSessionRef.current !== requestSession) return
            if (result?.tool_library) setToolLibrary(result.tool_library)
            setToolForm(null)
            setToolNotice(t('toolsSavedNotice'))
          } catch (err) {
            if (currentSessionRef.current === requestSession) {
              setToolFormError(t('toolsActionFailed') + friendlyHostError(err instanceof Error ? err.message : String(err), t))
            }
          } finally {
            if (currentSessionRef.current === requestSession) setToolBusy('')
          }
        }

        async function runToolAction(busyKey, endpoint, payload, noticeKey) {
          if (!sessionId || toolBusy) return
          setToolBusy(busyKey)
          setToolActionError('')
          setToolNotice('')
          const requestSession = sessionId
          try {
            const result = await call(endpoint, { sessionId, ...payload })
            if (currentSessionRef.current !== requestSession) return
            if (result?.tool_library) setToolLibrary(result.tool_library)
            setToolConfirm(null)
            setToolNotice(t(noticeKey))
          } catch (err) {
            if (currentSessionRef.current === requestSession) {
              setToolActionError(`${t('toolsActionFailed')}${friendlyHostError(err instanceof Error ? err.message : String(err), t)}`)
            }
          } finally {
            if (currentSessionRef.current === requestSession) setToolBusy('')
          }
        }

        async function toggleToolGrant(tool, employeeUid, checked) {
          if (!sessionId || toolBusy) return
          const current = Array.isArray(tool.granted_employee_uids) ? tool.granted_employee_uids : []
          const next = checked
            ? [...new Set([...current, employeeUid])]
            : current.filter(uid => uid !== employeeUid)
          await runToolAction('grant', 'setToolGrants', { tool_id: tool.tool_id, employee_uids: next }, 'toolsGrantsSavedNotice')
        }

        async function loadTemplates() {
          const requestId = ++templateLoadRequestRef.current
          setTemplatesLoading(true)
          setTemplatesError('')
          try {
            const result = await call('listTemplates', {})
            if (requestId !== templateLoadRequestRef.current) return
            setTemplates(Array.isArray(result?.templates) ? result.templates : [])
            setTemplatesCustomError(result?.custom_error || '')
          } catch (err) {
            if (requestId === templateLoadRequestRef.current) {
              setTemplatesError(err instanceof Error ? err.message : String(err))
            }
          } finally {
            if (requestId === templateLoadRequestRef.current) setTemplatesLoading(false)
          }
        }

        async function loadTemplatePreview(templateId) {
          if (!templateId) return
          if (!sessionId) {
            setTemplatePreviewError(t('sessionMissing'))
            return
          }
          const requestId = ++templatePreviewRequestRef.current
          setTemplatePreviewId(templateId)
          setTemplatePreview(null)
          setTemplatePreviewLoading(true)
          setTemplatePreviewError('')
          setTemplateNotice('')
          setTemplateActionError('')
          setTemplateDeleteConfirmId(null)
          try {
            const result = await call('previewTemplate', { sessionId, template_id: templateId })
            if (requestId !== templatePreviewRequestRef.current || currentSessionRef.current !== sessionId) return
            setTemplatePreview(result)
          } catch (err) {
            if (requestId === templatePreviewRequestRef.current && currentSessionRef.current === sessionId) {
              setTemplatePreviewError(err instanceof Error ? err.message : String(err))
            }
          } finally {
            if (requestId === templatePreviewRequestRef.current) setTemplatePreviewLoading(false)
          }
        }

        async function applyTemplateById(templateId) {
          if (!templateId || !sessionId || busy) return
          setBusy('applyTemplate')
          setTemplatePreviewError('')
          setTemplateActionError('')
          setTemplateNotice('')
          setError('')
          setNotice('')
          try {
            const result = await call('applyTemplate', { sessionId, template_id: templateId })
            if (currentSessionRef.current !== sessionId) return
            setData(result.panel)
            setShowTemplateBeforeInit(false)
            clearTemplatePreview()
            restoreEditFocusRef.current = false
            setEditing(false)
            setEditingEmployeeUid(null)
            setFormError('')
            if (detailEmployeeUid) closeRoleDetail()
            setMainPanelHeight(null)
            setDetailPanelHeight(null)
            if (result.title && result.title.applied === false) setTemplateNotice(t('titleNotApplied'))
            else setTemplateNotice(t('templateApplied'))
          } catch (err) {
            if (currentSessionRef.current === sessionId) {
              setTemplateActionError(err instanceof Error ? err.message : String(err))
            }
          } finally {
            if (currentSessionRef.current === sessionId) setBusy('')
          }
        }

        async function deleteCustomTemplate(templateId) {
          if (!templateId || !sessionId || busy) return
          setBusy('deleteTemplate')
          setTemplateActionError('')
          setTemplateNotice('')
          setError('')
          try {
            await call('deleteTemplate', { sessionId, template_id: templateId })
            if (currentSessionRef.current !== sessionId) return
            setTemplateDeleteConfirmId(null)
            if (templatePreview?.template_id === templateId) clearTemplatePreview()
            setTemplateNotice(t('templateDeleted'))
            await loadTemplates()
          } catch (err) {
            if (currentSessionRef.current === sessionId) {
              setTemplateActionError(err instanceof Error ? err.message : String(err))
            }
          } finally {
            if (currentSessionRef.current === sessionId) setBusy('')
          }
        }

        function startTemplateDraftFromTemplate(template, copy) {
          const roles = Object.entries(template.roles ?? {}).map(([roleId, role]) => ({
            role: roleId,
            name: role.name,
            assignable: role.assignable,
            charter: role.charter,
            model: role.model ? { ...role.model } : null,
          }))
          setTemplateDraft({
            id: copy ? null : template.id,
            name: copy ? `${template.name} ${t('templateCopySuffix')}` : template.name,
            description: template.description || '',
            roles,
            default_steps: [...(template.default_steps ?? [])],
            ticket_types: Array.isArray(template.ticket_types) ? structuredClone(template.ticket_types) : [],
          })
          setTemplateDraftError('')
          setTemplateRoleForm(null)
          setTemplateRoleError('')
          setTemplateNotice('')
          setTemplateActionError('')
          setTemplateDeleteConfirmId(null)
          clearTemplatePreview()
        }

        function startTemplateDraftFromCurrentTeam() {
          if (!data?.initialized || !canWrite) return
          const roles = data.roles.map((role) => ({
            role: role.role,
            name: role.name,
            assignable: role.assignable,
            charter: role.charter,
            model: role.model ? { ...role.model } : null,
          }))
          setTemplateDraft({
            id: null,
            name: `${data.project?.name || data.workspace_title || ''} ${t('templateCurrentTeamSuffix')}`.trim(),
            description: '',
            roles,
            default_steps: [...(data.default_steps ?? [])],
            ticket_types: Array.isArray(data.ticket_types) ? structuredClone(data.ticket_types) : [],
          })
          setTemplateDraftError('')
          setTemplateRoleForm(null)
          setTemplateRoleError('')
          setTemplateNotice('')
          setTemplateActionError('')
          setTemplateDeleteConfirmId(null)
          clearTemplatePreview()
        }

        function cancelTemplateDraft() {
          if (busy) return
          clearTemplateDraft()
          setTemplateActionError('')
          setTemplateNotice('')
        }

        function updateTemplateDraftField(key, value) {
          setTemplateDraft((previous) => previous ? { ...previous, [key]: value } : previous)
          setTemplateDraftError('')
        }

        function openTemplateRoleForm(index) {
          if (!templateDraft || busy || templateRoleForm) return
          const source = index === null ? null : templateDraft.roles[index]
          setTemplateRoleForm({
            index: index === null ? null : index,
            role: source?.role ?? '',
            name: source?.name ?? '',
            charter: source?.charter ?? '',
            assignable: source ? Boolean(source.assignable) : true,
            inherit: source ? !source.model : true,
            provider: source?.model?.provider ?? '',
            modelId: source?.model?.model ?? '',
            effort: source?.model?.reasoning_effort ?? '',
          })
          setTemplateRoleError('')
          setTemplateDraftError('')
        }

        function cancelTemplateRoleForm() {
          setTemplateRoleForm(null)
          setTemplateRoleError('')
        }

        function updateTemplateRoleFormField(key, value) {
          setTemplateRoleForm((previous) => previous ? { ...previous, [key]: value } : previous)
          setTemplateRoleError('')
        }

        function saveTemplateRoleToDraft() {
          if (!templateDraft || !templateRoleForm || busy) return
          const roleId = templateRoleForm.role.trim()
          if (!/^[a-z][a-z0-9_-]{0,31}$/.test(roleId)) {
            setTemplateRoleError(t('invalidRoleId'))
            return
          }
          if (!templateRoleForm.name.trim() || !templateRoleForm.charter.trim()) {
            setTemplateRoleError(t('requiredRole'))
            return
          }
          if (templateRoleForm.index === null && templateDraft.roles.some((role) => role.role === roleId)) {
            setTemplateRoleError(t('templateRoleDuplicate'))
            return
          }
          let model = null
          if (!templateRoleForm.inherit) {
            const provider = templateRoleForm.provider.trim()
            const modelId = templateRoleForm.modelId.trim()
            if (!provider || !modelId) {
              setTemplateRoleError(t('requiredModel'))
              return
            }
            model = {
              provider,
              model: modelId,
              ...(templateRoleForm.effort.trim() ? { reasoning_effort: templateRoleForm.effort.trim() } : {}),
            }
          }
          const nextRole = {
            role: roleId,
            name: templateRoleForm.name.trim(),
            charter: templateRoleForm.charter.trim(),
            assignable: roleId === 'pm' ? false : Boolean(templateRoleForm.assignable),
            model,
          }
          const nextRoles = templateRoleForm.index === null
            ? [...templateDraft.roles, nextRole]
            : templateDraft.roles.map((role, index) => index === templateRoleForm.index ? nextRole : role)
          let nextSteps = templateDraft.default_steps.filter((step) => step !== roleId)
          if (templateRoleForm.index === null && nextRole.assignable && !nextSteps.includes(roleId) && nextSteps.length < 16) {
            nextSteps.push(roleId)
          }
          if (nextRole.assignable) {
            const original = templateDraft.default_steps
            nextSteps = original.filter((step) => step !== roleId)
            if (templateRoleForm.index === null && nextSteps.length < 16) nextSteps.push(roleId)
            else if (templateRoleForm.index !== null && original.includes(roleId)) {
              const position = original.indexOf(roleId)
              nextSteps.splice(position, 0, roleId)
            }
          } else {
            nextSteps = templateDraft.default_steps.filter((step) => step !== roleId)
          }
          setTemplateDraft({
            ...templateDraft,
            roles: nextRoles,
            default_steps: nextSteps,
          })
          setTemplateDraftError('')
          setTemplateRoleForm(null)
          setTemplateRoleError('')
        }

        function deleteTemplateRoleFromDraft(index) {
          if (!templateDraft || busy || templateRoleForm) return
          const role = templateDraft.roles[index]
          if (!role) return
          if (role.role === 'pm') {
            setTemplateDraftError(t('deleteRolePmProtected'))
            return
          }
          const remaining = templateDraft.roles.filter((_, roleIndex) => roleIndex !== index)
          if (!remaining.some((candidate) => candidate.assignable)) {
            setTemplateDraftError(t('templateLastAssignable'))
            return
          }
          setTemplateDraft({
            ...templateDraft,
            roles: remaining,
            default_steps: templateDraft.default_steps.filter((step) => step !== role.role),
          })
          setTemplateDraftError('')
        }

        function moveTemplateStep(index, delta) {
          if (!templateDraft || busy) return
          const nextIndex = index + delta
          if (nextIndex < 0 || nextIndex >= templateDraft.default_steps.length) return
          const steps = [...templateDraft.default_steps]
          const [moved] = steps.splice(index, 1)
          steps.splice(nextIndex, 0, moved)
          setTemplateDraft({ ...templateDraft, default_steps: steps })
        }

        function removeTemplateStep(index) {
          if (!templateDraft || busy) return
          setTemplateDraft({
            ...templateDraft,
            default_steps: templateDraft.default_steps.filter((_, stepIndex) => stepIndex !== index),
          })
        }

        function addTemplateStep(roleId) {
          if (!templateDraft || busy || !roleId || templateDraft.default_steps.includes(roleId)) return
          if (templateDraft.default_steps.length >= 16) return
          setTemplateDraft({
            ...templateDraft,
            default_steps: [...templateDraft.default_steps, roleId],
          })
        }

        async function saveTemplateDraft() {
          if (!templateDraft || !sessionId || busy) return
          if (!templateDraft.name.trim()) {
            setTemplateDraftError(t('templateNameRequired'))
            return
          }
          if (templateDraft.default_steps.length === 0) {
            setTemplateDraftError(t('templateFlowRequired'))
            return
          }
          const roles = {}
          for (const role of templateDraft.roles) {
            roles[role.role] = {
              name: role.name,
              assignable: role.role === 'pm' ? false : Boolean(role.assignable),
              charter: role.charter,
              model: role.model ?? null,
            }
          }
          const assignableRoleIds = new Set(templateDraft.roles.filter(role => role.role !== 'pm' && role.assignable !== false).map(role => role.role))
          const draftTicketTypes = Array.isArray(templateDraft.ticket_types)
            ? templateDraft.ticket_types.map(type => {
                const steps = (Array.isArray(type.steps) ? type.steps : []).filter(roleId => assignableRoleIds.has(roleId))
                return {
                  ...type,
                  steps: steps.length > 0 ? steps : [...templateDraft.default_steps].filter(roleId => assignableRoleIds.has(roleId)),
                }
              }).filter(type => type.steps.length > 0)
            : null
          const payload = {
            sessionId,
            name: templateDraft.name.trim(),
            description: (templateDraft.description || '').trim(),
            roles,
            default_steps: [...templateDraft.default_steps],
            ...(Array.isArray(draftTicketTypes) && draftTicketTypes.length > 0 ? { ticket_types: draftTicketTypes } : {}),
            ...(templateDraft.id ? { template_id: templateDraft.id } : {}),
          }
          setBusy('saveTemplate')
          setTemplateDraftError('')
          setTemplateActionError('')
          setTemplateNotice('')
          try {
            await call('saveTemplate', payload)
            if (currentSessionRef.current !== sessionId) return
            clearTemplateDraft()
            setTemplateNotice(t('templateSaved'))
            await loadTemplates()
          } catch (err) {
            if (currentSessionRef.current === sessionId) {
              setTemplateDraftError(err instanceof Error ? err.message : String(err))
            }
          } finally {
            if (currentSessionRef.current === sessionId) setBusy('')
          }
        }

        function templateDraftRoleName(roleId) {
          const role = templateDraft?.roles?.find((candidate) => candidate.role === roleId)
          return role?.name ?? roleId
        }

        function templateCurrentRoleName(roleId) {
          const role = (data?.roles ?? []).find((candidate) => candidate.role === roleId)
          return role?.name ?? roleId
        }

        function templateFieldLabel(field) {
          switch (field) {
            case 'name': return t('name')
            case 'charter': return t('charter')
            case 'assignable': return t('assignable')
            case 'model': return t('model')
            default: return field
          }
        }

        function renderTemplateDiffRow(key, label, values) {
          if (!values || values.length === 0) return null
          return h('div', { key, className: 'st-template-diff-row' },
            h('span', { className: 'st-template-diff-label' }, label),
            h('div', { className: 'st-template-diff-values' }, ...values))
        }

        function renderTemplatePreview() {
          if (!templatePreviewId && !templatePreview && !templatePreviewLoading && !templatePreviewError) return null
          if (templatePreviewLoading) {
            return h('section', { key: 'template-preview', className: 'st-card' },
              h('div', { className: 'st-loader', role: 'status' },
                h('span', { className: 'st-spinner', 'aria-hidden': true }),
                h('span', {}, t('templatePreviewLoading'))))
          }
          if (templatePreviewError) {
            return h('section', { key: 'template-preview', className: 'st-card' },
              alertNode(templatePreviewError, 'template-preview-error'),
              h('div', { className: 'st-template-preview-actions' },
                h('button', {
                  type: 'button',
                  className: 'st-btn st-btn--secondary st-btn--sm',
                  onClick: () => { void loadTemplatePreview(templatePreviewId) },
                  disabled: Boolean(busy),
                }, h(Icon, { name: 'refresh', size: 14 }), t('refresh')),
                h('button', {
                  type: 'button',
                  className: 'st-btn st-btn--ghost st-btn--sm',
                  onClick: clearTemplatePreview,
                  disabled: Boolean(busy),
                }, t('cancel'))))
          }
          if (!templatePreview) return null
          const preview = templatePreview
          const template = (templates ?? []).find((item) => item.id === preview.template_id)
          const previewRoleName = (roleId) => template?.roles?.[roleId]?.name ?? templateCurrentRoleName(roleId)
          const chip = (key, text, tone) => h('span', { key, className: `st-template-chip${tone ? ` st-template-chip--${tone}` : ''}` }, text)
          const added = (preview.roles_added ?? []).map((roleId) => chip(`add-${roleId}`, `+ ${previewRoleName(roleId)} (${roleId})`, 'add'))
          const removed = (preview.roles_removed ?? []).map((roleId) => chip(`remove-${roleId}`, `− ${templateCurrentRoleName(roleId)} (${roleId})`, 'remove'))
          const kept = (preview.roles_kept ?? []).map((roleId) => chip(`keep-${roleId}`, templateCurrentRoleName(roleId) + ` (${roleId})`, null))
          const changed = (preview.roles_updated ?? []).map((entry) => chip(
            `update-${entry.role}`,
            `${previewRoleName(entry.role)} (${entry.role}): ${(entry.fields ?? []).map(templateFieldLabel).join(' · ')}`,
            null))
          const beforeSteps = (preview.default_steps_before ?? []).map((roleId) => chip(`before-${roleId}`, templateCurrentRoleName(roleId), null))
          const afterSteps = (preview.default_steps_after ?? []).map((roleId) => chip(`after-${roleId}`, previewRoleName(roleId), null))
          const typeAdded = (preview.ticket_types_added ?? []).map((key) => chip(`type-add-${key}`, `+ ${key}`, 'add'))
          const typeUpdated = (preview.ticket_types_updated ?? []).map((key) => chip(`type-update-${key}`, key, null))
          const typeRemoved = (preview.ticket_types_removed ?? []).map((key) => chip(`type-remove-${key}`, `− ${key}`, 'remove'))
          const noDiff = added.length === 0 && removed.length === 0 && kept.length === 0 && changed.length === 0
            && JSON.stringify(preview.default_steps_before ?? []) === JSON.stringify(preview.default_steps_after ?? [])
            && typeAdded.length === 0 && typeUpdated.length === 0 && typeRemoved.length === 0
          const diffRows = [
            renderTemplateDiffRow('added', t('templateDiffAdd'), added),
            renderTemplateDiffRow('updated', t('templateDiffUpdate'), changed),
            renderTemplateDiffRow('removed', t('templateDiffRemove'), removed),
            renderTemplateDiffRow('kept', t('templateDiffKeep'), kept),
            renderTemplateDiffRow('steps-before', t('templateStepsBefore'), beforeSteps),
            renderTemplateDiffRow('steps-after', t('templateStepsAfter'), afterSteps),
            renderTemplateDiffRow('types-add', t('templateTicketTypesAdded'), typeAdded),
            renderTemplateDiffRow('types-update', t('templateTicketTypesUpdated'), typeUpdated),
            renderTemplateDiffRow('types-remove', t('templateTicketTypesRemoved'), typeRemoved),
          ].filter(Boolean)
          return h('section', { key: 'template-preview', className: 'st-card st-template-preview', 'aria-label': t('templatePreviewTitle') },
            h('div', { className: 'st-card-head' },
              h('h3', { className: 'st-card-title' }, h(Icon, { name: 'team', size: 16 }), `${t('templatePreviewTitle')} · ${preview.template_name}`),
              h(Badge, { tone: preview.mode === 'replace' ? 'warn' : 'accent' }, preview.mode === 'replace' ? t('templateModeReplace') : t('templateModeMerge'))),
            h('p', { className: 'st-help' }, preview.mode === 'replace' ? t('templateReplaceHint') : t('templateMergeHint')),
            noDiff
              ? h('p', { className: 'st-muted' }, t('templateDiffNone'))
              : h('div', { className: 'st-template-diff' }, ...diffRows),
            (preview.model_fallbacks ?? []).length > 0
              ? h('div', { className: 'st-banner st-banner--warn', role: 'status' },
                  h(Icon, { name: 'alert', size: 15 }),
                  h('span', {}, `${t('templateModelFallbacks')} ${preview.model_fallbacks.map((fallback) => `${previewRoleName(fallback.role)}: ${fallback.provider} / ${fallback.model}`).join(' · ')}`))
              : null,
            (preview.assignment_warnings ?? []).length > 0
              ? h('div', { className: 'st-banner st-banner--warn', role: 'status' },
                  h(Icon, { name: 'alert', size: 15 }),
                  h('span', {}, `${t('templateAssignmentWarnings')} ${preview.assignment_warnings.map((warning) => `${previewRoleName(warning.role)}: ${(warning.task_ids ?? []).join(', ')}`).join(' · ')}`))
              : null,
            h('div', { className: 'st-template-preview-actions' },
              h('button', {
                type: 'button',
                className: 'st-btn st-btn--secondary st-btn--sm',
                onClick: clearTemplatePreview,
                disabled: Boolean(busy),
              }, t('cancel')),
              canWrite
                ? h('button', {
                    type: 'button',
                    className: 'st-btn st-btn--primary',
                    onClick: () => { void applyTemplateById(preview.template_id) },
                    disabled: Boolean(busy) || templatePreviewLoading,
                  }, busy === 'applyTemplate' ? t('applying') : t('templateConfirmApply'))
                : h('span', { className: 'st-muted' }, t('readOnly'))))
        }

        function renderTemplateCard(template, actionsDisabled) {
          const roles = Object.entries(template.roles ?? {})
          const steps = template.default_steps ?? []
          const isBuiltin = Boolean(template.builtin)
          const confirmDelete = templateDeleteConfirmId === template.id
          const roleChips = roles.map(([roleId, role], index) => h('span', {
            key: `${roleId}-${index}`,
            className: 'st-template-chip',
          }, role.name))
          const stepChips = steps.map((roleId, index) => h('span', {
            key: `${roleId}-${index}`,
            className: 'st-template-chip',
          }, template.roles?.[roleId]?.name ?? roleId))
          const cardActions = [
            h('button', {
              key: 'preview',
              type: 'button',
              className: canWrite ? 'st-btn st-btn--primary st-btn--sm' : 'st-btn st-btn--secondary st-btn--sm',
              onClick: () => { void loadTemplatePreview(template.id) },
              disabled: actionsDisabled,
            }, canWrite ? t('templateReviewApply') : t('templatePreview')),
          ]
          if (canWrite) {
            if (isBuiltin) {
              cardActions.push(h('button', {
                key: 'copy',
                type: 'button',
                className: 'st-btn st-btn--secondary st-btn--sm',
                onClick: () => startTemplateDraftFromTemplate(template, true),
                disabled: actionsDisabled,
              }, t('templateDuplicate')))
            } else {
              cardActions.push(h('button', {
                key: 'edit',
                type: 'button',
                className: 'st-btn st-btn--secondary st-btn--sm',
                onClick: () => startTemplateDraftFromTemplate(template, false),
                disabled: actionsDisabled,
              }, t('edit')))
              cardActions.push(h('button', {
                key: 'delete',
                type: 'button',
                className: 'st-btn st-btn--danger-ghost st-btn--sm',
                onClick: () => {
                  setTemplateDeleteConfirmId(template.id)
                  setTemplateActionError('')
                  setTemplateNotice('')
                },
                disabled: actionsDisabled,
              }, t('templateDelete')))
            }
          }
          return h('article', { key: template.id, className: 'st-template-row', 'aria-label': template.name },
            h('div', { className: 'st-template-head' },
              h('div', { className: 'st-template-name' },
                h('span', {}, template.name),
                h(Badge, { tone: isBuiltin ? 'neutral' : 'accent' }, isBuiltin ? t('templateBuiltin') : t('templateCustom'))),
              h('div', { className: 'st-template-actions' }, ...cardActions)),
            template.description ? h('p', { className: 'st-template-desc' }, template.description) : null,
            h('div', { className: 'st-template-meta' },
              h('span', {}, `${roles.length} ${t('role')}`),
              ...roleChips),
            h('div', { className: 'st-template-meta' },
              h('span', {}, `${t('defaultFlow')} ·`),
              ...stepChips),
            (template.ticket_types ?? []).length > 0
              ? h('div', { className: 'st-template-meta' },
                  h('span', {}, `${t('ticketTypeManager')} ·`),
                  ...(template.ticket_types ?? []).map(type => h('span', {
                    key: type.key,
                    className: `st-tone-pill st-tone-pill--${ticketTypeTone(type.key, template.ticket_types)}`,
                  }, type.label)))
              : null,
            confirmDelete
              ? h('div', { className: 'st-confirm-card', role: 'group', 'aria-label': t('templateDeleteConfirm') },
                  h('h3', { className: 'st-confirm-title' }, t('templateDeleteConfirm')),
                  h('p', { className: 'st-confirm-text' }, t('templateDeleteWarning')),
                  h('div', { className: 'st-confirm-actions' },
                    h('button', {
                      type: 'button',
                      className: 'st-btn st-btn--danger st-btn--sm',
                      onClick: () => { void deleteCustomTemplate(template.id) },
                      disabled: Boolean(busy),
                    }, busy === 'deleteTemplate' ? t('deleting') : t('templateDeleteConfirmButton')),
                    h('button', {
                      type: 'button',
                      className: 'st-btn st-btn--secondary st-btn--sm',
                      onClick: () => setTemplateDeleteConfirmId(null),
                      disabled: Boolean(busy),
                    }, t('templateDeleteCancel'))))
              : null)
        }

        function renderTemplateDraftRoleRow(role, index) {
          const modelNode = role.model
            ? h('span', { className: 'st-model-value' },
                h('span', { className: 'st-code' }, role.model.provider),
                ' / ',
                h('span', { className: 'st-code' }, role.model.model),
                role.model.reasoning_effort ? h(Badge, { tone: 'neutral' }, role.model.reasoning_effort) : null)
            : h('span', { className: 'st-model-value st-model-value--muted' }, t('modelInherited'))
          return h('div', { key: role.role, className: 'st-role-row' },
            h('div', { className: `st-role-avatar${role.role === 'pm' ? ' st-role-avatar--lead' : ''}`, 'aria-hidden': true }, initialFor(role.codename || role.name, role.role)),
            h('div', { className: 'st-role-main' },
              h('div', { className: 'st-role-name' },
                role.codename ? h('span', { className: 'st-codename' }, role.codename) : null,
                h('span', { className: role.codename ? 'st-role-function' : undefined }, role.name),
                h('span', { className: 'st-id' }, role.role)),
              h('div', { className: 'st-role-meta' },
                h('span', { className: 'st-role-flag' },
                  role.assignable ? h(Icon, { name: 'check', size: 12 }) : null,
                  role.assignable ? t('assignableShort') : role.role === 'pm' ? t('pmRole') : t('nonAssignableShort')))),
            h('div', { className: 'st-role-model' },
              h('span', { className: 'st-mini-label' }, t('model')),
              modelNode),
            h('div', { className: 'st-role-actions' },
              h('button', {
                type: 'button',
                className: 'st-btn st-btn--secondary st-btn--sm',
                'aria-label': `${t('edit')}: ${role.name}`,
                onClick: () => openTemplateRoleForm(index),
                disabled: Boolean(busy) || Boolean(templateRoleForm),
              }, t('edit')),
              h('button', {
                type: 'button',
                className: 'st-btn st-btn--ghost st-btn--sm',
                'aria-label': `${t('deleteRole')}: ${role.name}`,
                onClick: () => deleteTemplateRoleFromDraft(index),
                disabled: Boolean(busy) || Boolean(templateRoleForm),
              }, t('deleteRole'))))
        }

        function renderTemplateRoleForm() {
          const roleForm = templateRoleForm
          if (!roleForm) return null
          const isPm = roleForm.role.trim() === 'pm'
          const modelFields = roleForm.inherit
            ? null
            : renderModelFieldsFor(roleForm, (updater) => {
                setTemplateRoleForm(updater)
                setTemplateRoleError('')
              }, `${uid}-template-role`)
          return h('section', { key: 'template-role-form', className: 'st-form-card', 'aria-label': roleForm.index === null ? t('newRoleTitle') : t('editRoleTitle') },
            h('div', { className: 'st-form-head' },
              h('h3', { className: 'st-form-title' }, roleForm.index === null ? t('newRoleTitle') : `${t('editRoleTitle')} · ${roleForm.name || roleForm.role}`)),
            h('div', { className: 'st-form-grid' },
              h('label', { className: 'st-field' },
                h('span', { className: 'st-label' }, t('roleId')),
                h('input', {
                  type: 'text',
                  className: 'st-input',
                  value: roleForm.role,
                  disabled: roleForm.index !== null,
                  onChange: (event) => updateTemplateRoleFormField('role', event.target.value),
                  placeholder: 'artist',
                }),
                roleForm.index !== null ? h('span', { className: 'st-help' }, t('roleIdLocked')) : null),
              h('label', { className: 'st-field' },
                h('span', { className: 'st-label' }, t('name')),
                h('input', {
                  type: 'text',
                  className: 'st-input',
                  value: roleForm.name,
                  onChange: (event) => updateTemplateRoleFormField('name', event.target.value),
                })),
              h('label', { className: 'st-field st-field--full' },
                h('span', { className: 'st-label' }, t('charter')),
                h('textarea', {
                  className: 'st-input',
                  value: roleForm.charter,
                  onChange: (event) => updateTemplateRoleFormField('charter', event.target.value),
                })),
              h('div', { className: 'st-field st-field--full' },
                h('div', { className: 'st-check-row' },
                  h('label', { className: `st-check${isPm ? ' st-check--disabled' : ''}` },
                    h('input', {
                      type: 'checkbox',
                      checked: Boolean(roleForm.assignable),
                      disabled: isPm,
                      onChange: (event) => updateTemplateRoleFormField('assignable', event.target.checked),
                    }),
                    h('span', {}, t('assignable'))),
                  h('label', { className: 'st-check' },
                    h('input', {
                      type: 'checkbox',
                      checked: Boolean(roleForm.inherit),
                      onChange: (event) => updateTemplateRoleFormField('inherit', event.target.checked),
                    }),
                    h('span', {}, t('inheritModel'))))),
              modelFields),
            !roleForm.inherit ? h('p', { className: 'st-help' }, t('saveHint')) : null,
            templateRoleError ? h('div', { className: 'st-alert', role: 'alert' },
              h(Icon, { name: 'alert', size: 16 }),
              h('span', {}, templateRoleError)) : null,
            h('div', { className: 'st-form-actions' },
              h('button', {
                type: 'button',
                className: 'st-btn st-btn--primary',
                onClick: saveTemplateRoleToDraft,
                disabled: Boolean(busy),
              }, t('save')),
              h('button', {
                type: 'button',
                className: 'st-btn st-btn--secondary',
                onClick: cancelTemplateRoleForm,
                disabled: Boolean(busy),
              }, t('cancel'))))
        }

        function renderTemplateEditor() {
          const draft = templateDraft
          if (!draft) return null
          const addableRoles = draft.roles.filter((role) => role.assignable && !draft.default_steps.includes(role.role))
          const flowSteps = draft.default_steps.map((roleId, index) => {
            const name = templateDraftRoleName(roleId)
            return h('span', { key: `${roleId}-${index}`, className: 'st-flow-step' },
              h('span', { className: 'st-flow-step-label' }, name),
              h('button', {
                type: 'button',
                className: 'st-flow-step-btn',
                onClick: () => moveTemplateStep(index, -1),
                disabled: index === 0 || Boolean(busy),
                'aria-label': `${t('templateMoveUp')}: ${name}`,
                title: t('templateMoveUp'),
              }, '↑'),
              h('button', {
                type: 'button',
                className: 'st-flow-step-btn',
                onClick: () => moveTemplateStep(index, 1),
                disabled: index === draft.default_steps.length - 1 || Boolean(busy),
                'aria-label': `${t('templateMoveDown')}: ${name}`,
                title: t('templateMoveDown'),
              }, '↓'),
              h('button', {
                type: 'button',
                className: 'st-flow-step-btn',
                onClick: () => removeTemplateStep(index),
                disabled: Boolean(busy),
                'aria-label': `${t('templateFlowRemove')}: ${name}`,
                title: t('templateFlowRemove'),
              }, '×'))
          })
          return [
            h('div', { key: 'template-editor-head', className: 'st-template-editor-head' },
              h('div', {},
                h('h3', { className: 'st-section-title' }, h(Icon, { name: 'team', size: 16 }), draft.id ? t('templateEditorEditTitle') : t('templateEditorNewTitle')),
                h('p', { className: 'st-section-desc' }, t('templateEditorIntro'))),
              h('button', {
                type: 'button',
                className: 'st-btn st-btn--secondary st-btn--sm',
                onClick: cancelTemplateDraft,
                disabled: Boolean(busy),
              }, h(Icon, { name: 'arrowLeft', size: 14 }), t('backToTemplates'))),
            templateDraftError
              ? h('div', { key: 'template-draft-error', className: 'st-alert', role: 'alert' },
                  h(Icon, { name: 'alert', size: 16 }),
                  h('span', {}, templateDraftError))
              : null,
            h('div', { key: 'template-editor-meta', className: 'st-template-editor-grid' },
              h('label', { className: 'st-field' },
                h('span', { className: 'st-label' }, t('templateName')),
                h('input', {
                  type: 'text',
                  className: 'st-input',
                  value: draft.name,
                  onChange: (event) => updateTemplateDraftField('name', event.target.value),
                })),
              h('label', { className: 'st-field' },
                h('span', { className: 'st-label' }, t('templateDescription')),
                h('textarea', {
                  className: 'st-input',
                  value: draft.description,
                  onChange: (event) => updateTemplateDraftField('description', event.target.value),
                }))),
            h('div', { key: 'template-editor-roles-head', className: 'st-section-head' },
              h('h3', { className: 'st-section-title' }, h(Icon, { name: 'team', size: 16 }), t('roles')),
              h('button', {
                type: 'button',
                className: 'st-btn st-btn--primary st-btn--sm',
                onClick: () => openTemplateRoleForm(null),
                disabled: Boolean(busy) || Boolean(templateRoleForm),
              }, h(Icon, { name: 'plus', size: 14 }), t('addRole'))),
            templateRoleForm ? renderTemplateRoleForm() : null,
            h('div', { key: 'template-editor-roles', className: 'st-role-list' },
              ...draft.roles.map(renderTemplateDraftRoleRow)),
            h('div', { key: 'template-editor-flow', className: 'st-field st-field--full' },
              h('span', { className: 'st-label' }, t('defaultFlow')),
              flowSteps.length > 0
                ? h('div', { className: 'st-flow' }, ...flowSteps)
                : h('p', { className: 'st-help' }, t('templateFlowEmpty')),
              addableRoles.length > 0
                ? h('select', {
                    className: 'st-input st-select',
                    value: '',
                    disabled: Boolean(busy) || Boolean(templateRoleForm),
                    'aria-label': t('templateFlowAdd'),
                    onChange: (event) => {
                      if (event.target.value) addTemplateStep(event.target.value)
                    },
                  },
                    h('option', { value: '' }, t('templateFlowAdd')),
                    ...addableRoles.map((role) => h('option', { key: role.role, value: role.role }, role.name)))
                : null),
            h('div', { key: 'template-editor-actions', className: 'st-form-actions' },
              h('button', {
                type: 'button',
                className: 'st-btn st-btn--primary',
                onClick: () => { void saveTemplateDraft() },
                disabled: Boolean(busy) || Boolean(templateRoleForm),
              }, busy === 'saveTemplate' ? t('saving') : t('save')),
              h('button', {
                type: 'button',
                className: 'st-btn st-btn--secondary',
                onClick: cancelTemplateDraft,
                disabled: Boolean(busy),
              }, t('cancel'))),
          ].filter(Boolean)
        }

        function renderTemplatesTab() {
          if (templateDraft) return renderTemplateEditor()
          const items = []
          const actionsDisabled = Boolean(busy) || templatesLoading || Boolean(editing) || Boolean(adoptConfirm)
          const headActions = []
          if (showTemplateBeforeInit) {
            headActions.push(h('button', {
              key: 'back-to-bind',
              type: 'button',
              className: 'st-btn st-btn--secondary st-btn--sm',
              onClick: () => {
                setShowTemplateBeforeInit(false)
                setActiveTab('overview')
                clearTemplatePreview()
                setTemplateNotice('')
                setTemplateActionError('')
              },
              disabled: Boolean(busy),
            }, h(Icon, { name: 'arrowLeft', size: 14 }), t('backToBind')))
          }
          if (canWrite && data?.initialized) {
            headActions.push(h('button', {
              key: 'from-current',
              type: 'button',
              className: 'st-btn st-btn--primary st-btn--sm',
              onClick: startTemplateDraftFromCurrentTeam,
              disabled: Boolean(busy) || Boolean(editing) || Boolean(adoptConfirm),
            }, h(Icon, { name: 'plus', size: 14 }), t('templateSaveCurrent')))
          }
          headActions.push(h('button', {
            key: 'refresh-templates',
            type: 'button',
            className: 'st-btn st-btn--secondary st-btn--sm',
            onClick: () => { void loadTemplates() },
            disabled: Boolean(busy) || templatesLoading,
          }, h(Icon, { name: 'refresh', size: 14 }), templatesLoading ? t('refreshing') : t('templatesRefresh')))
          items.push(h('div', { key: 'templates-head', className: 'st-section-head' },
            h('div', {},
              h('h3', { className: 'st-section-title' }, h(Icon, { name: 'team', size: 16 }), t('templatesTitle')),
              h('p', { className: 'st-section-desc' }, t('templatesIntro'))),
            h('div', { className: 'st-template-actions' }, ...headActions)))
          if (!canWrite && data?.initialized) {
            items.push(banner('neutral', 'shield', readOnlyText(canAdopt, true), 'readonly-templates'))
          }
          if (templateActionError) items.push(alertNode(templateActionError, 'template-action-error'))
          if (templateNotice) {
            items.push(h('div', { key: 'template-notice', className: 'st-banner st-banner--success', role: 'status' },
              h(Icon, { name: 'check', size: 15 }),
              h('span', {}, templateNotice)))
          }
          if (templatesError) {
            items.push(h('div', { key: 'templates-error-box', className: 'st-home-notice' },
              alertNode(templatesError, 'templates-error'),
              h('button', {
                type: 'button',
                className: 'st-btn st-btn--secondary st-btn--sm',
                onClick: () => { void loadTemplates() },
                disabled: templatesLoading,
              }, h(Icon, { name: 'refresh', size: 14 }), t('refresh'))))
          }
          if (templatesCustomError) {
            items.push(h('div', { key: 'templates-custom-error', className: 'st-banner st-banner--warn', role: 'status' },
              h(Icon, { name: 'alert', size: 15 }),
              h('span', {}, `${t('templatesCustomError')} ${templatesCustomError}`)))
          }
          const preview = renderTemplatePreview()
          if (preview) items.push(preview)
          if (!templates) {
            if (templatesLoading || !templatesError) {
              items.push(h('div', { key: 'templates-loading', className: 'st-loader', role: 'status' },
                h('span', { className: 'st-spinner', 'aria-hidden': true }),
                h('span', {}, t('templatesLoading'))))
            }
          } else if (templates.length === 0) {
            items.push(h('div', { key: 'templates-empty' }, emptyState({ icon: 'team', title: t('templatesEmpty') })))
          } else {
            items.push(h('div', { key: 'template-list', className: 'st-template-list' },
              ...templates.map((template) => renderTemplateCard(template, actionsDisabled))))
          }
          return items
        }

        function toolKindBadge(kind) {
          return h(Badge, { tone: kind === 'pipeline' ? 'accent' : 'neutral' }, kind === 'pipeline' ? t('toolsKindPipeline') : t('toolsKindScript'))
        }

        function toolRiskBadge(risk) {
          return h(Badge, { tone: risk === 'write' ? 'warn' : 'success' }, risk === 'write' ? t('toolsRiskWrite') : t('toolsRiskRead'))
        }

        function renderToolForm() {
          const editing = Boolean(toolForm.originalId)
          const kind = toolForm.kind === 'pipeline' ? 'pipeline' : 'script'
          const stepTools = stepToolChoices()
          const extraFields = []
          if (kind === 'script') {
            extraFields.push(
              h('label', { key: 'tool-risk', className: 'st-field' },
                h('span', { className: 'st-label' }, t('toolsRisk')),
                h('select', { className: 'st-input st-select', value: toolForm.risk, onChange: (event) => updateToolFormField('risk', event.target.value) },
                  h('option', { value: 'read' }, t('toolsRiskRead')),
                  h('option', { value: 'write' }, t('toolsRiskWrite')))),
              h('label', { key: 'tool-timeout', className: 'st-field' },
                h('span', { className: 'st-label' }, t('toolsTimeout')),
                h('input', { type: 'number', className: 'st-input', min: 1000, max: 300000, step: 1000, value: toolForm.timeout_ms, onChange: (event) => updateToolFormField('timeout_ms', event.target.value) })),
              h('label', { key: 'tool-source', className: 'st-field st-field--full' },
                h('span', { className: 'st-label' }, t('toolsSource')),
                h('textarea', { className: 'st-input', rows: 10, spellCheck: false, value: toolForm.source, onChange: (event) => updateToolFormField('source', event.target.value) }),
                h('span', { className: 'st-help' }, t('toolsScriptHint'))),
              h('label', { key: 'tool-file', className: 'st-field st-field--full' },
                h('span', { className: 'st-label' }, t('toolsChooseFile')),
                h('input', { type: 'file', accept: '.mjs,.js,.txt', onChange: (event) => { void readToolSourceFile(event) } })))
          } else {
            extraFields.push(h('div', { key: 'tool-steps', className: 'st-field st-field--full' },
              h('div', { className: 'st-card-head' },
                h('span', { className: 'st-label' }, t('toolsSteps')),
                h('button', { type: 'button', className: 'st-btn st-btn--secondary st-btn--sm', onClick: addToolStep, disabled: Boolean(toolBusy) || (toolForm.steps ?? []).length >= 8 }, h(Icon, { name: 'plus', size: 14 }), t('toolsAddStep'))),
              stepTools.length === 0
                ? h('p', { className: 'st-muted' }, t('toolsStepsNeedTools'))
                : null,
              h('div', { className: 'st-role-list' },
                ...(toolForm.steps ?? []).map((step, index) => h('div', { key: `tool-step-${index}`, className: 'st-card st-tool-card' },
                  h('div', { className: 'st-tool-meta' },
                    h('span', { className: 'st-id' }, `${index + 1}`),
                    h('select', { className: 'st-input st-select', value: step.tool_id, 'aria-label': t('toolsStepTool'), onChange: (event) => updateToolStep(index, 'tool_id', event.target.value) },
                      h('option', { value: '' }, t('toolsStepToolPlaceholder')),
                      ...stepTools.map(tool => h('option', { key: `${index}-${tool.tool_id}`, value: tool.tool_id }, `${tool.kind === 'pipeline' ? t('toolsKindPipeline') : t('toolsKindScript')} · ${tool.name} (${tool.tool_id}@v${tool.version})`))),
                    (toolForm.steps ?? []).length > 1
                      ? h('button', { type: 'button', className: 'st-btn st-btn--danger-ghost st-btn--sm', onClick: () => removeToolStep(index), disabled: Boolean(toolBusy) }, t('toolsRemoveStep'))
                      : null),
                  h('label', { className: 'st-field' },
                    h('span', { className: 'st-label' }, t('toolsStepInput')),
                    h('textarea', { className: 'st-input', rows: 3, spellCheck: false, value: step.input_text, onChange: (event) => updateToolStep(index, 'input_text', event.target.value) }))))),
              h('span', { className: 'st-help' }, t('toolsStepsHint'))))
          }
          return h('section', { key: 'tool-form', className: 'st-card st-tool-card', 'aria-label': editing ? t('toolsEditTitle') : t('toolsNewTitle') },
            h('div', { className: 'st-card-head' },
              h('h3', { className: 'st-card-title' }, h(Icon, { name: 'folder', size: 16 }), editing ? t('toolsEditTitle') : t('toolsNewTitle'))),
            h('div', { className: 'st-form-grid' },
              h('label', { className: 'st-field' },
                h('span', { className: 'st-label' }, t('toolsToolId')),
                h('input', { type: 'text', className: 'st-input', value: toolForm.tool_id, readOnly: editing, disabled: editing, maxLength: 48, onChange: (event) => updateToolFormField('tool_id', event.target.value) }),
                h('span', { className: 'st-help' }, t('toolsToolIdHelp'))),
              h('label', { className: 'st-field' },
                h('span', { className: 'st-label' }, t('toolsKind')),
                h('select', { className: 'st-input st-select', value: kind, disabled: editing, onChange: (event) => updateToolFormField('kind', event.target.value) },
                  h('option', { value: 'script' }, t('toolsKindScript')),
                  h('option', { value: 'pipeline' }, t('toolsKindPipeline'))),
                h('span', { className: 'st-help' }, t('toolsKindHelp'))),
              h('label', { className: 'st-field' },
                h('span', { className: 'st-label' }, t('toolsName')),
                h('input', { type: 'text', className: 'st-input', value: toolForm.name, maxLength: 80, onChange: (event) => updateToolFormField('name', event.target.value) })),
              h('label', { className: 'st-field st-field--full' },
                h('span', { className: 'st-label' }, t('toolsDescription')),
                h('textarea', { className: 'st-input', rows: 3, value: toolForm.description, onChange: (event) => updateToolFormField('description', event.target.value) })),
              h('label', { className: 'st-field st-field--full' },
                h('span', { className: 'st-label' }, t('toolsInputSchema')),
                h('textarea', { className: 'st-input', rows: 7, spellCheck: false, value: toolForm.input_schema_text, onChange: (event) => updateToolFormField('input_schema_text', event.target.value) })),
              ...extraFields),
            toolFormError ? h('div', { className: 'st-alert', role: 'alert' }, h(Icon, { name: 'alert', size: 16 }), h('span', {}, toolFormError)) : null,
            h('div', { className: 'st-form-actions' },
              h('button', { type: 'button', className: 'st-btn st-btn--primary', onClick: () => { void saveToolForm() }, disabled: Boolean(toolBusy) }, toolBusy === 'save' ? t('saving') : t('toolsSaveDraft')),
              h('button', { type: 'button', className: 'st-btn st-btn--secondary', onClick: () => { setToolForm(null); setToolFormError('') }, disabled: Boolean(toolBusy) }, t('cancel'))))
        }

        function renderToolConfirm() {
          const isPublish = toolConfirm.type === 'publish'
          return h('div', { key: 'tool-confirm', className: 'st-card st-tool-card', role: 'alertdialog', 'aria-label': isPublish ? t('toolsPublishConfirm') : t('toolsDeleteConfirm') },
            h('p', { className: 'st-muted' }, isPublish ? t('toolsPublishWarn') : t('toolsDeleteWarn')),
            h('div', { className: 'st-form-actions' },
              h('button', {
                type: 'button',
                className: isPublish ? 'st-btn st-btn--primary' : 'st-btn st-btn--danger',
                disabled: Boolean(toolBusy),
                onClick: () => {
                  if (isPublish) void runToolAction('publish', 'publishToolDraft', { tool_id: toolConfirm.tool_id }, 'toolsPublishedNotice')
                  else void runToolAction('delete', 'deleteToolDraft', { tool_id: toolConfirm.tool_id }, 'toolsDeletedNotice')
                },
              }, isPublish ? t('toolsPublishConfirm') : t('toolsDeleteConfirm')),
              h('button', { type: 'button', className: 'st-btn st-btn--secondary', onClick: () => setToolConfirm(null), disabled: Boolean(toolBusy) }, t('cancel'))))
        }

        function renderToolGrants(tool, employees) {
          const granted = Array.isArray(tool.granted_employee_uids) ? tool.granted_employee_uids : []
          return h('div', { className: 'st-tool-grants' },
            ...employees.map(employee => h('label', { key: `${tool.tool_id}-${employee.uid}`, className: 'st-check st-tool-grant' },
              h('input', {
                type: 'checkbox',
                checked: granted.includes(employee.uid),
                disabled: Boolean(toolBusy) || !canWrite,
                onChange: (event) => { if (canWrite) void toggleToolGrant(tool, employee.uid, event.target.checked) },
              }),
              h('span', {}, `${employee.name} ${employee.uid}${employee.enabled === false ? ` (${t('employeeDisabled')})` : ''}`))))
        }

        function renderTools() {
          const lib = toolLibrary
          const drafts = lib?.drafts ?? []
          const tools = lib?.tools ?? []
          const runs = lib?.runs ?? []
          const employees = lib?.employees ?? []
          const pmSessionId = data?.office?.pm_session_id
          const pmTitle = data?.office?.title
          const children = [
            ...(!canWrite
              ? [banner('neutral', 'shield', h(React.Fragment, null,
                  h('span', { className: 'st-banner-line' }, `${t('readOnly')} · ${t('toolsReadOnlyReturn')}`),
                  h('span', { className: 'st-banner-line' }, pmSessionId
                    ? `${t('toolsReadOnlySession')}${pmTitle ? `${pmTitle} · ` : ''}${pmSessionId}`
                    : t('toolsReadOnlyNoPrimary'))), 'readonly')]
              : []),
            h('div', { key: 'tools-head', className: 'st-section-head' },
              h('div', {},
                h('h3', { className: 'st-section-title' }, h(Icon, { name: 'folder', size: 16 }), t('tabTools')),
                h('p', { className: 'st-section-desc' }, t('toolsIntro'))),
              h('div', { className: 'st-card-actions' },
                h('button', { type: 'button', className: 'st-btn st-btn--secondary st-btn--sm', onClick: () => { void loadToolLibrary(true) }, disabled: Boolean(toolBusy) || toolLibraryLoading },
                  h(Icon, { name: 'refresh', size: 14 }), toolLibraryLoading ? t('refreshing') : t('toolsRefresh')),
                canWrite
                  ? h('button', { type: 'button', className: 'st-btn st-btn--primary st-btn--sm', onClick: newToolForm, disabled: Boolean(toolBusy) || Boolean(toolForm) },
                      h(Icon, { name: 'plus', size: 14 }), t('toolsUpload'))
                  : null)),
          ]
          if (toolNotice) children.push(h('p', { key: 'tool-notice', className: 'st-muted', role: 'status' }, toolNotice))
          if (toolActionError) children.push(h('div', { key: 'tool-action-error', className: 'st-alert', role: 'alert' }, h(Icon, { name: 'alert', size: 16 }), h('span', {}, toolActionError)))
          if (toolLibraryError) children.push(h('div', { key: 'tool-load-error', className: 'st-alert', role: 'alert' }, h(Icon, { name: 'alert', size: 16 }), h('span', {}, toolLibraryError)))
          if (canWrite && toolConfirm) children.push(renderToolConfirm())
          if (canWrite && toolForm) children.push(renderToolForm())
          if (toolLibraryLoading && !lib) children.push(h('p', { key: 'tools-loading', className: 'st-muted' }, t('toolsLoading')))
          if (!lib && !toolLibraryLoading) return children

          children.push(h('section', { key: 'tools-drafts', className: 'st-tool-section' },
            h('h4', { className: 'st-section-title' }, t('toolsDrafts')),
            drafts.length === 0
              ? h('p', { className: 'st-muted' }, t('toolsDraftsEmpty'))
              : drafts.map(draft => h('div', { key: `tool-draft-${draft.tool_id}-${draft.version}`, className: 'st-card st-tool-card' },
                  h('div', { className: 'st-card-head' },
                    h('div', { className: 'st-tool-meta' },
                      h('h3', { className: 'st-card-title' }, draft.name),
                      h('span', { className: 'st-id' }, `${draft.tool_id}@v${draft.version}`),
                      toolKindBadge(draft.kind),
                      toolRiskBadge(draft.risk)),
                    h(Badge, { tone: 'warn' }, t('toolsDrafts'))),
                  h('p', { className: 'st-muted' }, draft.description),
                  h('div', { className: 'st-tool-meta' },
                    h('span', { className: 'st-muted' }, `${t('toolsDraftBy')}: ${draft.proposed_by_name ?? '-'} (${draft.proposed_by_uid ?? '-'})`),
                    draft.has_published ? h('span', { className: 'st-muted' }, t('toolsHasPublished')) : null),
                  draft.kind === 'pipeline'
                    ? h('div', { className: 'st-flow' }, ...(draft.steps ?? []).flatMap((step, index) => [
                        index > 0 ? h('span', { key: `d-arrow-${index}`, className: 'st-flow-arrow', 'aria-hidden': true }, '→') : null,
                        h('span', { key: `d-step-${index}`, className: 'st-flow-chip' }, `${step.tool_id}@v${step.version}`),
                      ]).filter(Boolean))
                    : null,
                  draft.kind === 'pipeline'
                    ? h('details', { className: 'st-tool-source' }, h('summary', {}, t('toolsSteps')), h('pre', { className: 'st-tool-pre' }, JSON.stringify(draft.steps, null, 2)))
                    : h('details', { className: 'st-tool-source' }, h('summary', {}, t('toolsViewSource')), h('pre', { className: 'st-tool-pre' }, draft.source)),
                  h('details', { className: 'st-tool-source' }, h('summary', {}, t('toolsViewSchema')), h('pre', { className: 'st-tool-pre' }, JSON.stringify(draft.input_schema, null, 2))),
                  canWrite
                    ? h('div', { className: 'st-form-actions' },
                        h('button', { type: 'button', className: 'st-btn st-btn--primary st-btn--sm', onClick: () => { setToolActionError(''); setToolConfirm({ type: 'publish', tool_id: draft.tool_id }) }, disabled: Boolean(toolBusy) }, t('toolsPublish')),
                        h('button', { type: 'button', className: 'st-btn st-btn--secondary st-btn--sm', onClick: () => editToolDraft(draft), disabled: Boolean(toolBusy) }, t('toolsEditDraft')),
                        h('button', { type: 'button', className: 'st-btn st-btn--danger-ghost st-btn--sm', onClick: () => { setToolActionError(''); setToolConfirm({ type: 'delete', tool_id: draft.tool_id }) }, disabled: Boolean(toolBusy) }, t('toolsDeleteDraft')))
                    : null))))

          children.push(h('section', { key: 'tools-published', className: 'st-tool-section' },
            h('h4', { className: 'st-section-title' }, t('toolsPublished')),
            tools.length === 0
              ? h('p', { className: 'st-muted' }, t('toolsNone'))
              : tools.map(tool => {
                  const disabled = tool.status === 'disabled'
                  return h('div', { key: `tool-${tool.tool_id}`, className: 'st-card st-tool-card' },
                    h('div', { className: 'st-card-head' },
                      h('div', { className: 'st-tool-meta' },
                        h('h3', { className: 'st-card-title' }, tool.name),
                        h('span', { className: 'st-id' }, `${tool.tool_id}@v${tool.version}`),
                        toolKindBadge(tool.kind),
                        toolRiskBadge(tool.risk)),
                      h('div', { className: 'st-tool-meta' },
                        h(Badge, { tone: disabled ? 'neutral' : 'success' }, disabled ? t('toolsStatusDisabled') : t('toolsStatusPublished')),
                        canWrite
                          ? h('button', {
                              type: 'button',
                              className: `st-btn st-btn--sm ${disabled ? 'st-btn--secondary' : 'st-btn--danger-ghost'}`,
                              disabled: Boolean(toolBusy),
                              onClick: () => { void runToolAction('status', 'setToolEnabled', { tool_id: tool.tool_id, enabled: disabled }, disabled ? 'toolsEnabledNotice' : 'toolsDisabledNotice') },
                            }, disabled ? t('toolsEnable') : t('toolsDisable'))
                          : null)),
                    h('p', { className: 'st-muted' }, tool.description),
                    h('div', { className: 'st-tool-meta' },
                      h('span', { className: 'st-muted' }, `${t('toolsVersionLabel')} v${tool.version}`),
                      tool.kind === 'pipeline'
                        ? h('span', { className: 'st-muted' }, `${t('toolsSteps')}: ${tool.steps?.length ?? 0} · depth ${tool.depth ?? 1}`)
                        : h('span', { className: 'st-muted' }, `${tool.timeout_ms} ms`),
                      tool.published_by_name ? h('span', { className: 'st-muted' }, `${t('toolsDraftBy')}: ${tool.published_by_name}`) : null),
                    tool.kind === 'pipeline'
                      ? h('div', { className: 'st-flow' }, ...(tool.steps ?? []).flatMap((step, index) => [
                          index > 0 ? h('span', { key: `p-arrow-${index}`, className: 'st-flow-arrow', 'aria-hidden': true }, '→') : null,
                          h('span', { key: `p-step-${index}`, className: 'st-flow-chip' }, `${step.tool_id}@v${step.version}`),
                        ]).filter(Boolean))
                      : null,
                    tool.kind === 'pipeline'
                      ? h('details', { className: 'st-tool-source' }, h('summary', {}, t('toolsSteps')), h('pre', { className: 'st-tool-pre' }, JSON.stringify(tool.steps, null, 2)))
                      : h('details', { className: 'st-tool-source' }, h('summary', {}, t('toolsViewSource')), h('pre', { className: 'st-tool-pre' }, tool.source)),
                    h('details', { className: 'st-tool-source' }, h('summary', {}, t('toolsViewSchema')), h('pre', { className: 'st-tool-pre' }, JSON.stringify(tool.input_schema, null, 2))),
                    h('div', { className: 'st-field st-field--full' },
                      h('span', { className: 'st-label' }, t('toolsGrants')),
                      h('span', { className: 'st-help' }, t('toolsGrantsHelp')),
                      employees.length === 0
                        ? h('p', { className: 'st-muted' }, t('toolsNoGrants'))
                        : renderToolGrants(tool, employees)))
                })))

          children.push(h('section', { key: 'tools-runs', className: 'st-tool-section' },
            h('h4', { className: 'st-section-title' }, t('toolsRuns')),
            runs.length === 0
              ? h('p', { className: 'st-muted' }, t('toolsNoRuns'))
              : runs.map(run => {
                  const tone = run.status === 'succeeded' ? 'success' : run.status === 'denied' ? 'warn' : 'error'
                  const label = run.status === 'succeeded' ? t('toolsRunSucceeded')
                    : run.status === 'denied' ? t('toolsRunDenied')
                      : run.status === 'timeout' ? t('toolsRunTimeout') : t('toolsRunFailed')
                  return h('div', { key: `tool-run-${run.id}`, className: 'st-card st-tool-card' },
                    h('div', { className: 'st-card-head' },
                      h('div', { className: 'st-tool-meta' },
                        h('h3', { className: 'st-card-title' }, `#${run.id} ${run.tool_id}@v${run.version ?? '-'}`),
                        run.kind ? toolKindBadge(run.kind) : null),
                      h(Badge, { tone }, label)),
                    h('div', { className: 'st-tool-meta' },
                      h('span', { className: 'st-muted' }, `${t('toolsCaller')}: ${run.employee_name ?? '-'} ${run.employee_uid ?? ''}${run.task_id ? ` · ${run.task_id}` : ''}`),
                      run.duration_ms !== null && run.duration_ms !== undefined ? h('span', { className: 'st-muted' }, `${t('toolsDuration')}: ${formatDurationMs(run.duration_ms, t)}`) : null),
                    run.summary ? h('p', { className: 'st-muted' }, `${t('toolsRunSummary')}: ${run.summary}`) : null,
                    (run.steps ?? []).length > 0 ? h('div', { className: 'st-tool-meta' }, ...(run.steps ?? []).map(step => h('span', { key: `run-${run.id}-step-${step.index}`, className: 'st-version-role-chip' }, `${step.index + 1}. ${step.tool_id}@v${step.tool_version ?? '-'} #${step.run_id ?? '-'} ${step.status}`))) : null,
                    run.error ? h('div', { className: 'st-alert', role: 'alert' }, h(Icon, { name: 'alert', size: 16 }), h('span', {}, run.error)) : null,
                    run.output_preview ? h('details', { className: 'st-tool-source' }, h('summary', {}, t('toolsRunOutput')), h('pre', { className: 'st-tool-pre' }, run.output_preview)) : null,
                    (run.artifacts ?? []).length > 0 ? h('div', { className: 'st-tool-meta' }, h('span', { className: 'st-muted' }, `${t('toolsRunArtifacts')}: ${run.artifacts.join(', ')}`)) : null)
                })))
          return children
        }

        function renderDocumentForm() {
          const form = documentForm
          if (!form) return null
          let title = ''
          let fields = []
          if (form.type === 'document') {
            title = form.mode === 'edit' ? t('documentsFormTitleEdit') : t('documentsFormTitleNew')
            const folders = documentFoldersFor(form.owner_uid)
            fields = [
              h('label', { key: 'document-owner', className: 'st-field' },
                h('span', { className: 'st-label' }, t('documentsOwner')),
                h('select', {
                  className: 'st-input st-select',
                  value: form.owner_uid,
                  disabled: form.mode === 'edit' || Boolean(documentBusy),
                  onChange: (event) => updateDocumentFormOwner(event.target.value),
                }, ...(documentLibrary?.employees ?? []).map(employee => h('option', { key: `doc-form-owner-${employee.uid}`, value: employee.uid }, `${employee.name} (${employee.uid})`))),
                h('span', { className: 'st-help' }, t('documentsOwnerHint'))),
              h('label', { key: 'document-title', className: 'st-field st-field--full' },
                h('span', { className: 'st-label' }, t('documentsTitle')),
                h('input', {
                  type: 'text',
                  className: 'st-input',
                  maxLength: 120,
                  value: form.title,
                  onChange: (event) => updateDocumentFormField('title', event.target.value),
                })),
              h('label', { key: 'document-folder', className: 'st-field' },
                h('span', { className: 'st-label' }, t('documentsFolder')),
                h('select', {
                  className: 'st-input st-select',
                  value: form.folder_id ?? '',
                  onChange: (event) => updateDocumentFormField('folder_id', event.target.value),
                },
                  h('option', { value: '' }, t('documentsRoot')),
                  ...folders.map(folder => h('option', { key: `doc-form-folder-${folder.id}`, value: folder.id }, folder.folder_path_text || folder.name)))),
              h('label', { key: 'document-content', className: 'st-field st-field--full' },
                h('span', { className: 'st-label' }, t('documentsContent')),
                h('textarea', {
                  className: 'st-input',
                  rows: 14,
                  spellCheck: false,
                  value: form.content,
                  onChange: (event) => updateDocumentFormField('content', event.target.value),
                }),
                h('span', { className: 'st-help' }, t('documentsContentHelp'))),
            ]
          } else if (form.type === 'folder') {
            title = form.mode === 'edit' ? t('documentsFolderTitleEdit') : t('documentsFolderTitleNew')
            const folders = documentFoldersFor(form.owner_uid)
            const parents = folders.filter(folder => !form.folder_id || !documentFolderWithinLocal(folders, folder.id, form.folder_id))
            fields = [
              h('label', { key: 'folder-owner', className: 'st-field' },
                h('span', { className: 'st-label' }, t('documentsOwner')),
                h('select', {
                  className: 'st-input st-select',
                  value: form.owner_uid,
                  disabled: form.mode === 'edit' || Boolean(documentBusy),
                  onChange: (event) => updateDocumentFormOwner(event.target.value),
                }, ...(documentLibrary?.employees ?? []).map(employee => h('option', { key: `folder-form-owner-${employee.uid}`, value: employee.uid }, `${employee.name} (${employee.uid})`))),
                h('span', { className: 'st-help' }, t('documentsOwnerHint'))),
              h('label', { key: 'folder-name', className: 'st-field' },
                h('span', { className: 'st-label' }, t('documentsFolderName')),
                h('input', {
                  type: 'text',
                  className: 'st-input',
                  maxLength: 80,
                  value: form.name,
                  onChange: (event) => updateDocumentFormField('name', event.target.value),
                })),
              h('label', { key: 'folder-parent', className: 'st-field' },
                h('span', { className: 'st-label' }, t('documentsFolderParent')),
                h('select', {
                  className: 'st-input st-select',
                  value: form.parent_folder_id ?? '',
                  onChange: (event) => updateDocumentFormField('parent_folder_id', event.target.value),
                },
                  h('option', { value: '' }, t('documentsRoot')),
                  ...parents.map(folder => h('option', { key: `doc-parent-${folder.id}`, value: folder.id }, folder.folder_path_text || folder.name)))),
            ]
          } else if (form.type === 'share') {
            title = t('documentsShareTitle')
            const employees = (documentLibrary?.employees ?? []).filter(employee => employee.uid !== form.owner_uid)
            fields = [
              h('p', { key: 'share-help', className: 'st-help' }, t('documentsShareHelp')),
              h('div', { key: 'share-employees', className: 'st-tool-grants' },
                ...employees.map(employee => h('label', { key: `doc-share-${employee.uid}`, className: 'st-check st-tool-grant' },
                  h('input', {
                    type: 'checkbox',
                    checked: (form.employee_uids ?? []).includes(employee.uid),
                    disabled: Boolean(documentBusy),
                    onChange: (event) => toggleDocumentShare(employee.uid, event.target.checked),
                  }),
                  h('span', {}, `${employee.name} ${employee.uid}${employee.enabled === false ? ` (${t('employeeDisabled')})` : ''}`)))),
            ]
          }
          const save = form.type === 'folder'
            ? saveDocumentFolderForm
            : form.type === 'share'
              ? saveDocumentShareForm
              : saveDocumentForm
          const saveLabel = form.type === 'folder'
            ? t('documentsSaveFolder')
            : form.type === 'share'
              ? t('documentsShareSave')
              : t('documentsSaveDocument')
          return h('section', { key: 'document-form', className: 'st-card st-tool-card', 'aria-label': title },
            h('div', { className: 'st-card-head' },
              h('h3', { className: 'st-card-title' }, h(Icon, { name: 'folder', size: 16 }), title)),
            form.type === 'share'
              ? h('div', { className: 'st-field st-field--full' }, ...fields)
              : h('div', { className: 'st-form-grid' }, ...fields),
            documentFormError ? h('div', { className: 'st-alert', role: 'alert' }, h(Icon, { name: 'alert', size: 16 }), h('span', {}, documentFormError)) : null,
            h('div', { className: 'st-form-actions' },
              h('button', { type: 'button', className: 'st-btn st-btn--primary', onClick: () => { void save() }, disabled: Boolean(documentBusy) }, documentBusy ? t('saving') : saveLabel),
              h('button', { type: 'button', className: 'st-btn st-btn--secondary', onClick: () => { setDocumentForm(null); setDocumentFormError('') }, disabled: Boolean(documentBusy) }, t('cancel'))))
        }

        function renderDocumentConfirm() {
          const confirm = documentConfirm
          if (!confirm) return null
          const isFolder = confirm.type === 'folder'
          const title = isFolder ? t('documentsDeleteFolderConfirmTitle') : t('documentsDeleteConfirmTitle')
          const text = isFolder ? t('documentsDeleteFolderConfirmText') : t('documentsDeleteConfirmText')
          const label = isFolder ? confirm.name : confirm.title
          return h('div', { key: 'document-confirm', className: 'st-card st-tool-card', role: 'alertdialog', 'aria-label': title },
            h('p', { className: 'st-muted' }, `${label ? `${label} · ` : ''}${text}`),
            h('div', { className: 'st-form-actions' },
              h('button', { type: 'button', className: 'st-btn st-btn--danger', onClick: () => { void confirmDocumentDelete() }, disabled: Boolean(documentBusy) }, t('documentsDeleteConfirm')),
              h('button', { type: 'button', className: 'st-btn st-btn--secondary', onClick: () => setDocumentConfirm(null), disabled: Boolean(documentBusy) }, t('cancel'))))
        }

        function renderDocumentTree(ownerUid, effectiveFolderId) {
          const lib = documentLibrary
          if (!lib) return null
          const employees = lib.employees ?? []
          const folders = lib.folders ?? []
          const documents = lib.documents ?? []
          const folderById = new Map(folders.map(folder => [folder.id, folder]))
          const foldersByParent = new Map()
          for (const folder of folders) {
            const key = `${folder.owner_uid}:${folder.parent_folder_id ?? ''}`
            const list = foldersByParent.get(key) ?? []
            list.push(folder)
            foldersByParent.set(key, list)
          }
          const folderDocCounts = new Map()
          for (const document of documents) {
            let current = document.folder_id ? folderById.get(document.folder_id) : null
            const seen = new Set()
            while (current && !seen.has(current.id)) {
              seen.add(current.id)
              folderDocCounts.set(current.id, (folderDocCounts.get(current.id) ?? 0) + 1)
              current = current.parent_folder_id ? folderById.get(current.parent_folder_id) : null
            }
          }
          const ownerDocCounts = new Map()
          for (const document of documents) {
            ownerDocCounts.set(document.owner_uid, (ownerDocCounts.get(document.owner_uid) ?? 0) + 1)
          }
          const documentsByFolder = new Map()
          for (const document of documents) {
            const folderId = document.folder_id && folderById.has(document.folder_id) ? document.folder_id : ''
            const key = `${document.owner_uid}:${folderId}`
            const list = documentsByFolder.get(key) ?? []
            list.push(document)
            documentsByFolder.set(key, list)
          }
          const renderDocumentNode = (document, level) => {
            const selected = documentDetail?.id === document.id
            return h('div', {
              key: `document-tree-document-${document.id}`,
              className: `st-doc-tree-row st-doc-tree-row--document${selected ? ' is-selected' : ''}`,
              style: { paddingLeft: `${12 + level * 14}px` },
            },
              h('span', { className: 'st-doc-tree-toggle st-doc-tree-toggle--placeholder', 'aria-hidden': true }),
              h('button', {
                type: 'button',
                className: 'st-doc-tree-select',
                title: document.title || document.id,
                'aria-current': selected ? 'true' : undefined,
                onClick: () => openDocument(document.id),
              },
                h(Icon, { name: 'book', size: 14 }),
                h('span', { className: 'st-doc-tree-label' }, document.title || document.id),
                h('span', { className: 'st-doc-tree-count' }, `v${document.version}`)))
          }
          const renderFolderNode = (folder, level) => {
            const children = foldersByParent.get(`${folder.owner_uid}:${folder.id}`) ?? []
            const folderDocuments = documentsByFolder.get(`${folder.owner_uid}:${folder.id}`) ?? []
            const expanded = documentTreeExpanded[`folder:${folder.id}`] !== false
            const hasChildren = children.length > 0 || folderDocuments.length > 0
            const selected = !documentDetail && ownerUid === folder.owner_uid && effectiveFolderId === folder.id
            return h(React.Fragment, { key: `document-tree-folder-${folder.id}` },
              h('div', { className: `st-doc-tree-row${selected ? ' is-selected' : ''}`, style: { paddingLeft: `${12 + level * 14}px` } },
                hasChildren
                  ? h('button', {
                      type: 'button',
                      className: 'st-doc-tree-toggle',
                      'aria-label': `${expanded ? t('documentsTreeCollapse') : t('documentsTreeExpand')} ${folder.name}`,
                      'aria-expanded': expanded,
                      onClick: () => toggleDocumentTreeNode(`folder:${folder.id}`),
                    }, expanded ? '▾' : '▸')
                  : h('span', { className: 'st-doc-tree-toggle st-doc-tree-toggle--placeholder', 'aria-hidden': true }),
                h('button', {
                  type: 'button',
                  className: 'st-doc-tree-select',
                  title: folder.folder_path_text || folder.name,
                  'aria-current': selected ? 'true' : undefined,
                  onClick: () => selectDocumentTree(folder.owner_uid, folder.id),
                },
                  h(Icon, { name: 'folder', size: 14 }),
                  h('span', { className: 'st-doc-tree-label' }, folder.name),
                  h('span', { className: 'st-doc-tree-count' }, String(folderDocCounts.get(folder.id) ?? 0)))),
              expanded && hasChildren
                ? h('div', { role: 'group' },
                    ...children.map(child => renderFolderNode(child, level + 1)),
                    ...folderDocuments.map(document => renderDocumentNode(document, level + 1)))
                : null)
          }
          const rows = [
            h('div', { key: 'document-tree-all', className: `st-doc-tree-row${!ownerUid ? ' is-selected' : ''}`, style: { paddingLeft: '8px' } },
              h('span', { className: 'st-doc-tree-toggle st-doc-tree-toggle--placeholder', 'aria-hidden': true }),
              h('button', {
                type: 'button',
                className: 'st-doc-tree-select',
                'aria-current': !ownerUid ? 'true' : undefined,
                onClick: () => selectDocumentTree('', ''),
              },
                h(Icon, { name: 'team', size: 14 }),
                h('span', { className: 'st-doc-tree-label' }, t('documentsAllOwners')),
                h('span', { className: 'st-doc-tree-count' }, String(documents.length)))),
          ]
          for (const employee of employees) {
            const employeeKey = `employee:${employee.uid}`
            const topFolders = foldersByParent.get(`${employee.uid}:`) ?? []
            const rootDocuments = documentsByFolder.get(`${employee.uid}:`) ?? []
            const expanded = documentTreeExpanded[employeeKey] !== false
            const hasChildren = topFolders.length > 0 || rootDocuments.length > 0
            const selected = !documentDetail && ownerUid === employee.uid && !effectiveFolderId
            rows.push(h(React.Fragment, { key: `document-tree-employee-${employee.uid}` },
              h('div', { className: `st-doc-tree-row${selected ? ' is-selected' : ''}`, style: { paddingLeft: '20px' } },
                hasChildren
                  ? h('button', {
                      type: 'button',
                      className: 'st-doc-tree-toggle',
                      'aria-label': `${expanded ? t('documentsTreeCollapse') : t('documentsTreeExpand')} ${employee.name}`,
                      'aria-expanded': expanded,
                      onClick: () => toggleDocumentTreeNode(employeeKey),
                    }, expanded ? '▾' : '▸')
                  : h('span', { className: 'st-doc-tree-toggle st-doc-tree-toggle--placeholder', 'aria-hidden': true }),
                h('button', {
                  type: 'button',
                  className: 'st-doc-tree-select',
                  title: `${employee.name} (${employee.uid})`,
                  'aria-current': selected ? 'true' : undefined,
                  onClick: () => selectDocumentTree(employee.uid, ''),
                },
                  h(Icon, { name: 'team', size: 14 }),
                  h('span', { className: 'st-doc-tree-label' }, `${employee.name} (${employee.uid})`),
                  h('span', { className: 'st-doc-tree-count' }, String(ownerDocCounts.get(employee.uid) ?? 0)))),
              expanded && hasChildren
                ? h('div', { role: 'group' },
                    ...topFolders.map(folder => renderFolderNode(folder, 1)),
                    ...rootDocuments.map(document => renderDocumentNode(document, 1)))
                : null))
          }
          return h('aside', { key: 'document-tree', className: 'st-card st-doc-tree', 'aria-label': t('documentsTreeTitle') },
            h('h4', { className: 'st-section-title' }, h(Icon, { name: 'folder', size: 16 }), t('documentsTreeTitle')),
            h('p', { className: 'st-doc-tree-help' }, t('documentsTreeHelp')),
            ...rows)
        }

        function renderDocuments() {
          const lib = documentLibrary
          const employees = lib?.employees ?? []
          const defaultOwnerUid = (data?.employees ?? []).find(employee => employee.is_primary_pm)?.uid ?? employees[0]?.uid ?? ''
          const ownerUid = employees.some(employee => employee.uid === documentOwnerUid) ? documentOwnerUid : ''
          const folders = ownerUid ? documentFoldersFor(ownerUid) : []
          const effectiveFolderId = ownerUid && documentFolderId && folders.some(folder => folder.id === documentFolderId) ? documentFolderId : ''
          const currentFolder = ownerUid ? folders.find(folder => folder.id === effectiveFolderId) ?? null : null
          const folderSubtreeIds = ownerUid && effectiveFolderId
            ? new Set(folders.filter(folder => documentFolderWithinLocal(folders, folder.id, effectiveFolderId)).map(folder => folder.id))
            : null
          const documents = (lib?.documents ?? []).filter(document => {
            if (!ownerUid) return true
            if (document.owner_uid !== ownerUid) return false
            if (!effectiveFolderId) return true
            return folderSubtreeIds.has(document.folder_id)
          })
          const selectedOwner = ownerUid ? employees.find(employee => employee.uid === ownerUid) ?? null : null
          const breadcrumb = [t('documentsAllOwners')]
          if (selectedOwner) breadcrumb.push(`${selectedOwner.name} (${selectedOwner.uid})`)
          if (currentFolder) breadcrumb.push(...currentFolder.folder_path.map(item => item.name))
          if (documentDetail) breadcrumb.push(documentDetail.title)
          const children = [
            ...(!canWrite
              ? [banner('neutral', 'shield', h(React.Fragment, null,
                  h('span', { className: 'st-banner-line' }, `${t('readOnly')} · ${t('documentsReadOnlyReturn')}`)), 'readonly')]
              : []),
            h('div', { key: 'documents-head', className: 'st-section-head' },
              h('div', {},
                h('h3', { className: 'st-section-title' }, h(Icon, { name: 'folder', size: 16 }), t('tabDocuments')),
                h('p', { className: 'st-section-desc' }, t('documentsIntro'))),
              h('div', { className: 'st-card-actions' },
                h('button', { type: 'button', className: 'st-btn st-btn--secondary st-btn--sm', onClick: () => { void loadDocumentLibrary(true) }, disabled: Boolean(documentBusy) || documentLibraryLoading },
                  h(Icon, { name: 'refresh', size: 14 }), documentLibraryLoading ? t('refreshing') : t('documentsRefresh')),
                canWrite
                  ? h('button', { type: 'button', className: 'st-btn st-btn--primary st-btn--sm', onClick: () => newDocumentForm(ownerUid || defaultOwnerUid, ownerUid ? effectiveFolderId : ''), disabled: Boolean(documentBusy) || Boolean(documentForm) || !defaultOwnerUid },
                      h(Icon, { name: 'plus', size: 14 }), t('documentsNewDocument'))
                  : null)),
          ]
          if (documentNotice) children.push(h('p', { key: 'document-notice', className: 'st-muted', role: 'status' }, documentNotice))
          if (documentActionError) children.push(h('div', { key: 'document-action-error', className: 'st-alert', role: 'alert' }, h(Icon, { name: 'alert', size: 16 }), h('span', {}, documentActionError)))
          if (documentLibraryError) children.push(h('div', { key: 'document-load-error', className: 'st-alert', role: 'alert' }, h(Icon, { name: 'alert', size: 16 }), h('span', {}, documentLibraryError)))
          if (canWrite && documentConfirm) children.push(renderDocumentConfirm())
          if (canWrite && documentForm) children.push(renderDocumentForm())
          if (documentLibraryLoading && !lib) children.push(h('p', { key: 'documents-loading', className: 'st-muted' }, t('documentsLoading')))
          if (!lib && !documentLibraryLoading) return children

          const documentListSection = h('section', { key: 'documents-list', className: 'st-tool-section' },
            h('h4', { className: 'st-section-title' }, t('documentsListTitle')),
            documents.length === 0
              ? h('p', { className: 'st-muted' }, t('documentsNoDocuments'))
              : documents.map(document => {
                  const sharedNames = (document.shared_with ?? []).map(item => item.employee_name)
                  return h('div', { key: `document-${document.id}`, className: 'st-card st-tool-card' },
                    h('div', { className: 'st-card-head' },
                      h('div', { className: 'st-tool-meta' },
                        h('h3', { className: 'st-card-title' }, document.title),
                        h('span', { className: 'st-id' }, document.id),
                        h(Badge, { tone: 'accent' }, `v${document.version}`)),
                      h('button', { type: 'button', className: 'st-btn st-btn--secondary st-btn--sm', onClick: () => openDocument(document.id), disabled: Boolean(documentBusy) }, t('documentsView'))),
                    document.excerpt ? h('p', { className: 'st-muted' }, document.excerpt) : null,
                    h('div', { className: 'st-tool-meta' },
                      h('span', { className: 'st-muted' }, `${document.content_chars ?? 0} ${t('documentsChars')}`),
                      h('span', { className: 'st-muted' }, `${t('documentsOwner')}: ${document.owner_name} (${document.owner_uid})`),
                      h('span', { className: 'st-muted' }, `${t('documentsFolder')}: ${document.folder_path_text || t('documentsRoot')}`),
                      h('span', { className: 'st-muted' }, `${t('documentsSharedWith')}: ${sharedNames.length > 0 ? sharedNames.join('、') : t('documentsSharedNone')}`)))
                }))
          const breadcrumbNode = h('div', { className: 'st-doc-breadcrumb' }, ...breadcrumb.map((item, index) => h(React.Fragment, { key: `document-breadcrumb-${index}` },
            index > 0 ? h('span', { className: 'st-doc-breadcrumb-sep', 'aria-hidden': true }, '›') : null,
            h('span', { className: index === breadcrumb.length - 1 ? 'st-doc-breadcrumb-current' : undefined, title: item }, item))))
          const documentMainHead = h('section', { key: 'document-main-head', className: 'st-card st-tool-card' },
            breadcrumbNode,
            h('div', { className: 'st-tool-meta' },
              canWrite
                ? h('button', { type: 'button', className: 'st-btn st-btn--secondary st-btn--sm', onClick: () => newFolderForm(ownerUid || defaultOwnerUid, ownerUid ? effectiveFolderId : ''), disabled: Boolean(documentBusy) || Boolean(documentForm) || !defaultOwnerUid },
                    h(Icon, { name: 'plus', size: 14 }), t('documentsNewFolder'))
                : null,
              canWrite && currentFolder
                ? h('button', { type: 'button', className: 'st-btn st-btn--secondary st-btn--sm', onClick: () => editFolderForm(currentFolder), disabled: Boolean(documentBusy) || Boolean(documentForm) }, t('documentsEditFolder'))
                : null,
              canWrite && currentFolder
                ? h('button', { type: 'button', className: 'st-btn st-btn--danger-ghost st-btn--sm', onClick: () => { clearDocumentMessages(); setDocumentConfirm({ type: 'folder', id: currentFolder.id, name: currentFolder.name, parent_folder_id: currentFolder.parent_folder_id }) }, disabled: Boolean(documentBusy) || Boolean(documentForm) }, t('documentsDeleteFolder'))
                : null,
              h('span', { className: 'st-muted' }, `${t('documentsListTitle')}: ${documents.length}`)))
          const mainChildren = []

          if (documentDetailError) {
            mainChildren.push(h('div', { key: 'document-detail-error', className: 'st-alert', role: 'alert' }, h(Icon, { name: 'alert', size: 16 }), h('span', {}, documentDetailError)))
          }
          if (documentDetailLoading && !documentDetail) {
            mainChildren.push(h('p', { key: 'document-detail-loading', className: 'st-muted' }, t('documentsLoading')))
          }
          if (documentDetail) {
            const detail = documentDetail
            const sharedNames = (detail.shared_with ?? []).map(item => `${item.employee_name} (${item.employee_uid})`)
            mainChildren.push(h('section', { key: 'document-info', className: 'st-card st-tool-card st-doc-info', 'aria-label': t('documentsDetailTitle') },
              breadcrumbNode,
              h('div', { className: 'st-card-head' },
                h('div', { className: 'st-tool-meta' },
                  h('h3', { className: 'st-card-title' }, detail.title),
                  h('span', { className: 'st-id' }, detail.id),
                  h(Badge, { tone: 'accent' }, `v${detail.version}`)),
                h('div', { className: 'st-tool-meta' },
                  h('button', { type: 'button', className: 'st-btn st-btn--secondary st-btn--sm', onClick: closeDocumentDetail, disabled: Boolean(documentBusy) }, t('documentsClose')),
                  canWrite
                    ? h('button', { type: 'button', className: 'st-btn st-btn--secondary st-btn--sm', onClick: editDocumentForm, disabled: Boolean(documentBusy) || Boolean(documentForm) }, t('documentsEdit'))
                    : null,
                  canWrite
                    ? h('button', { type: 'button', className: 'st-btn st-btn--secondary st-btn--sm', onClick: shareDocumentForm, disabled: Boolean(documentBusy) || Boolean(documentForm) }, t('documentsShare'))
                    : null,
                  canWrite
                    ? h('button', { type: 'button', className: 'st-btn st-btn--danger-ghost st-btn--sm', onClick: () => { clearDocumentMessages(); setDocumentConfirm({ type: 'document', id: detail.id, title: detail.title }) }, disabled: Boolean(documentBusy) || Boolean(documentForm) }, t('documentsDelete'))
                    : null)),
              h('div', { className: 'st-tool-meta' },
                h('span', { className: 'st-muted' }, `${t('documentsOwner')}: ${detail.owner_name} (${detail.owner_uid})`),
                h('span', { className: 'st-muted' }, `${t('documentsFolder')}: ${detail.folder_path_text || t('documentsRoot')}`),
                h('span', { className: 'st-muted' }, `${t('toolsVersionLabel')} v${detail.version}`),
                detail.updated_at ? h('span', { className: 'st-muted' }, `${t('ticketUpdatedAt')}: ${dateLabel(detail.updated_at)}`) : null),
              h('div', { className: 'st-tool-meta' },
                h('span', { className: 'st-label' }, t('documentsSharedWith')),
                sharedNames.length > 0
                  ? sharedNames.map((name, index) => h('span', { key: `document-detail-share-${index}`, className: 'st-version-role-chip' }, name))
                  : h('span', { className: 'st-muted' }, t('documentsSharedNone')))))
            mainChildren.push(detail.content
              ? renderMarkdownDocument(detail.content, { taskDone: t('markdownTaskDone'), taskOpen: t('markdownTaskOpen') })
              : h('div', { key: 'document-detail-empty', className: 'st-md' }, h('p', { className: 'st-muted' }, t('documentsContentEmpty'))))
          }
          if (!documentDetail && !documentDetailLoading) {
            mainChildren.push(documentMainHead)
            mainChildren.push(documentListSection)
          }
          children.push(h('div', { key: 'document-workspace', className: 'st-doc-layout' },
            renderDocumentTree(ownerUid, effectiveFolderId),
            h('div', { key: 'document-main', className: 'st-doc-main' }, ...mainChildren)))
          return children
        }

        function renderMailbox() {
          const view = mailboxView
          const employees = view?.employees ?? []
          const allMail = view?.mail ?? []
          const employeeUid = employees.some(employee => employee.employee_uid === mailboxEmployeeUid) ? mailboxEmployeeUid : ''
          const baseMail = allMail.filter(message => !employeeUid || message.employee_uid === employeeUid)
          const statusDefs = [
            { id: 'all', label: t('mailboxStatusAll'), match: () => true },
            { id: 'unread', label: t('unread'), match: message => !message.read_at },
            { id: 'read', label: t('read'), match: message => Boolean(message.read_at) },
            { id: 'pending_ack', label: t('employeeMailNeedsAck'), match: message => Boolean(message.requires_ack) && !message.acked_at },
            { id: 'acked', label: t('employeeMailAcked'), match: message => Boolean(message.acked_at) },
          ]
          const status = statusDefs.some(item => item.id === mailboxStatusFilter) ? mailboxStatusFilter : 'all'
          const activeStatus = statusDefs.find(item => item.id === status) ?? statusDefs[0]
          const counts = {}
          for (const definition of statusDefs) counts[definition.id] = baseMail.filter(definition.match).length
          const filtered = baseMail.filter(activeStatus.match)
          const renderMailboxMessage = (message) => {
            const expanded = mailboxExpanded[message.id] === true
            const normalizedSummary = String(message.summary ?? '').replace(/\s+/g, ' ').trim()
            const compactSummary = normalizedSummary.length > 140 ? `${normalizedSummary.slice(0, 140)}…` : normalizedSummary
            const bodyId = `mailbox-body-${message.id}`
            const detailRows = [
              { label: t('mailboxType'), value: message.type },
              { label: t('mailboxSource'), value: message.source },
              { label: t('mailboxWakePolicy'), value: message.wake_policy },
            ]
            if (message.resource_id) {
              detailRows.push({
                label: t('mailboxResource'),
                value: `${message.resource_type ?? ''} ${message.resource_id}${message.resource_version ? `@v${message.resource_version}` : ''}`,
              })
            }
            if (message.created_at) detailRows.push({ label: t('ticketCreatedAt'), value: dateLabel(message.created_at) })
            if (message.read_at) detailRows.push({ label: t('read'), value: dateLabel(message.read_at) })
            if (message.acked_at) detailRows.push({ label: t('employeeMailAcked'), value: dateLabel(message.acked_at) })
            return h('article', { key: `mailbox-message-${message.id}`, className: 'st-card st-tool-card' },
              h('div', { className: 'st-card-head' },
                h('div', { className: 'st-tool-meta' },
                  h('h3', { className: 'st-card-title' }, message.title || message.type),
                  h(Badge, { tone: message.read_at ? 'neutral' : 'warn' }, message.read_at ? t('read') : t('unread')),
                  message.requires_ack || message.acked_at
                    ? h(Badge, { tone: message.acked_at ? 'success' : 'warn' }, message.acked_at ? t('employeeMailAcked') : t('employeeMailNeedsAck'))
                    : null),
                h('div', { className: 'st-tool-meta' },
                  h('span', { className: 'st-muted' }, `${message.employee_name} (${message.employee_uid})`),
                  h('button', {
                    type: 'button',
                    className: 'st-btn st-btn--secondary st-btn--sm',
                    'aria-expanded': expanded,
                    'aria-controls': bodyId,
                    onClick: () => toggleMailboxMessage(message.id),
                  }, expanded ? t('mailboxCollapse') : t('mailboxExpand')))),
              expanded
                ? h(React.Fragment, null,
                    h('div', { id: bodyId },
                      h('h4', { className: 'st-label' }, t('mailboxBody')),
                      h('div', { className: 'st-mail-body' }, message.summary || '—')),
                    h('div', { className: 'st-mail-section' },
                      h('h4', { className: 'st-label' }, t('mailboxDetails')),
                      h('div', { className: 'st-tool-meta st-mail-meta' },
                        ...detailRows.map((row, index) => h('span', {
                          key: `mailbox-detail-${message.id}-${index}`,
                          className: 'st-muted',
                        }, `${row.label}: ${row.value}`)))),
                    message.payload !== null && message.payload !== undefined
                      ? h('div', { className: 'st-mail-section' },
                          h('h4', { className: 'st-label' }, t('mailboxPayload')),
                          h('pre', { className: 'st-mail-payload' }, JSON.stringify(message.payload, null, 2)))
                      : null)
                : h(React.Fragment, null,
                    h('p', { className: 'st-mail-preview' }, compactSummary || '—'),
                    h('div', { className: 'st-tool-meta st-mail-meta' },
                      h('span', { className: 'st-muted' }, `${t('mailboxType')}: ${message.type}`),
                      h('span', { className: 'st-muted' }, `${t('mailboxSource')}: ${message.source}`),
                      h('span', { className: 'st-muted' }, `${t('ticketCreatedAt')}: ${dateLabel(message.created_at)}`),
                      h('span', { className: 'st-muted' }, t('mailboxPreviewHint')))))
          }
          const children = [
            h('div', { key: 'mailbox-head', className: 'st-section-head' },
              h('div', {},
                h('h3', { className: 'st-section-title' }, h(Icon, { name: 'list', size: 16 }), t('tabMailbox')),
                h('p', { className: 'st-section-desc' }, t('mailboxIntro'))),
              h('div', { className: 'st-card-actions' },
                h('button', { type: 'button', className: 'st-btn st-btn--secondary st-btn--sm', onClick: () => { void loadMailboxView(true) }, disabled: mailboxLoading },
                  h(Icon, { name: 'refresh', size: 14 }), mailboxLoading ? t('refreshing') : t('mailboxRefresh')))),
          ]
          if (mailboxError) children.push(h('div', { key: 'mailbox-error', className: 'st-alert', role: 'alert' }, h(Icon, { name: 'alert', size: 16 }), h('span', {}, mailboxError)))
          if (mailboxLoading && !view) children.push(h('p', { key: 'mailbox-loading', className: 'st-muted' }, t('mailboxLoading')))
          if (!view && !mailboxLoading) return children

          children.push(h('section', { key: 'mailbox-filters', className: 'st-card st-tool-card' },
            h('div', { className: 'st-form-grid' },
              h('label', { className: 'st-field' },
                h('span', { className: 'st-label' }, t('mailboxEmployee')),
                h('select', {
                  className: 'st-input st-select',
                  value: employeeUid,
                  disabled: mailboxLoading,
                  onChange: (event) => setMailboxEmployeeUid(event.target.value),
                },
                  h('option', { value: '' }, `${t('mailboxAllEmployees')} · ${view?.totals?.total ?? allMail.length} ${t('mailboxMessages')}`),
                  ...employees.map(employee => h('option', { key: `mailbox-employee-${employee.employee_uid}`, value: employee.employee_uid },
                    `${employee.employee_name} (${employee.employee_uid}) · ${employee.unread} ${t('unread')} · ${employee.pending_ack} ${t('employeeMailNeedsAck')}`)))),
              h('label', { className: 'st-field' },
                h('span', { className: 'st-label' }, t('mailboxStatus')),
                h('select', {
                  className: 'st-input st-select',
                  value: status,
                  disabled: mailboxLoading,
                  onChange: (event) => setMailboxStatusFilter(event.target.value),
                }, ...statusDefs.map(definition => h('option', { key: `mailbox-status-${definition.id}`, value: definition.id }, `${definition.label} (${counts[definition.id]})`))))),
            h('div', { className: 'st-tool-meta' },
              h('span', { className: 'st-muted' }, `${baseMail.length} ${t('mailboxMessages')}`),
              h(Badge, { tone: 'warn' }, `${t('unread')} ${counts.unread}`),
              h(Badge, { tone: 'neutral' }, `${t('read')} ${counts.read}`),
              h(Badge, { tone: 'warn' }, `${t('employeeMailNeedsAck')} ${counts.pending_ack}`),
              h(Badge, { tone: 'success' }, `${t('employeeMailAcked')} ${counts.acked}`))))

          children.push(h('section', { key: 'mailbox-list', className: 'st-tool-section' },
            filtered.length === 0
              ? h('p', { className: 'st-muted' }, t('mailboxEmpty'))
              : filtered.map(renderMailboxMessage)))
          children.push(h('p', { key: 'mailbox-count', className: 'st-muted' }, `${filtered.length} ${t('mailboxMessages')}`))
          return children
        }

        function resetRepoForm() {
          setRepoEditingId(null)
          setRepoForm({ id: '', name: '', path: '', integration_command: '', integration_timeout_ms: 300000, enabled: true, access_read: [], access_write: [] })
          setRepoRemoving(null)
        }

        function startEditRepo(repo) {
          setRepoError('')
          setRepoNotice('')
          setRepoEditingId(repo.id)
          setRepoForm({
            id: repo.id,
            name: repo.name ?? '',
            path: repo.path ?? '',
            integration_command: repo.integration_command ?? '',
            integration_timeout_ms: repo.integration_timeout_ms ?? 300000,
            enabled: repo.enabled !== false,
            access_read: [...(repo.access?.read ?? [])],
            access_write: [...(repo.access?.write ?? [])],
          })
        }

        function beginAddRepo() {
          setRepoError('')
          setRepoNotice('')
          resetRepoForm()
        }

        async function saveRepoForm() {
          if (!sessionId || repoBusy) return
          const id = String(repoEditingId ?? repoForm.id).trim()
          const repoPath = String(repoForm.path).trim()
          if (!id || !repoPath) {
            setRepoError(t('reposRequired'))
            return
          }
          setRepoBusy(true)
          setRepoError('')
          setRepoNotice('')
          try {
            const payload = {
              sessionId,
              name: String(repoForm.name).trim() || id,
              path: repoPath,
              integration_command: String(repoForm.integration_command ?? '').trim(),
              integration_timeout_ms: Number(repoForm.integration_timeout_ms) || 300000,
              enabled: Boolean(repoForm.enabled),
              access: {
                read: [...new Set(repoForm.access_read ?? [])],
                write: [...new Set(repoForm.access_write ?? [])],
              },
            }
            const result = repoEditingId
              ? await call('updateRepo', { ...payload, repo_id: repoEditingId })
              : await call('addRepo', { ...payload, id })
            if (result?.panel) setData(result.panel)
            setRepoNotice(t('reposSaved'))
            resetRepoForm()
          } catch (err) {
            setRepoError(err instanceof Error ? err.message : String(err))
          } finally {
            setRepoBusy(false)
          }
        }

        async function removeRepo(repoId) {
          if (!sessionId || repoBusy) return
          setRepoBusy(true)
          setRepoError('')
          setRepoNotice('')
          try {
            const result = await call('removeRepo', { sessionId, repo_id: repoId })
            if (result?.panel) setData(result.panel)
            setRepoNotice(t('reposRemoved'))
            setRepoRemoving(null)
          } catch (err) {
            setRepoError(err instanceof Error ? err.message : String(err))
          } finally {
            setRepoBusy(false)
          }
        }

        async function setReleaseRepo(repoId) {
          if (!sessionId || repoBusy) return
          setRepoBusy(true)
          setRepoError('')
          setRepoNotice('')
          try {
            const result = await call('setReleaseRepo', { sessionId, repo_id: repoId })
            if (result?.panel) setData(result.panel)
            setRepoNotice(t('reposReleaseSet'))
          } catch (err) {
            setRepoError(err instanceof Error ? err.message : String(err))
          } finally {
            setRepoBusy(false)
          }
        }

        function renderRepoForm() {
          const editing = Boolean(repoEditingId)
          return h('section', { key: 'repo-form', className: 'st-form-card', 'aria-label': t('reposTitle') },
            h('h3', { className: 'st-form-title' }, editing ? `${t('reposEdit')} · ${repoEditingId}` : t('reposAdd')),
            h('div', { className: 'st-form-grid' },
              h('label', { className: 'st-field' },
                h('span', { className: 'st-label' }, t('reposId')),
                h('input', {
                  className: 'st-input',
                  type: 'text',
                  value: repoForm.id,
                  readOnly: editing,
                  disabled: repoBusy,
                  placeholder: 'design',
                  onChange: event => setRepoForm(previous => ({ ...previous, id: event.target.value })),
                })),
              h('label', { className: 'st-field' },
                h('span', { className: 'st-label' }, t('reposName')),
                h('input', {
                  className: 'st-input',
                  type: 'text',
                  value: repoForm.name,
                  disabled: repoBusy,
                  onChange: event => setRepoForm(previous => ({ ...previous, name: event.target.value })),
                })),
              h('label', { className: 'st-field' },
                h('span', { className: 'st-label' }, t('reposPath')),
                h('input', {
                  className: 'st-input',
                  type: 'text',
                  value: repoForm.path,
                  disabled: repoBusy || repoEditingId === 'main',
                  placeholder: 'design',
                  onChange: event => setRepoForm(previous => ({ ...previous, path: event.target.value })),
                })),
              h('label', { className: 'st-field' },
                h('span', { className: 'st-label' }, t('reposTimeout')),
                h('input', {
                  className: 'st-input',
                  type: 'number',
                  min: 1000,
                  max: 3600000,
                  step: 1000,
                  value: repoForm.integration_timeout_ms,
                  disabled: repoBusy,
                  onChange: event => setRepoForm(previous => ({ ...previous, integration_timeout_ms: event.target.value })),
                })),
              h('label', { className: 'st-field st-field--full' },
                h('span', { className: 'st-label' }, t('reposIntegrationCommand')),
                h('input', {
                  className: 'st-input',
                  type: 'text',
                  value: repoForm.integration_command,
                  disabled: repoBusy,
                  onChange: event => setRepoForm(previous => ({ ...previous, integration_command: event.target.value })),
                })),
              h('label', { className: 'st-field st-field--inline' },
                h('span', { className: 'st-label' }, t('reposEnabled')),
                h('input', {
                  type: 'checkbox',
                  checked: Boolean(repoForm.enabled),
                  disabled: repoBusy || repoEditingId === 'main',
                  onChange: event => setRepoForm(previous => ({ ...previous, enabled: event.target.checked })),
                }))),
              h('div', { className: 'st-field st-field--full' },
                h('span', { className: 'st-label' }, t('reposAccessRead')),
                h('div', { className: 'st-check-row' },
                  ...(data?.roles ?? []).filter(role => role.role !== 'pm').map(role =>
                    h('label', { key: `repo-read-${role.role}`, className: 'st-check' },
                      h('input', {
                        type: 'checkbox',
                        checked: (repoForm.access_read ?? []).includes(role.role),
                        disabled: repoBusy,
                        onChange: event => setRepoForm(previous => ({
                          ...previous,
                          access_read: event.target.checked
                            ? [...new Set([...(previous.access_read ?? []), role.role])]
                            : (previous.access_read ?? []).filter(id => id !== role.role),
                        })),
                      }),
                      displayName(role.role))))),
              h('div', { className: 'st-field st-field--full' },
                h('span', { className: 'st-label' }, t('reposAccessWrite')),
                h('div', { className: 'st-check-row' },
                  ...(data?.roles ?? []).map(role =>
                    h('label', { key: `repo-write-${role.role}`, className: 'st-check' },
                      h('input', {
                        type: 'checkbox',
                        checked: (repoForm.access_write ?? []).includes(role.role),
                        disabled: repoBusy,
                        onChange: event => setRepoForm(previous => ({
                          ...previous,
                          access_write: event.target.checked
                            ? [...new Set([...(previous.access_write ?? []), role.role])]
                            : (previous.access_write ?? []).filter(id => id !== role.role),
                        })),
                      }),
                      displayName(role.role)))),
                h('span', { className: 'st-help' }, t('reposAccessHint'))),
            h('div', { className: 'st-form-actions' },
              h('button', { type: 'button', className: 'st-btn st-btn--primary', disabled: repoBusy, onClick: () => { void saveRepoForm() } }, t('reposSave')),
              h('button', { type: 'button', className: 'st-btn st-btn--ghost', disabled: repoBusy, onClick: resetRepoForm }, t('reposCancel'))))
        }

        function renderReposTab() {
          const repos = data?.repos ?? []
          const releaseId = data?.release_repo_id ?? data?.default_repo_id ?? 'main'
          const children = []
          children.push(h('section', { key: 'repos-head', className: 'st-tool-section' },
            h('h3', { className: 'st-form-title' }, t('reposTitle')),
            h('p', { className: 'st-muted' }, t('reposHint')),
            repoError ? h('p', { className: 'st-gate-error', role: 'alert' }, repoError) : null,
            repoNotice ? h('p', { className: 'st-muted' }, repoNotice) : null))
          if (repos.length === 0) children.push(h('p', { key: 'repos-empty', className: 'st-muted' }, t('reposEmpty')))
          for (const repo of repos) {
            const release = repo.id === releaseId
            children.push(h('section', { key: `repo-${repo.id}`, className: 'st-form-card' },
              h('div', { className: 'st-check-row' },
                h('strong', {}, `${repo.name} (${repo.id})`),
                repo.is_main ? h(Badge, { tone: 'neutral' }, t('reposMain')) : null,
                release ? h(Badge, { tone: 'accent' }, t('reposRelease')) : null,
                h('span', { className: 'st-mono' }, repo.path)),
              repo.integration_command ? h('p', { className: 'st-muted' }, `${t('reposIntegrationCommand')}: ${repo.integration_command}`) : null,
              h('p', { className: 'st-muted' },
                repo.access_explicit === false
                  ? t('reposAccessDefault')
                  : `${t('reposAccessRead')}: ${[...new Set([...(repo.access?.read ?? []), ...(repo.access?.write ?? [])])].map(displayName).join(', ') || '-'} · ${t('reposAccessWrite')}: ${(repo.access?.write ?? []).map(displayName).join(', ') || '-'}`),
              canWrite ? h('div', { className: 'st-form-actions' },
                h('button', { type: 'button', className: 'st-btn st-btn--ghost st-btn--sm', disabled: repoBusy, onClick: () => startEditRepo(repo) }, t('reposEdit')),
                !release ? h('button', { type: 'button', className: 'st-btn st-btn--ghost st-btn--sm', disabled: repoBusy, onClick: () => { void setReleaseRepo(repo.id) } }, t('reposSetRelease')) : null,
                !repo.is_main ? h('button', { type: 'button', className: 'st-btn st-btn--ghost st-btn--sm', disabled: repoBusy, onClick: () => setRepoRemoving(repo.id) }, t('reposRemove')) : null) : null,
              repoRemoving === repo.id ? h('div', { className: 'st-form-actions' },
                h('span', { className: 'st-muted' }, t('reposRemoveConfirm')),
                h('button', { type: 'button', className: 'st-btn st-btn--danger st-btn--sm', disabled: repoBusy, onClick: () => { void removeRepo(repo.id) } }, t('reposRemove')),
                h('button', { type: 'button', className: 'st-btn st-btn--ghost st-btn--sm', disabled: repoBusy, onClick: () => setRepoRemoving(null) }, t('reposCancel'))) : null))
          }
          if (canWrite) children.push(renderRepoForm())
          return children
        }

        function renderMainTabContent(tabId) {
          if (tabId === 'overview') return renderOverview()
          if (tabId === 'team') return renderTeam()
          if (tabId === 'roles') return renderRoles()
          if (tabId === 'repos') return renderReposTab()
          if (tabId === 'tools') return renderTools()
          if (tabId === 'documents') return renderDocuments()
          if (tabId === 'mailbox') return renderMailbox()
          if (tabId === 'templates') return renderTemplatesTab()
          if (tabId === 'watch') return renderWatch()
          if (tabId === 'versions') return renderVersions()
          if (tabId === 'tasks') return renderTasks()
          return []
        }

        function renderDetailTabContent(tabId) {
          if (tabId === 'records') return renderRecordsTab()
          if (tabId === 'memory') return renderMemoryTab()
          return renderDetailOverview()
        }

        function renderMainTabPanel(tabId, isActive) {
          return h('div', {
            key: tabId,
            role: 'tabpanel',
            id: `${uid}-panel-${tabId}`,
            'aria-labelledby': `${uid}-tab-${tabId}`,
            tabIndex: isActive ? 0 : -1,
            'aria-hidden': isActive ? undefined : 'true',
            className: `st-tab-panel${tabId === 'tasks' ? ' st-tab-panel--tasks' : ''}${isActive ? '' : ' st-tab-panel--ghost'}`,
          }, ...renderMainTabContent(tabId))
        }

        function renderDetailTabPanel(tabId, isActive) {
          return h('div', {
            key: tabId,
            role: 'tabpanel',
            id: `${uid}-detail-${detailEmployeeUid}-${tabId}-panel`,
            'aria-labelledby': `${uid}-detail-${detailEmployeeUid}-${tabId}-tab`,
            tabIndex: isActive ? 0 : -1,
            'aria-hidden': isActive ? undefined : 'true',
            className: `st-tab-panel${isActive ? '' : ' st-tab-panel--ghost'}`,
          }, ...renderDetailTabContent(tabId))
        }

        function renderMainPanelStack() {
          return h('div', { key: 'main-panel-stack', className: 'st-panel-stack' },
            ...TOP_TAB_IDS.map((tabId) => renderMainTabPanel(tabId, tabId === activeTab)))
        }

        function renderDetailPanelStack() {
          return h('div', { key: 'detail-panel-stack', className: 'st-panel-stack' },
            ...DETAIL_TAB_IDS.map((tabId) => renderDetailTabPanel(tabId, tabId === detailTab)))
        }

        const trigger = h('button', {
          ref: openButtonRef,
          type: 'button',
          className: 'st-trigger',
          onClick: openPanel,
          disabled: open,
          'aria-haspopup': 'dialog',
          'aria-expanded': open,
          'aria-hidden': open ? 'true' : undefined,
        }, h(Icon, { name: 'team', size: 14 }), h('span', {}, t('open')))

        if (!open) {
          return h(React.Fragment, null,
            h('style', { key: 'superteam-panel-style' }, CSS),
            trigger)
        }

        function refreshCurrent() {
          if (refreshDisabled) return
          if (detailEmployeeUid) {
            if (detailFetchRef.current) return
            const requestId = ++detailRequestRef.current
            detailEmployeeRef.current = { roleId: detailEmployeeUid, requestId }
            void loadRoleDetail(detailEmployeeUid, { requestId })
          } else {
            if (activeTab === 'templates') {
              clearTemplatePreview()
              setTemplateNotice('')
              setTemplateActionError('')
            }
            void load()
            if (activeTab === 'tools') void loadToolLibrary(true)
            if (activeTab === 'documents') {
              void loadDocumentLibrary(true)
              if (documentDetail?.id) void loadDocumentDetail(documentDetail.id)
            }
            if (activeTab === 'mailbox') void loadMailboxView(true)
          }
        }

        const refreshDisabled = detailEmployeeUid
          ? Boolean(busy) || detailLoading || Boolean(detailLoadingMore)
          : Boolean(busy) || loading

        const subtitle = data?.initialized && data.project?.name
          ? `${t('panelSubtitle')} · ${data.project.name}`
          : t('panelSubtitle')

        const header = h('header', {
          className: `st-header${dragging ? ' st-header--dragging' : ''}`,
          onPointerDown: beginDrag,
          onPointerMove: moveDrag,
          onPointerUp: endDrag,
          onPointerCancel: endDrag,
          onLostPointerCapture: loseDragCapture,
        },
          detailEmployeeUid
            ? h(React.Fragment, null,
                h('button', { type: 'button', className: 'st-btn st-btn--ghost st-btn--sm st-back', onClick: closeRoleDetail, disabled: Boolean(busy), 'aria-label': t('back'), title: t('back') },
                  h(Icon, { name: 'arrowLeft', size: 16 }),
                  h('span', {}, t('backShort'))),
                h('div', { className: 'st-detail-id' },
                  h('div', { className: `st-role-avatar${detailRole?.is_primary_pm ? ' st-role-avatar--lead' : ''}`, 'aria-hidden': true }, initialFor(detailRole?.name, detailEmployeeUid)),
                  h('div', { className: 'st-brand-text' },
                    h('h2', { ref: detailTitleRef, id: `${uid}-title`, tabIndex: -1, className: 'st-detail-name' }, detailRole?.name ?? detailEmployeeUid),
                    h('div', { className: 'st-detail-sub' },
                      h('span', { className: 'st-id' }, detailEmployeeUid),
                      detailRole
                        ? h('span', { className: 'st-role-flag' },
                            (detailRole.role_names ?? []).join(' / ') || '—')
                        : null))))
            : h('div', { className: 'st-brand' },
                h('div', { className: 'st-brand-icon', 'aria-hidden': true }, h(Icon, { name: 'team', size: 18 })),
                h('div', { className: 'st-brand-text' },
                  h('h2', { ref: mainTitleRef, id: `${uid}-title`, tabIndex: -1, className: 'st-header-title' }, t('panelTitle')),
                  h('div', { className: 'st-header-sub' }, subtitle))),
          h('div', { className: 'st-header-actions' },
            data?.initialized && !detailEmployeeUid ? h(Badge, { tone: headerBadgeTone }, headerBadgeLabel) : null,
            !detailEmployeeUid && data?.initialized && data?.office?.pm_session_id
              ? h('button', {
                  type: 'button',
                  className: 'st-btn st-btn--secondary st-btn--sm',
                  onClick: () => {
                    setMeetingOpen(true)
                    setNotice('')
                    setError('')
                  },
                  disabled: Boolean(busy) || editing || adoptConfirm || Boolean(roleResetConfirm),
                  title: t('meetingHint'),
                  'aria-label': t('meetingButton'),
                },
                  h(Icon, { name: 'team', size: 15 }),
                  h('span', {}, t('meetingButton')))
              : null,
            !detailEmployeeUid && data?.employee_chat?.employee_uid
              ? h('button', {
                  type: 'button',
                  className: 'st-btn st-btn--reset st-btn--sm',
                  onClick: () => {
                    setRoleResetConfirm(data.employee_chat.employee_uid)
                    setNotice('')
                    setError('')
                  },
                  disabled: Boolean(busy) || editing || adoptConfirm || Boolean(roleResetConfirm),
                  title: t('roleResetHint'),
                  'aria-label': `${t('roleReset')}: ${data.employee_chat.display_name || data.employee_chat.employee_name || data.employee_chat.employee_uid}`,
                },
                  h(Icon, { name: 'memory', size: 15 }),
                  h('span', {}, busy === 'roleReset' ? t('roleResetPending') : t('roleReset')))
              : null,
            !detailEmployeeUid && !data?.employee_chat?.employee_uid && data?.initialized && data?.office?.is_primary_pm
              ? h('button', {
                  type: 'button',
                  className: 'st-btn st-btn--reset st-btn--sm',
                  onClick: () => {
                    setRoleResetConfirm(data.office?.pm_employee_uid ?? 'pm')
                    setNotice('')
                    setError('')
                  },
                  disabled: Boolean(busy) || editing || adoptConfirm || Boolean(roleResetConfirm),
                  title: t('roleResetHint'),
                  'aria-label': `${t('roleReset')}: PM`,
                },
                  h(Icon, { name: 'memory', size: 15 }),
                  h('span', {}, busy === 'roleReset' ? t('roleResetPending') : t('roleReset')))
              : null,
            detailEmployeeUid && detailData?.employee_chat
              ? h('button', {
                  type: 'button',
                  className: 'st-btn st-btn--reset st-btn--sm',
                  onClick: () => {
                    setRoleResetConfirm(detailEmployeeUid)
                    setNotice('')
                    setError('')
                  },
                  disabled: Boolean(busy) || editing || adoptConfirm || Boolean(roleResetConfirm),
                  title: t('roleResetHint'),
                  'aria-label': `${t('roleReset')}: ${detailRole ? employeeDisplayName(detailRole) : detailEmployeeUid}`,
                },
                  h(Icon, { name: 'memory', size: 15 }),
                  h('span', {}, busy === 'roleReset' ? t('roleResetPending') : t('roleReset')))
              : null,
            h('button', { type: 'button', className: 'st-btn st-btn--ghost st-btn--sm', onClick: refreshCurrent, 'aria-disabled': refreshDisabled, 'aria-busy': refreshDisabled, 'aria-label': t('refresh'), title: t('refresh') },
              h(Icon, { name: 'refresh', size: 15 }),
              h('span', { className: 'st-refresh-label' }, t('refresh'))),
            h('button', { type: 'button', className: 'st-btn st-btn--ghost st-btn--icon st-btn--sm', onClick: () => closePanel(), disabled: Boolean(busy), 'aria-label': t('close'), title: t('close') },
              h(Icon, { name: 'close', size: 16 }))))

        const topTabs = [
          ['overview', t('tabOverview'), null, null],
          ['tasks', t('tabTasks'), tasks.length, null],
          ['versions', t('tabVersions'), Array.isArray(versionsData?.versions) ? versionsData.versions.length : (tabCounts?.versions ?? null),
            data?.iteration?.state === 'active' ? 'success' : data?.iteration?.state === 'paused' ? 'warn' : null],
          ['team', t('tabTeam'), (data?.employees ?? []).length, null],
          ['roles', t('tabRoles'), (data?.roles ?? []).length, null],
          ['repos', t('tabRepos'), (data?.repos ?? []).length, null],
          ['tools', t('tabTools'), toolLibrary ? (toolLibrary.tools ?? []).length : (tabCounts?.tools ?? null), (toolLibrary?.drafts ?? []).length > 0 ? 'warn' : null],
          ['documents', t('tabDocuments'), documentLibrary ? (documentLibrary.documents ?? []).length : (tabCounts?.documents ?? null), null],
          ['mailbox', t('tabMailbox'), mailboxView?.totals?.total ?? tabCounts?.mail ?? null, null],
          ['templates', t('tabTemplates'), templates ? templates.length : (tabCounts?.templates ?? null), null],
          ['watch', t('tabWatch'), null, tickDotTone],
        ]
        const topTabStrip = data?.initialized
          ? h('div', { className: 'st-tabs', role: 'tablist', 'aria-label': t('panelTitle') },
              ...topTabs.map(([tabId, label, count, dotTone]) => h('button', {
                key: tabId,
                type: 'button',
                role: 'tab',
                id: `${uid}-tab-${tabId}`,
                ref: (node) => { topTabRefs.current[tabId] = node },
                tabIndex: activeTab === tabId ? 0 : -1,
                'aria-selected': activeTab === tabId,
                'aria-controls': activeTab === tabId ? `${uid}-panel-${tabId}` : undefined,
                'aria-label': tabId === 'watch' ? `${t('tabWatch')} · ${tickLabel}` : undefined,
                className: 'st-tab',
                disabled: Boolean(busy) || editing || adoptConfirm,
                onClick: () => switchTab(tabId),
                onKeyDown: (event) => moveTopTab(event, tabId),
              }, label,
              dotTone ? h('span', { className: `st-tab-dot st-tab-dot--${dotTone}`, 'aria-hidden': true }) : null,
              count !== null && count !== undefined ? h('span', { className: 'st-tab-count' }, String(count)) : null)))
          : null

        const detailTabDefs = [
          ['overview', t('overview')],
          ['records', t('records')],
          ['memory', t('memory')],
        ]
        const detailTabStrip = detailEmployeeUid
          ? h('div', { className: 'st-tabs', role: 'tablist', 'aria-label': detailRole?.name ?? detailEmployeeUid ?? t('title') },
              ...detailTabDefs.map(([tabId, label]) => h('button', {
                key: tabId,
                type: 'button',
                role: 'tab',
                id: `${uid}-detail-${detailEmployeeUid}-${tabId}-tab`,
                ref: (node) => { tabRefs.current[tabId] = node },
                tabIndex: detailTab === tabId ? 0 : -1,
                'aria-selected': detailTab === tabId,
                'aria-controls': detailTab === tabId ? `${uid}-detail-${detailEmployeeUid}-${tabId}-panel` : undefined,
                className: 'st-tab',
                disabled: Boolean(busy) || Boolean(deleteConfirmRole),
                onClick: () => { focusAfterLoadMoreRef.current = null; setDetailTab(tabId); setDetailError('') },
                onKeyDown: (event) => moveDetailTab(event, tabId),
              }, label)))
          : null

        const progressActive = Boolean((loading && data) || (detailEmployeeUid && (detailLoading || detailLoadingMore)))
        const progress = h('div', { className: `st-progress${progressActive ? ' is-active' : ''}`, 'aria-hidden': true },
          h('div', { className: 'st-progress-bar' }))
        const liveBusyText = loading && data
          ? t('refreshing')
          : detailEmployeeUid && detailLoading && detailData
            ? t('detailLoading')
            : detailEmployeeUid && detailLoadingMore
              ? t('loadingMore')
              : ''

        const measuringMain = Boolean(!detailEmployeeUid && data?.initialized && mainPanelHeight === null)
        const measuringDetail = Boolean(detailEmployeeUid && detailData && detailPanelHeight === null)
        const fixedBodyHeight = detailEmployeeUid
          ? (detailData && detailPanelHeight ? detailPanelHeight : null)
          : (data?.initialized && mainPanelHeight ? mainPanelHeight : null)
        const bodyChildren = []
        const resetTargetRole = roleResetConfirm
          ? ((data?.employees ?? []).find(employee => employee.uid === roleResetConfirm)
            ?? detailRole
            ?? (data?.employee_chat?.employee_uid === roleResetConfirm ? data.employee_chat : null))
          : null
        const resetTargetLabel = resetTargetRole
          ? employeeDisplayName(resetTargetRole)
          : (roleResetConfirm ?? '')
        const roleResetBanner = roleResetConfirm
          ? h('div', {
              key: 'role-reset-confirm',
              className: 'st-reset-confirm',
              role: 'region',
              'aria-label': t('roleResetConfirmTitle'),
            },
              h('div', { className: 'st-reset-confirm-title' }, `${t('roleResetConfirmTitle')} ${resetTargetLabel}`),
              h('div', {}, t('roleResetConfirmText')),
              h('div', { className: 'st-reset-confirm-actions' },
                h('button', { type: 'button', className: 'st-btn st-btn--primary st-btn--sm', onClick: () => { void resetRoleContext(roleResetConfirm) }, disabled: Boolean(busy) }, busy === 'roleReset' ? t('roleResetPending') : t('roleResetConfirm')),
                h('button', { type: 'button', className: 'st-btn st-btn--secondary st-btn--sm', onClick: () => setRoleResetConfirm(null), disabled: Boolean(busy) }, t('cancel'))))
          : null
        if (roleResetBanner) bodyChildren.push(roleResetBanner)
        if (measuringMain) {
          bodyChildren.push(renderMainPanelStack())
        } else if (measuringDetail) {
          bodyChildren.push(renderDetailPanelStack())
        } else if (!data) {
          if (error) {
            bodyChildren.push(h('div', { key: 'error-state', className: 'st-state-fill', role: 'alert' },
              emptyState({
                icon: 'alert',
                title: t('loadFailed'),
                text: error,
                action: h('button', { type: 'button', className: 'st-btn st-btn--secondary st-btn--sm', onClick: () => { panelRef.current?.focus?.(); void load() }, disabled: loading }, t('refresh')),
              })))
          } else {
            bodyChildren.push(h('div', { key: 'loader', className: 'st-loader', role: 'status' },
              h('div', { className: 'st-spinner', 'aria-hidden': true }),
              h('span', {}, t('loading'))))
          }
        } else if (detailEmployeeUid) {
          if (detailError && detailData) {
            bodyChildren.push(h('div', { key: 'detail-error', ref: detailErrorRef, tabIndex: -1, className: 'st-alert', role: 'alert' },
              h(Icon, { name: 'alert', size: 16 }),
              h('span', {}, detailError)))
          }
          if (detailLoading && !detailData) {
            bodyChildren.push(h('div', { key: 'detail-loader', className: 'st-loader', role: 'status' },
              h('div', { className: 'st-spinner', 'aria-hidden': true }),
              h('span', {}, t('detailLoading'))))
          } else if (detailError && !detailData) {
            bodyChildren.push(h('div', { key: 'detail-error-state', className: 'st-state-fill', role: 'alert' },
              emptyState({
                icon: 'alert',
                title: t('detailLoadFailed'),
                text: detailError,
                action: h('button', {
                  type: 'button',
                  className: 'st-btn st-btn--secondary st-btn--sm',
                  onClick: () => {
                    if (!detailEmployeeUid) return
                    if (detailFetchRef.current) return
                    detailTitleRef.current?.focus?.()
                    const requestId = ++detailRequestRef.current
                    detailEmployeeRef.current = { roleId: detailEmployeeUid, requestId }
                    void loadRoleDetail(detailEmployeeUid, { requestId })
                  },
                }, t('refresh')),
              })))
          } else if (detailData) {
            bodyChildren.push(renderDetailTabPanel(detailTab, true))
          }
        } else {
          if (error) {
            bodyChildren.push(h('div', { key: 'error', ref: errorRef, tabIndex: -1, className: 'st-alert', role: 'alert' },
              h(Icon, { name: 'alert', size: 16 }),
              h('span', {}, error)))
          }
          if (refreshFailed) {
            bodyChildren.push(h('div', { key: 'stale', className: 'st-banner st-banner--warn', role: 'status' },
              h(Icon, { name: 'alert', size: 15 }),
              h('span', {}, t('refreshFailedStale'))))
          }
          if (notice) {
            bodyChildren.push(h('div', { key: 'notice', className: 'st-banner st-banner--success', role: 'status' },
              h(Icon, { name: 'check', size: 15 }),
              h('span', {}, notice)))
          }
          if (usageLoading) {
            bodyChildren.push(h('div', { key: 'usage-loading', className: 'st-banner', role: 'status' },
              h(Icon, { name: 'activity', size: 15 }),
              h('span', {}, t('usageLoadingNotice'))))
          }
          if (!data.initialized) {
            if (showTemplateBeforeInit) {
              bodyChildren.push(h('div', { key: 'preinit-templates', className: 'st-preinit-templates' },
                ...renderTemplatesTab()))
            } else {
            const hint = data.session_preset === 'superteam' ? t('initHintSuperteam') : t('initHintOther')
            const action = h('div', { className: 'st-card-actions' },
              data.can_bind
                ? h('button', { type: 'button', className: 'st-btn st-btn--primary', onClick: () => { void bindSession() }, disabled: Boolean(busy) },
                    h(Icon, { name: 'team', size: 15 }),
                    busy === 'bind' ? t('binding') : t('bind'))
                : null,
              data.can_bind && data.session_preset === 'superteam'
                ? h('button', {
                    type: 'button',
                    className: 'st-btn st-btn--secondary',
                    onClick: () => {
                      setShowTemplateBeforeInit(true)
                      setActiveTab('templates')
                      setTemplateNotice('')
                      setTemplateActionError('')
                    },
                    disabled: Boolean(busy),
                  }, h(Icon, { name: 'list', size: 15 }), t('templateChooseFirst'))
                : null,
              h('button', {
                type: 'button',
                className: data.can_bind ? 'st-btn st-btn--secondary' : 'st-btn st-btn--primary',
                onClick: () => { void quickCreateTeam() },
                disabled: Boolean(busy),
                title: t('quickCreateTeamHint'),
              }, h(Icon, { name: 'plus', size: 15 }),
                busy === 'createTeam' ? t('creatingTeam') : t('quickCreateTeam')))
            bodyChildren.push(h('div', { key: 'uninitialized', className: 'st-state-fill' },
              emptyState({
                icon: 'team',
                title: t('notInitialized'),
                large: true,
                text: h(React.Fragment, null,
                  h('span', {}, hint),
                  h('div', { className: 'st-empty-workspace' },
                    h(Icon, { name: 'folder', size: 14 }),
                    h('span', { className: 'st-mono' }, data.workspace ?? '-'))),
                action,
              })))
            }
          } else {
            bodyChildren.push(renderMainTabPanel(activeTab, true))
          }
        }

        const liveOffset = dragRef.current
          ? { x: dragRef.current.currentX, y: dragRef.current.currentY }
          : dragOffset
        const compactDialog = data ? (!data.initialized && !showTemplateBeforeInit) : (lastInitializedRef.current !== true || Boolean(error))
        const dialog = h('div', {
          className: 'st-backdrop',
          onMouseDown: (event) => { if (event.target === event.currentTarget) closePanel() },
        }, h('div', {
          ref: panelRef,
          role: 'dialog',
          'aria-modal': true,
          'aria-labelledby': `${uid}-title`,
          tabIndex: -1,
          className: `st-dialog${compactDialog ? ' st-dialog--compact' : ''}`,
          style: { transform: `translate(${liveOffset.x}px, ${liveOffset.y}px)` },
          onMouseDown: (event) => event.stopPropagation(),
        },
          header,
          detailEmployeeUid ? detailTabStrip : topTabStrip,
          progress,
          h('span', { className: 'st-sr-only', role: 'status', 'aria-live': 'polite' }, liveBusyText),
          h('div', { ref: bodyRef, className: 'st-body', style: fixedBodyHeight ? { height: `${fixedBodyHeight}px` } : undefined }, ...bodyChildren)))

        return h(React.Fragment, null,
          h('style', { key: 'superteam-panel-style' }, CSS),
          trigger,
          ReactDOM.createPortal(dialog, document.body),
          roleChatGate
            ? h(RoleChatGate, {
                key: roleChatGate.key,
                gate: roleChatGate,
                t,
                onClose: () => setRoleChatGate(null),
                onMessage: leaveRoleChatMessage,
                onForce: forceRoleChatMeeting,
              })
            : null,
          meetingOpen && data?.initialized
            ? h(RoleMeetingDialog, {
                key: 'superteam-meeting',
                t,
                sessionId,
                employees: data.employees ?? [],
                roles: data.roles ?? [],
                onClose: () => setMeetingOpen(false),
                onOpenPm: (pmSessionId) => {
                  const workspaceUi = ctx.get('uiWorkspace')
                  if (workspaceUi && typeof workspaceUi.openSession === 'function') {
                    workspaceUi.openSession(pmSessionId)
                    setMeetingOpen(false)
                    closePanel()
                  }
                },
              })
            : null,
          ticketTaskId && data?.initialized
            ? h(TicketDialog, {
                key: 'superteam-ticket',
                t,
                taskId: ticketTaskId,
                sessionId,
                readOnly: !isPrimary,
                onFieldValuesSaved: () => { void load() },
                onClose: () => setTicketTaskId(null),
                displayName,
                statusLabel,
                outcomeLabel,
                priorityLabel,
                dateLabel,
              })
            : null,
          ticketMove && data?.initialized
            ? h(TicketMoveDialog, {
                key: `superteam-ticket-move-${ticketMove.task.id}-${ticketMove.action}`,
                t,
                sessionId,
                task: ticketMove.task,
                action: ticketMove.action,
                onClose: () => setTicketMove(null),
                onDone: handleTicketMoveDone,
              })
            : null)
      }

      function TeamHome(props) {
        const t = typeof props.t === 'function' ? props.t : fallbackText
        const HOME_TAB_IDS = ['overview', 'team', 'watch', 'tasks']
        const uidRef = React.useRef(null)
        if (!uidRef.current) uidRef.current = `st-home-${Math.random().toString(36).slice(2, 10)}`
        const uid = uidRef.current

        const [teams, setTeams] = React.useState(null)
        const [listErrors, setListErrors] = React.useState([])
        const [loading, setLoading] = React.useState(true)
        const [refreshing, setRefreshing] = React.useState(false)
        const [pageError, setPageError] = React.useState('')
        const [refreshFailed, setRefreshFailed] = React.useState(false)
        const [selectedId, setSelectedId] = React.useState(null)
        const [team, setTeam] = React.useState(null)
        const ticketFieldDefinitions = Array.isArray(team?.ticket_fields) ? team.ticket_fields : []
        const [teamLoading, setTeamLoading] = React.useState(false)
        const [teamError, setTeamError] = React.useState('')
        const [actionError, setActionError] = React.useState('')
        const [activeTab, setActiveTab] = React.useState('overview')
        const [taskQuery, setTaskQuery] = React.useState('')
        const [taskStatusFilter, setTaskStatusFilter] = React.useState('all')
        const [taskTypeFilter, setTaskTypeFilter] = React.useState('all')
        const [taskLabelFilter, setTaskLabelFilter] = React.useState('all')
        const [taskFieldFilters, setTaskFieldFilters] = React.useState({})
        const [fieldFiltersOpen, setFieldFiltersOpen] = React.useState(false)
        const [selectedSharedViewId, setSelectedSharedViewId] = React.useState(null)
        const [ticketTaskId, setTicketTaskId] = React.useState(null)
        const [taskLayout, setTaskLayout] = React.useState('list')
        const [selectedViewId, setSelectedViewId] = React.useState(null)
        const [roleId, setRoleId] = React.useState(null)
        const [roleTab, setRoleTab] = React.useState('overview')
        const [roleDetail, setRoleDetail] = React.useState(null)
        const [roleLoading, setRoleLoading] = React.useState(false)
        const [roleLoadingMore, setRoleLoadingMore] = React.useState('')
        const [roleError, setRoleError] = React.useState('')
        const [roleChatBusy, setRoleChatBusy] = React.useState(false)
        const [roleChatError, setRoleChatError] = React.useState('')
        const [roleChatGate, setRoleChatGate] = React.useState(null)
        const [roleResetConfirm, setRoleResetConfirm] = React.useState(null)
        const [roleResetBusy, setRoleResetBusy] = React.useState('')
        const [roleResetError, setRoleResetError] = React.useState('')

        const aliveRef = React.useRef(true)
        const teamsRef = React.useRef(null)
        const selectedIdRef = React.useRef(null)
        const teamRef = React.useRef(null)
        const roleIdRef = React.useRef(null)
        const roleDetailRef = React.useRef(null)
        const listRequestRef = React.useRef(0)
        const teamRequestRef = React.useRef(0)
        const roleRequestRef = React.useRef(0)
        const roleSeqRef = React.useRef(0)
        const roleFetchInFlightRef = React.useRef(null)
        const topTabRefs = React.useRef({})
        const topTabFocusRef = React.useRef(null)
        const roleTabRefs = React.useRef({})
        const roleTabFocusRef = React.useRef(null)
        const employeeDetailButtonRefs = React.useRef({})
        const lastRoleButtonRef = React.useRef(null)
        const restoreRoleFocusRef = React.useRef(false)
        const focusRoleOnOpenRef = React.useRef(false)
        const roleBackRef = React.useRef(null)
        const taskSearchRef = React.useRef(null)

        teamsRef.current = teams
        selectedIdRef.current = selectedId
        teamRef.current = team
        roleIdRef.current = roleId
        roleDetailRef.current = roleDetail

        function statusLabel(status) {
          switch (status) {
            case 'pending': return t('pending')
            case 'active': return t('active')
            case 'delivering': return t('delivering')
            case 'ready_delivery': return t('readyDelivery')
            case 'needs_human': return t('needsHuman')
            case 'delivered': return t('delivered')
            case 'cancelled': return t('taskCancelled')
            default: return status
          }
        }

        function statusTone(status) {
          switch (status) {
            case 'active':
            case 'delivering':
            case 'ready_delivery': return 'accent'
            case 'needs_human': return 'warn'
            case 'delivered': return 'success'
            default: return 'neutral'
          }
        }

        function focusRank(task) {
          switch (task.status) {
            case 'needs_human': return 0
            case 'active': return 1
            case 'delivering': return 2
            case 'ready_delivery': return 3
            case 'pending': return 4
            default: return 5
          }
        }

        function activityLabel(activity) {
          switch (activity?.status) {
            case 'working': return t('activityWorking')
            case 'waiting': return t('activityWaiting')
            default: return t('activityIdle')
          }
        }

        function activityTone(activity) {
          switch (activity?.status) {
            case 'working': return 'success'
            case 'waiting': return 'warn'
            default: return 'neutral'
          }
        }

        function outcomeLabel(outcome) {
          switch (outcome) {
            case 'done': return t('outcomeDone')
            case 'changes': return t('outcomeChanges')
            case 'blocked': return t('outcomeBlocked')
            case 'retry': return t('outcomeRetry')
            case 'delivered': return t('outcomeDelivered')
            default: return outcome ?? '-'
          }
        }

        function outcomeTone(outcome) {
          switch (outcome) {
            case 'done':
            case 'delivered': return 'success'
            case 'changes':
            case 'retry': return 'warn'
            case 'blocked': return 'error'
            default: return 'neutral'
          }
        }

        function priorityLabel(priority) {
          switch (priority) {
            case 'high': return t('priorityHigh')
            case 'low': return t('priorityLow')
            default: return t('priorityNormal')
          }
        }

        function dateLabel(value) {
          if (!value) return '-'
          try { return new Date(value).toLocaleString() } catch { return String(value) }
        }

        function displayName(id) {
          const role = (team?.roles ?? []).find((candidate) => candidate.role === id)
          return role ? roleDisplayName(role) : (id ?? '-')
        }

        function roleMemoryStat(uid) {
          return (team?.memory ?? []).find((item) => item.employee_uid === uid) ?? null
        }

        function memoryNeedsCompaction(chars) {
          const warn = team?.settings?.memoryWarnChars
          return Number.isFinite(warn) && Number(chars) > warn
        }

        function initialFor(name, fallback) {
          const text = String(name || fallback || '?').trim()
          const chars = Array.from(text)
          return (chars[0] || '?').toUpperCase()
        }

        function metaItem(label, value) {
          return h('div', { className: 'st-meta-item' },
            h('span', { className: 'st-meta-label' }, label),
            h('span', { className: 'st-meta-value' }, value))
        }

        function statTile(label, value, tone, key) {
          return h('div', { key, className: 'st-stat' },
            h('span', { className: 'st-stat-label' }, label),
            h('span', { className: `st-stat-value${tone ? ` st-text-${tone}` : ''}` }, String(value)))
        }

        function emptyState(options) {
          const { icon, title, text, action, large } = options
          return h('div', { className: `st-empty${large ? ' st-empty--large' : ''}` },
            icon ? h('div', { className: 'st-empty-icon', 'aria-hidden': true }, h(Icon, { name: icon, size: large ? 22 : 18 })) : null,
            h('h3', { className: 'st-empty-title' }, title),
            text ? h('div', { className: 'st-empty-text' }, text) : null,
            action || null)
        }

        function alertNode(text, key) {
          return h('div', { key, className: 'st-alert', role: 'alert' },
            h(Icon, { name: 'alert', size: 16 }),
            h('span', {}, text))
        }

        function retryButton(onClick, key) {
          return h('button', { key, type: 'button', className: 'st-btn st-btn--secondary st-btn--sm', onClick },
            h(Icon, { name: 'refresh', size: 14 }), t('homeRetry'))
        }

        function taskMatchesQuery(task, query) {
          if (!query) return true
          const customValues = task.custom_fields && typeof task.custom_fields === 'object' && !Array.isArray(task.custom_fields)
            ? task.custom_fields
            : {}
          const haystack = [
            task.id,
            task.title,
            task.question,
            statusLabel(task.status),
            task.current_role ? displayName(task.current_role) : '',
            task.current_employee_name ?? '',
            task.assignee_employee_name ?? '',
            task.reporter_employee_uid ?? '',
            task.priority ? priorityLabel(task.priority) : '',
            ticketTypeText(task.type, t),
            task.severity ? ticketSeverityText(task.severity, t) : '',
            ...(Array.isArray(task.labels) ? task.labels : []),
            task.resolution ? ticketResolutionText(task.resolution, t) : '',
            ...ticketFieldDefinitions.map(field => field.label),
            ...Object.entries(customValues).flatMap(([key, value]) => [key, value === true ? 'true' : value === false ? 'false' : String(value ?? '')]),
          ].map((value) => String(value ?? '')).join(' ').toLowerCase()
          return haystack.includes(query)
        }

        function clearTaskFilters() {
          setTaskQuery('')
          setTaskStatusFilter('all')
          setTaskTypeFilter('all')
          setTaskLabelFilter('all')
          setTaskFieldFilters({})
          setFieldFiltersOpen(false)
          setSelectedSharedViewId(null)
          setSelectedViewId(null)
          taskSearchRef.current?.focus?.()
        }

        function applyTaskView(viewId) {
          if (!viewId) {
            setSelectedViewId(null)
            return
          }
          const view = (team?.task_views ?? []).find(item => item.id === viewId)
          if (!view) return
          const filters = view.filters ?? {}
          setTaskQuery(typeof filters.query === 'string' ? filters.query : '')
          setTaskStatusFilter(typeof filters.status === 'string' ? filters.status : 'all')
          setTaskTypeFilter(typeof filters.type === 'string' ? filters.type : 'all')
          setTaskLabelFilter(typeof filters.label === 'string' ? filters.label : 'all')
          const fieldDefs = Array.isArray(team?.ticket_fields) ? team.ticket_fields : []
          const nextFieldFilters = ticketFieldFilterStateFromView(filters.custom_fields, fieldDefs)
          setTaskFieldFilters(nextFieldFilters)
          setFieldFiltersOpen(Object.keys(nextFieldFilters).length > 0)
          setTaskLayout(view.layout === 'board' ? 'board' : 'list')
          setSelectedViewId(view.id)
          setSelectedSharedViewId(null)
        }

        function applySharedTaskView(sharedViewId) {
          if (!sharedViewId) {
            setSelectedSharedViewId(null)
            return
          }
          const view = (team?.shared_task_views ?? []).find(item => item.id === sharedViewId)
          if (!view) return
          const filters = view.filters ?? {}
          setTaskQuery(typeof filters.query === 'string' ? filters.query : '')
          setTaskStatusFilter(typeof filters.status === 'string' ? filters.status : 'all')
          setTaskTypeFilter(typeof filters.type === 'string' ? filters.type : 'all')
          setTaskLabelFilter(typeof filters.label === 'string' ? filters.label : 'all')
          const fieldDefs = Array.isArray(team?.ticket_fields) ? team.ticket_fields : []
          const nextFieldFilters = ticketFieldFilterStateFromView(filters.custom_fields, fieldDefs)
          setTaskFieldFilters(nextFieldFilters)
          setFieldFiltersOpen(Object.keys(nextFieldFilters).length > 0)
          setTaskLayout(view.layout === 'board' ? 'board' : 'list')
          setSelectedViewId(null)
          setSelectedSharedViewId(view.id)
        }

        function renderTaskFocusItem(task) {
          return h('div', { key: task.id, className: 'st-focus-item' },
            h('div', { className: 'st-item-head' },
              h('div', { className: 'st-item-title' },
                h('span', { className: 'st-id' }, task.id ?? '-'),
                ticketTypeTag(task.type, t, (typeof data !== 'undefined' ? data?.ticket_types : team?.ticket_types) ?? []),
                h('span', {}, task.title || '-')),
              h(Badge, { tone: statusTone(task.status), dot: true }, statusLabel(task.status))),
            h('div', { className: 'st-item-meta' },
              task.status !== 'delivered' && task.current_role ? h('span', {}, `${t('taskCurrentRole')} · ${displayName(task.current_role)}`) : null,
              task.current_employee_name ? h('span', {}, `${t('ticketAssignee')} · ${task.current_employee_name}`) : null,
              task.failures > 0 ? h('span', { className: 'st-text-warn' }, `${t('retries')} ${task.failures}`) : null,
              ...ticketMetaItems(task, t, ticketFieldDefinitions, (typeof data !== 'undefined' ? data?.ticket_types : team?.ticket_types) ?? []),
              h('button', { type: 'button', className: 'st-btn st-btn--ghost st-btn--sm', onClick: () => setTicketTaskId(task.id) }, t('ticketOpen')),
              task.priority && task.priority !== 'normal' ? h('span', {}, priorityLabel(task.priority)) : null),
            task.question ? h('div', { className: 'st-task-question' },
              h(Icon, { name: 'alert', size: 14 }),
              h('span', {}, task.question)) : null)
        }

        function renderTaskRow(task) {
          return h('div', { key: task.id, className: 'st-task-row' },
            h('div', { className: 'st-item-head' },
              h('div', { className: 'st-item-title' },
                h('span', { className: 'st-id' }, task.id ?? '-'),
                ticketTypeTag(task.type, t, (typeof data !== 'undefined' ? data?.ticket_types : team?.ticket_types) ?? []),
                h('span', {}, task.title || '-'),
                task.priority === 'high'
                  ? h(Badge, { tone: 'warn' }, t('priorityHigh'))
                  : task.priority === 'low' ? h(Badge, { tone: 'neutral' }, t('priorityLow')) : null),
              h(Badge, { tone: statusTone(task.status), dot: true }, statusLabel(task.status))),
            h('div', { className: 'st-item-meta' },
              task.status !== 'delivered' && task.current_role ? h('span', {}, `${t('taskCurrentRole')} · ${displayName(task.current_role)}`) : null,
              task.current_employee_name ? h('span', {}, `${t('ticketAssignee')} · ${task.current_employee_name}`) : null,
              task.status === 'delivered'
                ? h('span', {}, `${t('delivered')} · ${dateLabel(task.delivered_at ?? task.updated_at)}`)
                : h('span', {}, dateLabel(task.updated_at)),
              task.failures > 0 ? h('span', { className: 'st-text-warn' }, `${t('retries')} ${task.failures}`) : null,
              ...ticketMetaItems(task, t, ticketFieldDefinitions, (typeof data !== 'undefined' ? data?.ticket_types : team?.ticket_types) ?? []),
              h('button', { type: 'button', className: 'st-btn st-btn--ghost st-btn--sm', onClick: () => setTicketTaskId(task.id) }, t('ticketOpen'))),
            task.question ? h('div', { className: 'st-task-question' },
              h(Icon, { name: 'alert', size: 14 }),
              h('span', {}, task.question)) : null)
        }

        function renderRecord(record, index) {
          return h('div', { key: `${record.id ?? record.task_id}-${record.at}-${record.step_index}-${index}`, className: 'st-record' },
            h('div', { className: 'st-record-head' },
              h('div', { className: 'st-record-title' },
                h('span', { className: 'st-id' }, record.task_id ?? '-'),
                h('span', {}, record.task_title ?? '')),
              h(Badge, { tone: outcomeTone(record.outcome ?? record.task_status) }, outcomeLabel(record.outcome ?? record.task_status ?? '-'))),
            h('div', { className: 'st-record-meta' }, `${dateLabel(record.at)} · ${displayName(record.role ?? roleIdRef.current)}`),
            record.summary ? h('p', { className: 'st-record-summary' }, record.summary) : null,
            record.evidence ? h('div', { className: 'st-record-field' },
              h('span', { className: 'st-record-field-label' }, t('evidence')),
              h('p', { className: 'st-record-field-text' }, record.evidence)) : null,
            record.risks ? h('div', { className: 'st-record-field' },
              h('span', { className: 'st-record-field-label' }, t('risks')),
              h('p', { className: 'st-record-field-text' }, record.risks)) : null)
        }

        function withOffsets(result) {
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

        function resetRoleView() {
          roleRequestRef.current += 1
          roleSeqRef.current += 1
          roleFetchInFlightRef.current = null
          roleIdRef.current = null
          roleDetailRef.current = null
          setRoleId(null)
          setRoleTab('overview')
          setRoleDetail(null)
          setRoleLoading(false)
          setRoleLoadingMore('')
          setRoleError('')
          setRoleChatError('')
          setRoleChatBusy(false)
        }

        async function loadRoleDetail(targetRoleId, options = {}) {
          const workspaceId = selectedIdRef.current
          if (!workspaceId || !targetRoleId) return
          if (roleFetchInFlightRef.current) return
          const requestId = options.requestId ?? roleRequestRef.current
          const appendRecords = options.appendRecords === true
          const appendMemory = options.appendMemory === true
          const currentDetail = roleDetailRef.current
          const recordsOffset = options.recordsOffset
            ?? (appendRecords
              ? currentDetail?.records?.next_offset ?? ((currentDetail?.records?.offset ?? 0) + (currentDetail?.records?.items?.length ?? 0))
              : 0)
          const memoryOffset = options.memoryOffset
            ?? (appendMemory
              ? currentDetail?.memory?.next_offset ?? ((currentDetail?.memory?.offset ?? 0) + (currentDetail?.memory?.content?.length ?? 0))
              : 0)
          const fetchId = ++roleSeqRef.current
          const fetchToken = { roleId: targetRoleId, requestId, fetchId, workspaceId }
          roleFetchInFlightRef.current = fetchToken
          const isCurrent = () => aliveRef.current
            && roleFetchInFlightRef.current === fetchToken
            && requestId === roleRequestRef.current
            && selectedIdRef.current === workspaceId
            && roleIdRef.current === targetRoleId
          if (!appendRecords && !appendMemory) {
            if (!currentDetail) setRoleLoading(true)
            setRoleError('')
          } else {
            setRoleLoadingMore(appendRecords ? 'records' : 'memory')
            setRoleError('')
          }
          try {
            const result = await call('getTeamEmployeeDetail', {
              workspace_id: workspaceId,
              employee_uid: targetRoleId,
              records_offset: recordsOffset,
              records_limit: 20,
              memory_offset: memoryOffset,
              memory_limit: 12000,
            })
            if (!isCurrent()) return
            const normalizedResult = withOffsets(result)
            let nextData
            if (appendRecords && currentDetail) {
              const seenRecordIds = new Set((currentDetail.records?.items ?? []).map((record) => record.id))
              const appendedRecords = (normalizedResult.records?.items ?? []).filter((record) => !seenRecordIds.has(record.id))
              nextData = {
                ...normalizedResult,
                records: {
                  ...normalizedResult.records,
                  items: [...(currentDetail.records?.items ?? []), ...appendedRecords],
                  offset: currentDetail.records?.offset ?? 0,
                  next_offset: normalizedResult.records?.next_offset ?? recordsOffset,
                },
                memory: currentDetail.memory,
              }
            } else if (appendMemory && currentDetail) {
              nextData = {
                ...currentDetail,
                ...normalizedResult,
                records: currentDetail.records,
                memory: {
                  ...normalizedResult.memory,
                  content: `${currentDetail.memory?.content ?? ''}${normalizedResult.memory?.content ?? ''}`,
                  offset: 0,
                  next_offset: normalizedResult.memory?.next_offset ?? memoryOffset,
                },
              }
            } else {
              nextData = normalizedResult
            }
            roleDetailRef.current = nextData
            setRoleDetail(nextData)
          } catch (err) {
            if (isCurrent()) setRoleError(err instanceof Error ? err.message : String(err))
          } finally {
            if (isCurrent()) {
              if (!appendRecords && !appendMemory) setRoleLoading(false)
              setRoleLoadingMore('')
              roleFetchInFlightRef.current = null
            }
          }
        }

        function openRoleDetail(employee) {
          setActionError('')
          setRoleChatError('')
          setRoleResetConfirm(null)
          setRoleResetError('')
          roleRequestRef.current += 1
          roleSeqRef.current += 1
          roleFetchInFlightRef.current = null
          const requestId = roleRequestRef.current
          roleIdRef.current = employee.uid
          roleDetailRef.current = null
          lastRoleButtonRef.current = employee.uid
          focusRoleOnOpenRef.current = true
          restoreRoleFocusRef.current = false
          setRoleId(employee.uid)
          setRoleTab('overview')
          setRoleDetail(null)
          setRoleLoading(true)
          setRoleLoadingMore('')
          setRoleError('')
          void loadRoleDetail(employee.uid, { requestId })
        }

        function closeRoleDetail() {
          roleRequestRef.current += 1
          roleSeqRef.current += 1
          roleFetchInFlightRef.current = null
          roleIdRef.current = null
          roleDetailRef.current = null
          restoreRoleFocusRef.current = true
          focusRoleOnOpenRef.current = false
          setRoleId(null)
          setRoleTab('overview')
          setRoleDetail(null)
          setRoleLoading(false)
          setRoleLoadingMore('')
          setRoleError('')
          setRoleResetConfirm(null)
          setRoleResetError('')
        }

        function loadMoreRole(tab) {
          if (roleLoading || roleLoadingMore) return
          void loadRoleDetail(roleIdRef.current, {
            requestId: roleRequestRef.current,
            appendRecords: tab === 'records',
            appendMemory: tab === 'memory',
          })
        }

        async function loadTeam(workspaceId, options = {}) {
          const requestId = ++teamRequestRef.current
          const sameTeam = teamRef.current?.workspace_id === workspaceId
          if (!sameTeam) {
            setTeamLoading(true)
            setTeam(null)
            teamRef.current = null
            setTeamError('')
          }
          try {
            const result = await call('getTeam', { workspace_id: workspaceId })
            if (!aliveRef.current || requestId !== teamRequestRef.current || selectedIdRef.current !== workspaceId) return
            teamRef.current = result
            setTeam(result)
            setTeamError('')
            if (options.reloadRole === true && roleIdRef.current) {
              const stillExists = (result.employees ?? []).some((employee) => employee.uid === roleIdRef.current)
              if (stillExists) {
                roleRequestRef.current += 1
                roleSeqRef.current += 1
                roleFetchInFlightRef.current = null
                setRoleError('')
                void loadRoleDetail(roleIdRef.current, { requestId: roleRequestRef.current })
              } else {
                resetRoleView()
              }
            }
          } catch (err) {
            if (aliveRef.current && requestId === teamRequestRef.current && selectedIdRef.current === workspaceId) {
              if (options.reloadRole === true) setRefreshFailed(true)
              setTeamError(err instanceof Error ? err.message : String(err))
            }
          } finally {
            if (aliveRef.current && requestId === teamRequestRef.current && selectedIdRef.current === workspaceId) {
              setTeamLoading(false)
            }
          }
        }

        async function loadTeams(options = {}) {
          const isRefresh = options.refresh === true
          const preferredId = options.preferredId ?? selectedIdRef.current
          const requestId = ++listRequestRef.current
          if (isRefresh) setRefreshing(true)
          else setLoading(true)
          setPageError('')
          if (isRefresh) setRefreshFailed(false)
          try {
            const result = await call('listTeams', {})
            if (!aliveRef.current || requestId !== listRequestRef.current) return
            const nextTeams = Array.isArray(result?.teams) ? result.teams : []
            const nextErrors = Array.isArray(result?.errors) ? result.errors : []
            teamsRef.current = nextTeams
            setTeams(nextTeams)
            setListErrors(nextErrors)
            const nextId = preferredId && nextTeams.some((item) => item.workspace_id === preferredId)
              ? preferredId
              : nextTeams[0]?.workspace_id ?? null
            if (nextId !== selectedIdRef.current) {
              resetRoleView()
              setActionError('')
              setTeamError('')
              setActiveTab('overview')
              setTaskQuery('')
              setTaskStatusFilter('all')
              setTaskTypeFilter('all')
              setTaskLabelFilter('all')
              setTaskFieldFilters({})
              setFieldFiltersOpen(false)
              setSelectedSharedViewId(null)
              setTaskLayout('list')
              setSelectedViewId(null)
              setSelectedId(nextId)
              selectedIdRef.current = nextId
              setTeam(null)
              teamRef.current = null
            }
            if (nextId) {
              await loadTeam(nextId, { reloadRole: isRefresh })
            } else {
              teamRequestRef.current += 1
              setTeam(null)
              teamRef.current = null
              setTeamLoading(false)
              setTeamError('')
              resetRoleView()
            }
          } catch (err) {
            if (!aliveRef.current || requestId !== listRequestRef.current) return
            setPageError(err instanceof Error ? err.message : String(err))
            if (isRefresh || (teamsRef.current?.length ?? 0) > 0) setRefreshFailed(true)
          } finally {
            if (aliveRef.current && requestId === listRequestRef.current) {
              setLoading(false)
              setRefreshing(false)
            }
          }
        }

        function selectTeam(workspaceId) {
          if (!aliveRef.current || !workspaceId || workspaceId === selectedIdRef.current) return
          setActionError('')
          teamRequestRef.current += 1
          setSelectedId(workspaceId)
          selectedIdRef.current = workspaceId
          setTeam(null)
          teamRef.current = null
          setTeamError('')
          setTeamLoading(true)
          setActiveTab('overview')
          setTaskQuery('')
          setTaskStatusFilter('all')
          setTaskTypeFilter('all')
          setTaskLabelFilter('all')
          setTaskFieldFilters({})
          setFieldFiltersOpen(false)
          setSelectedSharedViewId(null)
          setTaskLayout('list')
          setSelectedViewId(null)
          resetRoleView()
          void loadTeam(workspaceId)
        }

        function refreshPage() {
          if (loading || refreshing || teamLoading) return
          setActionError('')
          setTeamError('')
          void loadTeams({ refresh: true, preferredId: selectedIdRef.current })
        }

        function retryTeam() {
          const workspaceId = selectedIdRef.current
          if (!workspaceId || teamLoading) return
          setTeamError('')
          setActionError('')
          void loadTeam(workspaceId)
        }

        function openPrimaryPm() {
          const pmSessionId = teamRef.current?.office?.pm_session_id
          if (!pmSessionId) return
          setActionError('')
          const workspaceUi = ctx.get('uiWorkspace')
          if (!workspaceUi || typeof workspaceUi.openSession !== 'function') {
            setActionError(t('homeOpenPmFailed'))
            return
          }
          try {
            pendingPanelOpen = { sessionId: pmSessionId, at: Date.now() }
            workspaceUi.openSession(pmSessionId)
          } catch {
            pendingPanelOpen = null
            setActionError(t('homeOpenPmFailed'))
          }
        }

        function switchTab(tabId) {
          if (!HOME_TAB_IDS.includes(tabId) || tabId === activeTab) return
          setActiveTab(tabId)
        }

        function moveTopTab(event, tabId) {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
          event.preventDefault()
          const currentIndex = HOME_TAB_IDS.indexOf(tabId)
          const nextIndex = event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? HOME_TAB_IDS.length - 1
              : (currentIndex + (event.key === 'ArrowRight' ? 1 : -1) + HOME_TAB_IDS.length) % HOME_TAB_IDS.length
          const nextTab = HOME_TAB_IDS[nextIndex]
          topTabFocusRef.current = nextTab
          setActiveTab(nextTab)
        }

        function moveRoleTab(event, tabId) {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
          event.preventDefault()
          const currentIndex = DETAIL_TAB_IDS.indexOf(tabId)
          const nextIndex = event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? DETAIL_TAB_IDS.length - 1
              : (currentIndex + (event.key === 'ArrowRight' ? 1 : -1) + DETAIL_TAB_IDS.length) % DETAIL_TAB_IDS.length
          const nextTab = DETAIL_TAB_IDS[nextIndex]
          roleTabFocusRef.current = nextTab
          setRoleTab(nextTab)
          setRoleError('')
        }

        React.useEffect(() => {
          aliveRef.current = true
          void loadTeams()
          return () => {
            aliveRef.current = false
            listRequestRef.current += 1
            teamRequestRef.current += 1
            roleRequestRef.current += 1
            roleFetchInFlightRef.current = null
          }
        }, [])

        React.useEffect(() => {
          setTicketTaskId(null)
          setTaskLayout('list')
          setSelectedViewId(null)
        }, [selectedId])

        React.useEffect(() => {
          if (topTabFocusRef.current) {
            const target = topTabFocusRef.current
            topTabFocusRef.current = null
            topTabRefs.current[target]?.focus?.()
          }
        }, [activeTab])

        React.useEffect(() => {
          if (roleTabFocusRef.current) {
            const target = roleTabFocusRef.current
            roleTabFocusRef.current = null
            roleTabRefs.current[target]?.focus?.()
          }
        }, [roleTab, roleId])

        React.useEffect(() => {
          if (roleId) {
            if (focusRoleOnOpenRef.current) {
              focusRoleOnOpenRef.current = false
              roleBackRef.current?.focus?.()
            }
          } else if (restoreRoleFocusRef.current) {
            restoreRoleFocusRef.current = false
            const previous = lastRoleButtonRef.current
            employeeDetailButtonRefs.current[previous]?.focus?.()
          }
        }, [roleId])

        function renderProjectCard(item) {
          const isActive = selectedId === item.workspace_id
          const pmId = item.office?.pm_session_id ?? null
          const pmLabel = pmId ? (item.pm_live ? t('homePmLive') : t('homePmNotLive')) : t('homePmMissing')
          const pmTone = pmId ? (item.pm_live ? 'success' : 'neutral') : 'neutral'
          const tick = item.office?.tick ?? null
          const live = item.tick_live ?? null
          const tickLabel = live
            ? (live.status === 'paused' ? t('tickPaused') : t('tickActive'))
            : (tick ? t('tickUnknown') : t('tickNone'))
          const tickTone = live ? (live.status === 'paused' ? 'warn' : 'success') : 'neutral'
          const needsHuman = item.summary?.needs_human ?? 0
          const disabled = loading || refreshing || Boolean(teamLoading)
          return h('button', {
            key: item.workspace_id,
            type: 'button',
            className: 'st-home-project',
            'aria-current': isActive ? 'true' : undefined,
            disabled,
            onClick: () => selectTeam(item.workspace_id),
          },
            h('span', { className: 'st-home-project-name' },
              h('span', {}, item.project?.name || item.workspace_title || item.workspace || '-'),
              isActive ? h(Badge, { tone: 'accent' }, t('homeSelected')) : null),
            h('span', { className: 'st-home-project-path' },
              h(Icon, { name: 'folder', size: 12 }),
              h('span', { className: 'st-mono' }, item.workspace ?? item.workspace_title ?? '-')),
            h('span', { className: 'st-home-project-meta' },
              h(Badge, { tone: pmTone, dot: Boolean(pmId) }, pmLabel),
              h(Badge, { tone: tickTone, dot: Boolean(tick || live) }, tickLabel),
              needsHuman > 0 ? h(Badge, { tone: 'warn' }, `${t('needsHuman')} ${needsHuman}`) : null),
            h('span', { className: 'st-home-project-counts' },
              `${t('taskCount')} ${item.summary?.total ?? 0}`,
              item.roles_count !== undefined ? ` · ${t('roles')} ${item.roles_count}` : ''))
        }

        async function openRoleChatFromHome(targetRoleId) {
          const workspaceId = selectedIdRef.current
          const employee = (team?.employees ?? []).find(item => item.uid === targetRoleId)
          if (!aliveRef.current || !workspaceId || roleChatBusy || !targetRoleId || !employee || employee.is_primary_pm || employee.enabled === false) return
          setRoleChatBusy(true)
          setRoleChatError('')
          try {
            const outcome = await openEmployeeChatSession({ workspaceId, employeeUid: targetRoleId, t })
            if (aliveRef.current && outcome.status === 'working') {
              setRoleChatGate({ key: `${targetRoleId}:${Date.now()}`, uid: targetRoleId, lookup: outcome.lookup })
            }
          } catch (err) {
            if (aliveRef.current) {
              setRoleChatError(`${t('roleChatOpenFailed')} ${err instanceof Error ? err.message : String(err)}`)
            }
          } finally {
            if (aliveRef.current) setRoleChatBusy(false)
          }
        }

        async function resetEmployeeChatFromHome(targetRoleId) {
          const workspaceId = selectedIdRef.current
          if (!aliveRef.current || !workspaceId || !targetRoleId || roleResetBusy) return
          const workspaceUi = ctx.get('uiWorkspace')
          if (!workspaceUi || typeof workspaceUi.openSession !== 'function') {
            setRoleResetError(`${t('roleResetFailed')} ${t('roleChatUiUnavailable')}`)
            return
          }
          setRoleResetBusy('roleReset')
          setRoleResetError('')
          try {
            const result = await call('resetEmployeeChat', {
              employee_uid: targetRoleId,
              workspace_id: workspaceId,
              confirm: true,
            })
            if (aliveRef.current) setRoleResetConfirm(null)
            const sessionsUi = ctx.get('sessions')
            if (sessionsUi && typeof sessionsUi.refresh === 'function') {
              try {
                await sessionsUi.refresh()
              } catch {
                // The session-added event also catalogues the new session; opening still follows.
              }
            }
            workspaceUi.openSession(result.chat.session_id)
          } catch (err) {
            if (aliveRef.current) {
              setRoleResetError(`${t('roleResetFailed')} ${err instanceof Error ? err.message : String(err)}`)
            }
          } finally {
            if (aliveRef.current) setRoleResetBusy('')
          }
        }

        async function leaveRoleChatMessageFromHome(content) {
          const gate = roleChatGate
          if (!gate) return
          await call('leaveEmployeeMessage', {
            workspace_id: gate.lookup?.workspace_id,
            employee_uid: gate.uid,
            content,
          })
        }

        async function forceRoleChatMeetingFromHome() {
          const gate = roleChatGate
          if (!gate) return
          await call('forceEmployeeMeeting', {
            workspace_id: gate.lookup?.workspace_id,
            employee_uid: gate.uid,
            confirm: true,
          })
          setRoleChatGate(null)
          setRoleChatError('')
          await openRoleChatFromHome(gate.uid)
        }

        function renderRoleRow(employee, groupRoleId = '') {
          const employeeActivity = employee.activity ?? {}
          const memoryStat = roleMemoryStat(employee.uid)
          const modelNode = employee.model
            ? h('span', { className: 'st-model-value' },
                h('span', { className: 'st-code' }, employee.model.provider),
                ' / ',
                h('span', { className: 'st-code' }, employee.model.model),
                employee.model.reasoning_effort ? h(Badge, { tone: 'neutral' }, employee.model.reasoning_effort) : null)
            : h('span', { className: 'st-model-value st-model-value--muted' }, t('modelInherited'))
          return h('div', { key: `${groupRoleId}:${employee.uid}`, className: 'st-role-row' },
            h('div', { className: `st-role-avatar${employee.is_primary_pm ? ' st-role-avatar--lead' : ''}`, 'aria-hidden': true }, initialFor(employee.name, employee.uid)),
            h('div', { className: 'st-role-main' },
              h('div', { className: 'st-role-name' },
                h('span', {}, employee.name),
                h('span', { className: 'st-id' }, employee.uid),
                employee.is_primary_pm ? h(Badge, { tone: 'accent' }, t('pmRole')) : null,
                employee.enabled === false ? h(Badge, { tone: 'neutral' }, t('employeeDisabled')) : null),
              h('div', { className: 'st-role-meta' },
                h(Badge, { tone: activityTone(employeeActivity), dot: true }, activityLabel(employeeActivity)),
                h('span', {}, `${employeeActivity.open_task_count ?? 0} ${t('openTaskCount')}`),
                h('span', { className: 'st-role-flag' }, (employee.role_names ?? []).join(' / ') || t('employeeNoRoles')),
                employee.wake?.enabled ? h(Badge, { tone: 'accent' }, t('autonomousBadge')) : null,
              employee.dispatch_via_chat ? h(Badge, { tone: 'accent' }, t('roleDispatchBadge')) : null,
                memoryStat?.needs_compaction ? h(Badge, { tone: 'warn' }, t('memoryNeedsCompaction')) : null),
              roleStatsLine(employee, t)),
            h('div', { className: 'st-role-model' },
              h('span', { className: 'st-mini-label' }, t('model')),
              modelNode),
            h('div', { className: 'st-role-actions' },
              h('button', {
                ref: (node) => { roleDetailButtonRefs.current[employee.uid] = node },
                type: 'button',
                className: 'st-btn st-btn--secondary st-btn--sm',
                'aria-label': `${t('viewDetails')}: ${employeeDisplayName(employee)}`,
                onClick: () => openRoleDetail(employee),
              }, t('viewDetails')),
              !employee.is_primary_pm && employee.enabled !== false
                ? h('button', {
                    type: 'button',
                    className: 'st-btn st-btn--secondary st-btn--sm',
                    'aria-label': `${t('roleChat')}: ${employeeDisplayName(employee)}`,
                    onClick: () => { void openRoleChatFromHome(employee.uid) },
                    disabled: roleChatBusy,
                  }, roleChatBusy ? t('roleChatOpening') : t('roleChat'))
                : null))
        }

        function renderIterationHomeCard() {
          const iteration = team.iteration ?? null
          const state = iteration?.state ?? 'off'
          const stateTone = state === 'active' ? 'accent' : state === 'paused' ? 'warn' : 'neutral'
          const active = iteration?.active ?? null
          const queue = iteration?.queue ?? []
          const rows = []
          if (active) {
            rows.push(h('div', { key: 'current', className: 'st-meta-item' },
              h('span', { className: 'st-meta-label' }, t('iterationCurrent')),
              h('span', { className: 'st-meta-value' }, `${active.label || active.id} · ${active.title} · ${iterationVersionStatusText(active.status, t)}`)))
            rows.push(h('div', { key: 'progress', className: 'st-meta-item' },
              h('span', { className: 'st-meta-label' }, t('iterationProgress')),
              h('span', { className: 'st-meta-value' }, `${active.tickets_delivered}/${active.tickets_total}`)))
          }
          rows.push(h('div', { key: 'queue', className: 'st-meta-item' },
            h('span', { className: 'st-meta-label' }, t('iterationQueue')),
            h('span', { className: 'st-meta-value' }, queue.length > 0
              ? queue.map(item => `${item.label || item.id} · ${item.title}`).join(' / ')
              : t('iterationNoNext'))))
          if (iteration?.grant) {
            rows.push(h('div', { key: 'budget', className: 'st-meta-item' },
              h('span', { className: 'st-meta-label' }, t('iterationBudget')),
              h('span', { className: 'st-meta-value' }, `${iteration.grant.versions_started}/${iteration.grant.max_versions}`)))
          }
          return h('section', { key: 'iteration', className: 'st-card' },
            h('div', { className: 'st-card-head' },
              h('h3', { className: 'st-card-title' }, h(Icon, { name: 'activity', size: 16 }), t('iteration')),
              h(Badge, { tone: stateTone, dot: state === 'active' }, iterationStateText(state, t))),
            h('div', { className: 'st-meta-grid' }, ...rows))
        }

        function renderOverviewTab() {
          const summary = team.summary ?? {}
          const tasks = team.tasks ?? []
          const overviewStats = [
            [t('pending'), summary.pending ?? 0, ''],
            [t('active'), (summary.active ?? 0) + (summary.delivering ?? 0), 'accent'],
            [t('readyDelivery'), summary.ready_delivery ?? 0, ''],
            [t('needsHuman'), summary.needs_human ?? 0, 'warn'],
            [t('delivered'), summary.delivered ?? 0, 'success'],
          ]
          const focusPool = tasks.filter((task) => !['delivered', 'cancelled'].includes(task.status) && task.status !== 'pending')
          const focusSource = focusPool.length > 0 ? focusPool : tasks.filter((task) => task.status === 'pending')
          const focusTasks = focusSource.slice()
            .sort((a, b) => focusRank(a) - focusRank(b) || String(b.updated_at ?? '').localeCompare(String(a.updated_at ?? '')))
            .slice(0, 3)
          return [
            h('div', { key: 'stats', className: 'st-stat-grid' },
              ...overviewStats.map(([label, value, tone]) => statTile(label, value, Number(value) > 0 ? tone : '', label))),
            renderIterationHomeCard(),
            h('section', { key: 'focus', className: 'st-card' },
              h('div', { className: 'st-card-head' },
                h('h3', { className: 'st-card-title' }, h(Icon, { name: 'activity', size: 16 }), t('focus'))),
              focusTasks.length === 0
                ? h('p', { className: 'st-muted' }, t('noFocus'))
                : h('div', { className: 'st-focus-list' }, ...focusTasks.map(renderTaskFocusItem))),
          ]
        }

        function renderTeamTab() {
          const roles = team.roles ?? []
          const employees = team.employees ?? []
          const defaultSteps = team.default_steps ?? []
          const children = [
            h('div', { key: 'head', className: 'st-section-head' },
              h('div', {},
                h('h3', { className: 'st-section-title' }, h(Icon, { name: 'team', size: 16 }), t('employees')),
                h('p', { className: 'st-section-desc' }, t('homeRolesIntro')))),
          ]
          if (defaultSteps.length > 0) {
            children.push(h('div', { key: 'flow', className: 'st-flow' },
              h('span', { className: 'st-flow-label' }, t('defaultFlow')),
              ...defaultSteps.flatMap((step, index) => [
                index > 0 ? h('span', { key: `arrow-${index}`, className: 'st-flow-arrow', 'aria-hidden': true }, '→') : null,
                h('span', { key: `step-${index}-${step}`, className: 'st-flow-chip' }, displayName(step)),
              ]).filter(Boolean)))
          }
          if (roles.length === 0 && employees.length === 0) {
            children.push(h('div', { key: 'empty-roles' }, emptyState({ icon: 'team', title: t('noRoles') })))
            return children
          }
          for (const role of roles) {
            const holders = employees.filter(employee => (employee.roles ?? []).includes(role.role))
            children.push(h('section', { key: `employee-group-${role.role}`, className: 'st-card' },
              h('div', { className: 'st-card-head' },
                h('h3', { className: 'st-card-title' }, role.name, ' ', h('span', { className: 'st-id' }, role.role)),
                h('div', { className: 'st-role-actions' },
                  h(Badge, { tone: role.assignable ? 'success' : 'neutral' }, role.assignable ? t('assignableShort') : t('nonAssignableShort')),
                  h('span', { className: 'st-muted' }, `${holders.length} ${t('employeeCount')}`))),
              holders.length === 0
                ? h('p', { className: 'st-muted' }, t('noEmployees'))
                : h('div', { className: 'st-role-list' }, ...holders.map(employee => renderRoleRow(employee, role.role)))))
          }
          const unassigned = employees.filter(employee => !(employee.roles ?? []).length)
          if (unassigned.length > 0) {
            children.push(h('section', { key: 'employee-group-none', className: 'st-card' },
              h('div', { className: 'st-card-head' }, h('h3', { className: 'st-card-title' }, t('employeeNoRoles'))),
              h('div', { className: 'st-role-list' }, ...unassigned.map(employee => renderRoleRow(employee, 'none')))))
          }
          return children
        }

        function renderWatchTab() {
          const tick = team.office?.tick ?? null
          const live = team.tick_live ?? null
          const hasTick = Boolean(tick || live)
          const tickSeconds = live?.every_seconds ?? tick?.everySeconds ?? null
          const tickLabel = live
            ? (live.status === 'paused' ? t('tickPaused') : t('tickActive'))
            : (tick ? t('tickUnknown') : t('tickNone'))
          const tickTone = live ? (live.status === 'paused' ? 'warn' : 'success') : 'neutral'
          return [
            h('section', { key: 'watch', className: 'st-card st-tick-card' },
              h('div', { className: 'st-card-head' },
                h('h3', { className: 'st-card-title' }, h(Icon, { name: 'clock', size: 16 }), t('tick')),
                h(Badge, { tone: tickTone, dot: true }, tickLabel)),
              hasTick
                ? (tickSeconds || live?.next_occurrence || live?.title
                    ? h('div', { className: 'st-meta-grid' },
                        tickSeconds ? metaItem(t('tickInterval'), `${Math.round(tickSeconds / 60)} ${t('tickUnit')}`) : null,
                        live?.next_occurrence ? metaItem(t('tickNext'), dateLabel(live.next_occurrence)) : null,
                        live?.title ? metaItem(t('tickSchedule'), live.title) : null)
                    : h('p', { className: 'st-muted' }, t('tickUnknown')))
                : h('p', { className: 'st-muted' }, t('tickNone')),
              h('p', { className: 'st-help st-tick-hint' }, t('tickHint')),
              team.schedule_available === false
                ? h('div', { className: 'st-banner st-banner--warn', role: 'status' },
                    h(Icon, { name: 'alert', size: 15 }),
                    h('span', {}, t('tickUnavailable')))
                : team.tick_error
                  ? h('div', { className: 'st-banner st-banner--warn', role: 'status' },
                      h(Icon, { name: 'alert', size: 15 }),
                      h('span', {}, team.tick_error))
                  : null),
          ]
        }

        function renderTasksTab() {
          const tasks = team.tasks ?? []
          if (tasks.length === 0) {
            return [h('div', { key: 'empty-tasks' }, emptyState({ icon: 'list', title: t('noTasks'), text: t('noTasksHint') }))]
          }
          const summary = team.summary ?? {}
          const statusDefs = [
            ['pending', t('pending'), ''],
            ['active', t('active'), 'accent'],
            ['delivering', t('delivering'), 'accent'],
            ['ready_delivery', t('readyDelivery'), 'accent'],
            ['needs_human', t('needsHuman'), 'warn'],
            ['delivered', t('delivered'), 'success'],
            ['cancelled', t('taskCancelled'), ''],
          ]
          const query = taskQuery.trim().toLowerCase()
          const typeDefs = (team?.ticket_types ?? []).map(type => type.key)
          const labelOptions = [...new Set(tasks.flatMap(task => Array.isArray(task.labels) ? task.labels : []))].sort((a, b) => a.localeCompare(b))
          if (taskLabelFilter !== 'all' && !labelOptions.includes(taskLabelFilter)) labelOptions.push(taskLabelFilter)
          const fieldFilterCount = ticketFieldFilterCount(taskFieldFilters, ticketFieldDefinitions)
          const filterActive = Boolean(query) || taskStatusFilter !== 'all' || taskTypeFilter !== 'all' || taskLabelFilter !== 'all' || fieldFilterCount > 0
          const visibleTasks = tasks.slice()
            .sort((a, b) => String(b.updated_at ?? '').localeCompare(String(a.updated_at ?? '')) || String(b.id ?? '').localeCompare(String(a.id ?? '')))
            .filter((task) => (taskStatusFilter === 'all' || task.status === taskStatusFilter)
              && (taskTypeFilter === 'all' || (task.type ?? 'task') === taskTypeFilter)
              && (taskLabelFilter === 'all' || (Array.isArray(task.labels) && task.labels.includes(taskLabelFilter)))
              && taskMatchesCustomFieldFilters(task, taskFieldFilters, ticketFieldDefinitions)
              && taskMatchesQuery(task, query))
          const countLabel = filterActive
            ? `${t('visibleTasks')} ${visibleTasks.length} / ${tasks.length}`
            : `${t('taskCount')}: ${tasks.length}`
          const toolbar = h('div', { key: 'toolbar', className: 'st-task-toolbar' },
            h('label', { className: 'st-task-search' },
              h('span', { className: 'st-sr-only' }, t('taskSearchLabel')),
              h('input', {
                ref: taskSearchRef,
                type: 'search',
                className: 'st-input',
                value: taskQuery,
                onChange: (event) => setTaskQuery(event.target.value),
                placeholder: t('taskSearchPlaceholder'),
              })),
            h('label', { className: 'st-task-filter' },
              h('span', { className: 'st-sr-only' }, t('taskStatusFilterLabel')),
              h('select', { className: 'st-input st-select', value: taskStatusFilter, onChange: (event) => setTaskStatusFilter(event.target.value) },
                h('option', { value: 'all' }, t('allStatuses')),
                ...statusDefs.map(([key, label]) => h('option', { key, value: key }, label)))),
            h('label', { className: 'st-task-filter' },
              h('span', { className: 'st-sr-only' }, t('ticketTypeFilterLabel')),
              h('select', { className: 'st-input st-select', value: taskTypeFilter, onChange: (event) => setTaskTypeFilter(event.target.value) },
                h('option', { value: 'all' }, t('ticketAllTypes')),
                ...(team?.ticket_types ?? []).map(type => h('option', { key: type.key, value: type.key }, type.label)))),
            h('label', { className: 'st-task-filter' },
              h('span', { className: 'st-sr-only' }, t('ticketLabelFilterLabel')),
              h('select', { className: 'st-input st-select', value: taskLabelFilter, onChange: (event) => setTaskLabelFilter(event.target.value) },
                h('option', { value: 'all' }, t('ticketAllLabels')),
                ...labelOptions.map(label => h('option', { key: label, value: label }, label)))),
            filterActive
              ? h('button', { type: 'button', className: 'st-btn st-btn--ghost st-btn--sm', onClick: clearTaskFilters }, t('clearFilters'))
              : null)
          const fieldFilterPanel = ticketFieldFilterPanel({
            t,
            fields: ticketFieldDefinitions,
            state: taskFieldFilters,
            setState: setTaskFieldFilters,
            open: fieldFiltersOpen,
            setOpen: setFieldFiltersOpen,
            activeCount: fieldFilterCount,
          })
          const taskViews = Array.isArray(team?.task_views) ? team.task_views : []
          const hostStale = !Array.isArray(team?.task_views)
          const selectedView = selectedViewId ? taskViews.find(view => view.id === selectedViewId) ?? null : null
          const viewBar = h('div', { key: 'view-bar', className: 'st-task-views' },
            h('div', { className: 'st-view-switch', role: 'group', 'aria-label': t('taskLayoutLabel') },
              h('button', {
                type: 'button',
                className: `st-view-switch-btn${taskLayout === 'list' ? ' is-active' : ''}`,
                'aria-pressed': taskLayout === 'list',
                onClick: () => setTaskLayout('list'),
              }, t('taskLayoutList')),
              h('button', {
                type: 'button',
                className: `st-view-switch-btn${taskLayout === 'board' ? ' is-active' : ''}`,
                'aria-pressed': taskLayout === 'board',
                onClick: () => setTaskLayout('board'),
              }, t('taskLayoutBoard'))),
            h('label', { className: 'st-task-filter st-view-select' },
              h('span', { className: 'st-sr-only' }, t('savedViews')),
              h('select', {
                className: 'st-input st-select',
                value: selectedView?.id ?? '',
                onChange: (event) => applyTaskView(event.target.value),
              },
                h('option', { value: '' }, taskViews.length > 0 ? t('savedViewsPlaceholder') : t('savedViewsEmpty')),
                ...taskViews.map(view => h('option', { key: view.id, value: view.id }, view.name)))))
          const sharedTaskViews = Array.isArray(team?.shared_task_views) ? team.shared_task_views : null
          const selectedSharedView = selectedSharedViewId && sharedTaskViews
            ? sharedTaskViews.find(view => view.id === selectedSharedViewId) ?? null
            : null
          const sharedBar = sharedViewsBar({
            t,
            views: sharedTaskViews,
            onSelect: applySharedTaskView,
            writable: false,
            selectedShared: selectedSharedView,
            busyAction: '',
            onRemove: () => {},
          })
          const viewStatus = null
          const boardColumns = taskLayout === 'board'
            ? statusDefs.filter(([key]) => taskStatusFilter === 'all' || key === taskStatusFilter)
            : []
          const board = taskLayout === 'board'
            ? h('div', { key: 'task-board', className: 'st-task-board' },
                ...boardColumns.map(([key, label]) => {
                  const columnTasks = visibleTasks.filter(task => task.status === key)
                  return h('section', { key, className: 'st-board-col', 'aria-label': `${label} · ${columnTasks.length}` },
                    h('div', { className: 'st-board-col-head' },
                      h('h4', { className: 'st-board-col-title' }, label),
                      h('span', { className: 'st-board-count' }, String(columnTasks.length))),
                    columnTasks.length === 0
                      ? h('p', { className: 'st-board-empty' }, t('boardColumnEmpty'))
                      : h('div', { className: 'st-board-cards' }, ...columnTasks.map(renderTaskRow)))
                }))
            : null
          const list = visibleTasks.length === 0
            ? h('div', { key: 'empty-filtered' }, emptyState({
                icon: 'list',
                title: t('noMatchingTasks'),
                text: t('noMatchingTasksHint'),
                action: h('button', { type: 'button', className: 'st-btn st-btn--secondary st-btn--sm', onClick: clearTaskFilters }, t('clearFilters')),
              }))
            : taskLayout === 'board'
              ? board
              : h('div', { key: 'task-list', className: 'st-task-list' }, ...visibleTasks.map(renderTaskRow))
          return [
            h('div', { key: 'stats', className: 'st-stat-grid' },
              ...statusDefs.map(([key, label, tone]) => {
                const value = summary[key] ?? 0
                return statTile(label, value, Number(value) > 0 ? tone : '', key)
              })),
            h('div', { key: 'list-head', className: 'st-section-head' },
              h('h3', { className: 'st-section-title' }, h(Icon, { name: 'list', size: 16 }), t('taskQueue')),
              h('span', { className: 'st-muted' }, countLabel)),
            hostStale
              ? h('div', { key: 'host-stale', className: 'st-banner st-banner--warn', role: 'status' },
                  h(Icon, { name: 'alert', size: 15 }),
                  h('span', {}, t('hostRestartRequired')))
              : null,
            toolbar,
            fieldFilterPanel,
            viewBar,
            sharedBar,
            viewStatus,
            list,
          ]
        }

        function renderTeamTabContent() {
          if (activeTab === 'overview') return renderOverviewTab()
          if (activeTab === 'team') return renderTeamTab()
          if (activeTab === 'watch') return renderWatchTab()
          return renderTasksTab()
        }

        function renderMainTabs() {
          const summary = team.summary ?? {}
          const topTabs = [
            ['overview', t('tabOverview'), null, null],
            ['team', t('tabTeam'), (team.employees ?? []).length, null],
            ['watch', t('tabWatch'), null,
              team.tick_live ? (team.tick_live.status === 'paused' ? 'warn' : 'success') : (team.office?.tick ? 'idle' : null)],
            ['tasks', t('tabTasks'), (team.tasks ?? []).length, (summary.needs_human ?? 0) > 0 ? 'warn' : null],
          ]
          return h('div', { className: 'st-tabs', role: 'tablist', 'aria-label': t('homeTitle') },
            ...topTabs.map(([tabId, label, count, dotTone]) => h('button', {
              key: tabId,
              type: 'button',
              role: 'tab',
              id: `${uid}-home-tab-${tabId}`,
              ref: (node) => { topTabRefs.current[tabId] = node },
              tabIndex: activeTab === tabId ? 0 : -1,
              'aria-selected': activeTab === tabId,
              'aria-controls': `${uid}-home-panel`,
              className: 'st-tab',
              onClick: () => switchTab(tabId),
              onKeyDown: (event) => moveTopTab(event, tabId),
            },
              dotTone ? h('span', { className: `st-tab-dot st-tab-dot--${dotTone}`, 'aria-hidden': true }) : null,
              h('span', {}, label),
              count !== null && count !== undefined ? h('span', { className: 'st-tab-count' }, String(count)) : null)))
        }

        function renderBasicTeamView() {
          const summary = team.summary ?? {}
          const iteration = team.iteration ?? {}
          const state = iteration.state ?? 'off'
          const active = iteration.active ?? null
          const pmId = team.office?.pm_session_id ?? null
          const pmTitle = team.office?.title ?? `PM · ${team.project?.name ?? team.workspace_title ?? ''}`
          const pmLabel = pmId ? (team.pm_live ? t('homePmLive') : t('homePmNotLive')) : t('homePmMissing')
          const pmTone = pmId ? (team.pm_live ? 'success' : 'neutral') : 'neutral'
          const latestTaskAt = (team.tasks ?? []).reduce((latest, task) => {
            const value = String(task.updated_at ?? '')
            return value > latest ? value : latest
          }, '')
          return [
            h('div', { key: 'basic-head', className: 'st-home-team-head' },
              h('div', { className: 'st-home-team-top' },
                h('div', { className: 'st-home-team-copy' },
                  h('h3', { className: 'st-home-team-title' }, team.project?.name || team.workspace_title || '-'),
                  h('p', { className: `st-home-team-goal${team.project?.goal ? '' : ' st-home-team-goal--empty'}` }, team.project?.goal || t('noGoal'))),
                h(Badge, { tone: 'neutral' }, t('readOnly'))),
              h('div', { className: 'st-home-team-workspace' },
                h(Icon, { name: 'folder', size: 14 }),
                h('span', { className: 'st-mono' }, team.workspace ?? '-'))),
            h('section', { key: 'basic-info', className: 'st-card' },
              h('div', { className: 'st-card-head' },
                h('h3', { className: 'st-card-title' }, h(Icon, { name: 'list', size: 16 }), t('homeBasicInfo'))),
              h('div', { className: 'st-meta-grid' },
                metaItem(t('primaryPm'), h(React.Fragment, null, pmTitle, ' ', h(Badge, { tone: pmTone, dot: Boolean(pmId) }, pmLabel))),
                metaItem(t('employees'), String((team.employees ?? []).length)),
                metaItem(t('taskCount'), String(summary.total ?? (team.tasks ?? []).length)),
                metaItem(t('needsHuman'), String(summary.needs_human ?? 0)),
                metaItem(t('iteration'), `${iterationStateText(state, t)}${active ? ` · ${active.label || active.id} · ${active.title}` : ''}`),
                metaItem(t('homeUpdatedAt'), latestTaskAt ? dateLabel(latestTaskAt) : '-')),
              h('p', { className: 'st-muted' }, t('homeOpenPmHint')),
              h('div', { className: 'st-card-actions' },
                h('button', {
                  type: 'button',
                  className: 'st-btn st-btn--primary st-btn--sm',
                  disabled: !pmId,
                  onClick: openPrimaryPm,
                }, h(Icon, { name: 'team', size: 14 }), t('homeOpenPm'))),
              !pmId ? h('p', { className: 'st-muted' }, t('homeOpenPmDisabledHint')) : null,
              actionError ? h('div', { key: 'basic-action-error', className: 'st-alert', role: 'alert' }, alertNode(actionError, 'basic-action-alert')) : null,
              teamError ? h('div', { key: 'basic-team-error', className: 'st-home-inline-alert' }, alertNode(teamError, 'basic-team-alert')) : null),
          ]
        }

        function renderTeamView() {
          const roles = team.roles ?? []
          const tasks = team.tasks ?? []
          const summary = team.summary ?? {}
          const pmId = team.office?.pm_session_id ?? null
          const pmTitle = team.office?.title ?? `PM · ${team.project?.name ?? team.workspace_title ?? ''}`
          const pmLabel = pmId ? (team.pm_live ? t('homePmLive') : t('homePmNotLive')) : t('homePmMissing')
          const pmTone = pmId ? (team.pm_live ? 'success' : 'neutral') : 'neutral'
          const header = h('div', { key: 'team-head', className: 'st-home-team-head' },
            h('div', { className: 'st-home-team-top' },
              h('div', { className: 'st-home-team-copy' },
                h('h3', { className: 'st-home-team-title' }, team.project?.name || team.workspace_title || '-'),
                h('p', { className: `st-home-team-goal${team.project?.goal ? '' : ' st-home-team-goal--empty'}` }, team.project?.goal || t('noGoal'))),
              h(Badge, { tone: 'neutral' }, t('readOnly'))),
            h('div', { className: 'st-home-team-workspace' },
              h(Icon, { name: 'folder', size: 14 }),
              h('span', { className: 'st-mono' }, team.workspace ?? '-')),
            h('div', { className: 'st-home-pm' },
              h('div', { className: 'st-home-pm-info' },
                h(Icon, { name: 'shield', size: 14 }),
                h('span', {}, t('primaryPm')),
                h('span', { className: 'st-code' }, pmTitle),
                pmId ? h('span', { className: 'st-code' }, pmId) : null,
                h(Badge, { tone: pmTone, dot: Boolean(pmId) }, pmLabel)),
              h('button', {
                type: 'button',
                className: 'st-btn st-btn--secondary st-btn--sm',
                onClick: openPrimaryPm,
                disabled: !pmId,
              }, h(Icon, { name: 'team', size: 14 }), t('homeOpenPm'))))
          const children = [header]
          if (actionError) children.push(h('div', { key: 'action-error', className: 'st-home-inline-alert' }, alertNode(actionError, 'action-alert')))
          if (teamError) children.push(h('div', { key: 'team-error', className: 'st-home-inline-alert' }, alertNode(teamError, 'team-alert')))
          children.push(renderMainTabs())
          children.push(h('div', {
            key: 'home-panel',
            role: 'tabpanel',
            id: `${uid}-home-panel`,
            'aria-labelledby': `${uid}-home-tab-${activeTab}`,
            tabIndex: 0,
            className: 'st-home-detail-body',
          }, ...renderTeamTabContent()))
          return h(React.Fragment, null, ...children)
        }

        function renderRoleOverviewTab() {
          const role = roleDetail?.employee ?? (team.employees ?? []).find((candidate) => candidate.uid === roleId)
          const roleActivity = roleDetail?.activity ?? role?.activity ?? {}
          const currentTasks = roleActivity.current_tasks ?? []
          const activeTaskItems = [...(roleActivity.current_tasks ?? []), ...(roleActivity.recent_tasks ?? [])]
          const uniqueTasks = activeTaskItems.filter((task, index, all) => task?.id && all.findIndex((candidate) => candidate?.id === task.id) === index)
          const currentIds = new Set(currentTasks.map((task) => task.id))
          const recentTasks = uniqueTasks.filter((task) => !currentIds.has(task.id))
          const memoryChars = roleDetail?.memory?.chars ?? 0
          const mail = roleDetail?.mail ?? { pending: 0, recent: [] }
          const resetConfirm = roleResetConfirm === roleId && roleId && roleDetail?.employee_chat
            ? h('div', {
                key: 'role-reset-confirm',
                className: 'st-reset-confirm',
                role: 'region',
                'aria-label': t('roleResetConfirmTitle'),
              },
                h('div', { className: 'st-reset-confirm-title' }, `${t('roleResetConfirmTitle')} ${role ? employeeDisplayName(role) : roleId}`),
                h('div', {}, t('roleResetConfirmText')),
                h('div', { className: 'st-reset-confirm-actions' },
                  h('button', { type: 'button', className: 'st-btn st-btn--primary st-btn--sm', onClick: () => { void resetEmployeeChatFromHome(roleId) }, disabled: roleResetBusy === 'roleReset' }, roleResetBusy === 'roleReset' ? t('roleResetPending') : t('roleResetConfirm')),
                  h('button', { type: 'button', className: 'st-btn st-btn--secondary st-btn--sm', onClick: () => { setRoleResetConfirm(null); setRoleResetError('') }, disabled: roleResetBusy === 'roleReset' }, t('cancel'))))
            : null
          return [
            resetConfirm,
            roleResetError
              ? h('div', { key: 'role-reset-error', className: 'st-alert', role: 'alert' },
                  h(Icon, { name: 'alert', size: 16 }),
                  h('span', {}, roleResetError))
              : null,
            h('section', { key: 'employee-profile', className: 'st-card' },
              h('div', { className: 'st-card-head' },
                h('h3', { className: 'st-card-title' }, h(Icon, { name: 'team', size: 16 }), t('employeeProfile')),
                role?.is_primary_pm ? h(Badge, { tone: 'accent' }, t('pmRole')) : null),
              h('div', { className: 'st-meta-grid' },
                metaItem(t('employeeRoles'), (role?.role_names ?? []).join(' / ') || '-'),
                metaItem(t('employeeEnabled'), role?.enabled === false ? t('employeeDisabled') : t('employeeEnabled')),
                metaItem(t('model'), role?.model
                  ? `${role.model.provider} / ${role.model.model}${role.model.reasoning_effort ? ` · ${role.model.reasoning_effort}` : ''}`
                  : t('modelInherited')),
                metaItem(t('roleWakeEnabled'), role?.wake?.enabled
                  ? `${role.wake.every_minutes ?? 30} ${t('tickUnit')}`
                  : '-'))),
            h('section', { key: 'activity', className: 'st-card' },
              h('div', { className: 'st-card-head' },
                h('h3', { className: 'st-card-title' }, h(Icon, { name: 'activity', size: 16 }), t('activity')),
                h(Badge, { tone: activityTone(roleActivity), dot: true }, activityLabel(roleActivity))),
              h('div', { className: 'st-meta-grid' },
                metaItem(t('taskCount'), String(roleActivity.task_count ?? 0)),
                metaItem(t('openTaskCount'), String(roleActivity.open_task_count ?? 0)),
                metaItem(t('lastActivity'), dateLabel(roleActivity.last_activity_at)),
                metaItem(t('memoryChars'), h(React.Fragment, null, String(memoryChars),
                  memoryNeedsCompaction(memoryChars) ? h(Badge, { tone: 'warn' }, t('memoryNeedsCompaction')) : null)))),
            roleStatsCard(roleDetail?.stats ?? role?.stats, t),
            h('section', { key: 'charter', className: 'st-card' },
              h('h3', { className: 'st-card-title' }, t('charter')),
              h('p', { className: 'st-record-summary st-charter-text' }, role?.charter ?? '-')),
            h('section', { key: 'employee-mail', className: 'st-card' },
              h('div', { className: 'st-card-head' },
                h('h3', { className: 'st-card-title' }, h(Icon, { name: 'list', size: 16 }), t('employeeMailbox')),
                h('span', { className: 'st-muted' }, `${mail.pending ?? 0} ${t('employeeUnreadMail')}`)),
              (mail.recent ?? []).length === 0
                ? h('p', { className: 'st-muted' }, t('employeeMailboxEmpty'))
                : h('div', { className: 'st-focus-list' },
                    ...(mail.recent ?? []).slice().reverse().map(message => h('div', { key: message.id, className: 'st-focus-item' },
                      h('div', { className: 'st-item-head' },
                        h('span', { className: 'st-item-title' }, message.title || message.type),
                        h(Badge, { tone: message.acked_at ? 'success' : (message.requires_ack ? 'warn' : (message.read_at ? 'neutral' : 'warn')) }, message.acked_at ? t('employeeMailAcked') : (message.requires_ack ? t('employeeMailNeedsAck') : (message.read_at ? t('read') : t('unread'))))),
                      h('div', { className: 'st-item-meta' }, message.summary),
                      h('div', { className: 'st-item-meta' }, `${message.type}${message.resource_id ? ` · ${message.resource_id}` : ''} · ${dateLabel(message.created_at)}`))))),
            h('section', { key: 'current', className: 'st-card' },
              h('div', { className: 'st-card-head' }, h('h3', { className: 'st-card-title' }, t('currentWork'))),
              currentTasks.length === 0
                ? h('p', { className: 'st-muted' }, t('noActivity'))
                : h('div', { className: 'st-focus-list' }, ...currentTasks.map(renderTaskFocusItem))),
            h('section', { key: 'recent', className: 'st-card' },
              h('div', { className: 'st-card-head' }, h('h3', { className: 'st-card-title' }, t('recentWork'))),
              recentTasks.length === 0
                ? h('p', { className: 'st-muted' }, t('noActivity'))
                : h('div', { className: 'st-focus-list' }, ...recentTasks.slice(0, 10).map(renderTaskFocusItem))),
          ]
        }

        function renderRoleRecordsTab() {
          const records = roleDetail?.records ?? { items: [], total: 0, has_more: false }
          const items = records.items ?? []
          const total = records.total ?? items.length
          const range = items.length ? `0–${Math.min(items.length, total)} / ${total}` : `0 / ${total}`
          const loadingRecords = roleLoadingMore === 'records'
          const moreBusy = roleLoading || Boolean(roleLoadingMore)
          const children = [
            h('div', { key: 'head', className: 'st-section-head' },
              h('h3', { className: 'st-section-title' }, h(Icon, { name: 'book', size: 16 }), t('records')),
              h('span', { className: 'st-muted' }, range)),
          ]
          if (items.length === 0) {
            children.push(h('div', { key: 'empty' }, emptyState({ icon: 'book', title: t('noRecords') })))
            return children
          }
          children.push(h('div', { key: 'list', className: 'st-record-list' }, ...items.map(renderRecord)))
          children.push(h('div', { key: 'more', className: 'st-load-more' },
            records.has_more
              ? h('button', {
                  type: 'button',
                  className: 'st-btn st-btn--secondary st-btn--sm',
                  'aria-disabled': moreBusy,
                  'aria-busy': loadingRecords,
                  onClick: () => loadMoreRole('records'),
                }, loadingRecords ? t('loadingMore') : t('loadMore'))
              : h('span', { className: 'st-muted' }, t('noMore'))))
          return children
        }

        function renderRoleMemoryTab() {
          const memory = roleDetail?.memory ?? { content: '', chars: 0, has_more: false }
          const loadingMemory = roleLoadingMore === 'memory'
          const moreBusy = roleLoading || Boolean(roleLoadingMore)
          const memoryOver = memoryNeedsCompaction(memory.chars ?? 0)
          const children = [
            h('div', { key: 'head', className: 'st-section-head' },
              h('h3', { className: 'st-section-title' }, h(Icon, { name: 'memory', size: 16 }), t('memory')),
              h('div', { className: 'st-memory-meta' },
                h('span', { className: 'st-muted' }, `${t('memoryChars')}: ${memory.chars ?? 0}`),
                memoryOver ? h(Badge, { tone: 'warn' }, t('memoryNeedsCompaction')) : null)),
          ]
          if (!memory.content) {
            children.push(h('div', { key: 'empty' }, emptyState({ icon: 'memory', title: t('noMemory') })))
            return children
          }
          children.push(h('div', { key: 'content', className: 'st-memory' }, memory.content))
          children.push(h('div', { key: 'more', className: 'st-load-more' },
            memory.has_more
              ? h('button', {
                  type: 'button',
                  className: 'st-btn st-btn--secondary st-btn--sm',
                  'aria-disabled': moreBusy,
                  'aria-busy': loadingMemory,
                  onClick: () => loadMoreRole('memory'),
                }, loadingMemory ? t('loadingMore') : t('loadMore'))
              : h('span', { className: 'st-muted' }, t('noMore'))))
          return children
        }

        function renderRoleTabContent() {
          if (roleTab === 'records') return renderRoleRecordsTab()
          if (roleTab === 'memory') return renderRoleMemoryTab()
          return renderRoleOverviewTab()
        }

        function renderRoleTabs() {
          const defs = [
            ['overview', t('tabOverview')],
            ['records', t('records')],
            ['memory', t('memory')],
          ]
          return h('div', { className: 'st-tabs', role: 'tablist', 'aria-label': roleDetail?.employee?.name ?? roleId ?? t('employee') },
            ...defs.map(([tabId, label]) => h('button', {
              key: tabId,
              type: 'button',
              role: 'tab',
              id: `${uid}-role-tab-${tabId}`,
              ref: (node) => { roleTabRefs.current[tabId] = node },
              tabIndex: roleTab === tabId ? 0 : -1,
              'aria-selected': roleTab === tabId,
              'aria-controls': `${uid}-role-panel`,
              className: 'st-tab',
              onClick: () => { setRoleTab(tabId); setRoleError('') },
              onKeyDown: (event) => moveRoleTab(event, tabId),
            }, label)))
        }

        function renderRoleView() {
          const role = roleDetail?.employee ?? (team.employees ?? []).find((candidate) => candidate.uid === roleId)
          const roleActivity = roleDetail?.activity ?? role?.activity ?? {}
          const header = h('div', { key: 'role-head', className: 'st-home-role-head' },
            h('button', {
              ref: roleBackRef,
              type: 'button',
              className: 'st-btn st-btn--secondary st-btn--sm st-back',
              onClick: closeRoleDetail,
            }, h(Icon, { name: 'arrowLeft', size: 14 }), t('back')),
            h('div', { className: 'st-home-role-copy' },
            h('h3', { className: 'st-home-role-title' }, role ? employeeDisplayName(role) : (roleId ?? '-')),
              h('div', { className: 'st-home-role-meta' },
              h('span', { className: 'st-id' }, roleId ?? '-'),
              h(Badge, { tone: activityTone(roleActivity), dot: true }, activityLabel(roleActivity)),
              role
                ? h('span', {}, [...(role.role_names ?? [])].join(' / ') || '—')
                : null)),
            roleId && role && !role.is_primary_pm && role.enabled !== false
              ? h('button', {
                  type: 'button',
                  className: 'st-btn st-btn--secondary st-btn--sm',
                  onClick: () => { void openRoleChatFromHome(roleId) },
                  disabled: roleChatBusy,
                }, roleChatBusy ? t('roleChatOpening') : t('roleChat'))
              : null,
            roleId && roleDetail?.employee_chat
              ? h('button', {
                  type: 'button',
                  className: 'st-btn st-btn--reset st-btn--sm',
                  onClick: () => {
                    setRoleResetConfirm(roleId)
                    setRoleResetError('')
                    setRoleTab('overview')
                  },
                  disabled: roleResetBusy === 'roleReset',
                  title: t('roleResetHint'),
                  'aria-label': `${t('roleReset')}: ${roleId}`,
                }, h(Icon, { name: 'memory', size: 14 }), roleResetBusy === 'roleReset' ? t('roleResetPending') : t('roleReset'))
              : null)
          let bodyChildren
          if (roleLoading && !roleDetail) {
            bodyChildren = [h('div', { key: 'loading', className: 'st-loader' },
              h('span', { className: 'st-spinner', 'aria-hidden': true }),
              h('span', {}, t('detailLoading')))]
          } else if (roleError && !roleDetail) {
            bodyChildren = [
              alertNode(roleError, 'role-error'),
              retryButton(() => {
                void loadRoleDetail(roleIdRef.current, { requestId: roleRequestRef.current })
              }, 'role-retry'),
            ]
          } else {
            bodyChildren = []
            if (roleError) bodyChildren.push(alertNode(roleError, 'role-error'))
            bodyChildren.push(renderRoleTabs())
            bodyChildren.push(h('div', {
              key: 'role-panel',
              role: 'tabpanel',
              id: `${uid}-role-panel`,
              'aria-labelledby': `${uid}-role-tab-${roleTab}`,
              tabIndex: 0,
              className: 'st-home-detail-body',
            }, ...renderRoleTabContent()))
          }
          const roleChildren = []
          if (roleChatError) {
            roleChildren.push(h('div', { key: 'role-chat-error', className: 'st-home-inline-alert' },
              alertNode(roleChatError, 'role-chat-alert')))
          }
          if (teamError) {
            roleChildren.push(h('div', { key: 'role-team-error', className: 'st-home-inline-alert' },
              alertNode(teamError, 'role-team-alert')))
          }
          roleChildren.push(header, ...bodyChildren)
          return h(React.Fragment, null, ...roleChildren)
        }

        const statusText = loading && !teams
          ? t('homeLoading')
          : refreshing
            ? t('refreshing')
            : teamLoading
              ? t('homeTeamLoading')
              : roleLoading
                ? t('detailLoading')
                : roleLoadingMore
                  ? t('loadingMore')
                  : ''
        const header = h('header', { key: 'home-header', className: 'st-home-head' },
          h('div', { className: 'st-home-brand' },
            h('div', { className: 'st-brand-icon', 'aria-hidden': true }, h(Icon, { name: 'team', size: 18 })),
            h('div', { className: 'st-home-heading' },
              h('h2', { className: 'st-home-title' }, t('homeTitle')),
              h('p', { className: 'st-home-sub' }, t('homeSubtitle')))),
          h('div', { className: 'st-home-actions' },
            h('button', {
              type: 'button',
              className: 'st-btn st-btn--secondary st-refresh-label-button',
              onClick: refreshPage,
              disabled: loading || refreshing || teamLoading,
              'aria-label': t('refresh'),
            },
              h(Icon, { name: 'refresh', size: 15 }),
              h('span', { className: 'st-refresh-label' }, refreshing ? t('refreshing') : t('refresh')))))
        const shellChildren = [header]
        shellChildren.push(h('span', { key: 'status', className: 'st-sr-only', role: 'status', 'aria-live': 'polite' }, statusText))

        if (loading && !teams) {
          shellChildren.push(h('div', { key: 'loading', className: 'st-loader' },
            h('span', { className: 'st-spinner', 'aria-hidden': true }),
            h('span', {}, t('homeLoading'))))
          return h('div', { className: 'st-home' }, h('style', { key: 'superteam-home-style' }, CSS), h('div', { className: 'st-home-inner' }, ...shellChildren))
        }

        if (pageError) {
          shellChildren.push(h('div', { key: 'page-error', className: 'st-home-notice' },
            alertNode(pageError, 'page-alert'),
            retryButton(() => { void loadTeams({ refresh: Boolean(teamsRef.current?.length) }) }, 'page-retry')))
        }
        if (refreshFailed) {
          shellChildren.push(h('div', { key: 'refresh-failed', className: 'st-banner st-banner--warn', role: 'status' },
            h(Icon, { name: 'alert', size: 15 }),
            h('span', {}, t('homeRefreshFailed'))))
        }
        if (listErrors.length > 0 && !(teams && teams.length === 0)) {
          shellChildren.push(h('div', { key: 'partial-errors', className: 'st-banner st-banner--warn', role: 'status' },
            h(Icon, { name: 'alert', size: 15 }),
            h('span', { className: 'st-home-partial' },
              h('span', { className: 'st-banner-line' }, t('homePartialErrors')),
              ...listErrors.map((item, index) => h('span', { key: index, className: 'st-banner-line' },
                `${item.workspace_title || item.workspace || item.workspace_id || '?'}: ${item.message || ''}`)))))
        }

        if (!teams) {
          if (!pageError) {
            shellChildren.push(h('div', { key: 'no-teams-data', className: 'st-loader' },
              h('span', { className: 'st-spinner', 'aria-hidden': true }),
              h('span', {}, t('homeLoading'))))
          }
        } else if (teams.length === 0) {
          if (listErrors.length > 0) {
            shellChildren.push(h('div', { key: 'unavailable-home', className: 'st-home-state' },
              emptyState({
                icon: 'alert',
                title: t('homeUnavailableTitle'),
                text: `${t('homePartialErrors')}\n${listErrors.map((item) => `${item.workspace_title || item.workspace || item.workspace_id || '?'}: ${item.message || ''}`).join('\n')}`,
                action: retryButton(() => { void loadTeams({ refresh: false }) }, 'unavailable-retry'),
                large: true,
              })))
          } else {
            shellChildren.push(h('div', { key: 'empty-home', className: 'st-home-state' },
              emptyState({ icon: 'team', title: t('homeNoTeams'), text: t('homeNoTeamsText'), large: true })))
          }
        } else {
          shellChildren.push(h('div', { key: 'readonly-note', className: 'st-banner st-banner--neutral' },
            h(Icon, { name: 'shield', size: 15 }),
            h('span', {}, t('homeReadOnlyNote'))))
          const currentTeam = team && team.workspace_id === selectedId ? team : null
          let detail
          if (!selectedId) {
            detail = h('section', { className: 'st-home-detail' }, h('div', { className: 'st-home-state' },
              emptyState({ icon: 'folder', title: t('homeProjects'), text: t('homeReadOnlyNote') })))
          } else if (currentTeam) {
            detail = h('section', { className: 'st-home-detail', 'aria-label': currentTeam.project?.name ?? currentTeam.workspace_title ?? t('homeTitle') },
              ...renderBasicTeamView())
          } else {
            const detailChildren = []
            if (teamError) {
              detailChildren.push(h('div', { key: 'team-error', className: 'st-home-state st-home-state--top' },
                h('div', { className: 'st-home-notice' },
                  alertNode(teamError, 'team-alert'),
                  retryButton(retryTeam, 'team-retry'))))
            } else {
              detailChildren.push(h('div', { key: 'team-loading', className: 'st-loader' },
                h('span', { className: 'st-spinner', 'aria-hidden': true }),
                h('span', {}, t('homeTeamLoading'))))
            }
            detail = h('section', { className: 'st-home-detail' }, ...detailChildren)
          }
          shellChildren.push(h('div', { key: 'home-layout', className: 'st-home-layout' },
            h('aside', { key: 'projects', className: 'st-home-projects' },
              h('div', { className: 'st-home-projects-head' },
                h('h3', { className: 'st-section-title' }, h(Icon, { name: 'folder', size: 16 }), t('homeProjects')),
                h('span', { className: 'st-muted' }, String(teams.length))),
              h('div', { className: 'st-home-project-list' }, ...teams.map(renderProjectCard))),
            h('div', { key: 'detail', className: 'st-home-detail-wrap' }, detail)))
        }

        return h(React.Fragment, null,
          h('div', { className: 'st-home' },
            h('style', { key: 'superteam-home-style' }, CSS),
            h('div', { className: 'st-home-inner' }, ...shellChildren)),
          roleChatGate
            ? h(RoleChatGate, {
                key: roleChatGate.key,
                gate: roleChatGate,
                t,
                onClose: () => setRoleChatGate(null),
                onMessage: leaveRoleChatMessageFromHome,
                onForce: forceRoleChatMeetingFromHome,
              })
            : null,
          ticketTaskId
            ? h(TicketDialog, {
                key: 'superteam-ticket',
                t,
                taskId: ticketTaskId,
                workspaceId: selectedId,
                readOnly: true,
                onClose: () => setTicketTaskId(null),
                displayName,
                statusLabel,
                outcomeLabel,
                priorityLabel,
                dateLabel,
              })
            : null)
      }

      function SuperteamNavIcon({ size = 18 }) {
        return h(Icon, { name: 'team', size })
      }

      ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'superteam-panel.locale')
      ctx.slots.inject('sidebar.panellist', () => {
        const t = ctx.locale.bind ? ctx.locale.bind(NS) : fallbackText
        return ctx.slots.register({
          name: 'sidebar.panellist',
          id: 'superteam',
          order: 60,
          label: () => t('navTitle'),
          locale: NS,
        }, SuperteamNavIcon)
      })
      ctx.slots.inject('main', () => ctx.slots.register({
        name: 'main',
        key: 'superteam',
        locale: NS,
      }, TeamHome))
      ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
        name: 'conversation.composer.dock', id: 'superteam-panel', order: 30, locale: NS,
      }, PanelDock))
      ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
        name: 'conversation.input.dock', id: 'superteam-work-notice', order: 20, locale: NS,
      }, RoleWorkBanner))
      ctx.slots.inject('conversation.input.overlay', () => ctx.slots.register({
        name: 'conversation.input.overlay', id: 'superteam-composer-guard', order: 10, locale: NS,
      }, RoleComposerGuard))
    }

    return {
      inject: ['slots', 'connection', 'locale'],
      apply,
    }
  },
})
