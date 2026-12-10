(async () => {
  const panel = document.getElementById('agcf-settings');
  if (!panel) return;
  const rpc = (method, ...args) => window.__agcfPanelRpc(method, args);
  const section = document.createElement('section');
  section.className = 'agcf-connections';
  section.setAttribute('aria-labelledby', 'agcf-connections-title');
  const header = document.createElement('header');
  header.className = 'agcf-connection-header';
  const headingGroup = document.createElement('div');
  const heading = document.createElement('h2');
  heading.id = 'agcf-connections-title';
  heading.textContent = '连接与运行环境';
  headingGroup.append(heading);
  const detect = document.createElement('button');
  detect.type = 'button';
  detect.className = 'agcf-button agcf-button-primary';
  detect.textContent = '重新检测';
  detect.dataset.action = 'detect-connections';
  header.append(headingGroup, detect);
  section.append(header);
  const status = document.createElement('p');
  status.className = 'agcf-connection-summary';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  const rows = new Map();
  const names = {node: 'Node 运行环境', npm: '依赖管理', python: '科研 Python', synctex: 'LaTeX 双向定位', nas: '文献附件连接', zotero:'Zotero 翻译配置', mcp: 'PDF 批注 MCP'};
  for (const [kind, title] of Object.entries(names)) {
    const row = document.createElement('div');
    row.className = 'agcf-connection-row';
    const copy = document.createElement('div');
    copy.className = 'agcf-connection-copy';
    const name = document.createElement('strong');
    name.className = 'agcf-connection-name';
    name.textContent = title;
    const state = document.createElement('span');
    state.className = 'agcf-connection-state';
    state.textContent = '待检测';
    name.append(state);
    const message = document.createElement('span');
    message.className = 'agcf-connection-detail';
    message.hidden = true;
    message.dataset.connection = kind;
    copy.append(name, message);
    row.append(copy);
    if (kind !== 'mcp') {
      const choose = document.createElement('button');
      choose.type = 'button';
      choose.className = 'agcf-button';
      choose.textContent = ['nas','zotero'].includes(kind) ? '重新选择' : '更换';
      choose.setAttribute('aria-label', (['nas','zotero'].includes(kind) ? '重新选择' : '更换') + title);
      choose.onclick = async () => {
        choose.disabled = true;
        try {
          const result = await rpc('chooseConnection', kind);
          if (!result.cancelled) await refresh();
        } catch {
          status.dataset.state = 'error';
          status.textContent = '选择已取消或程序不可用。';
        } finally {
          choose.disabled = false;
        }
      };
      row.append(choose);
    }
    section.append(row);
    rows.set(kind, {row, message, state});
  }
  const label = document.createElement('label');
  label.className = 'agcf-mcp-switch';
  label.textContent = '启用 PDF 批注与 Agent 联动';
  const enabled = document.createElement('input');
  enabled.type = 'checkbox';
  enabled.setAttribute('role', 'switch');
  enabled.dataset.settingConnection = 'mcp';
  label.append(enabled);
  enabled.onchange = async () => {
    enabled.disabled = true;
    try {
      await rpc('saveConnections', {mcpEnabled: enabled.checked});
      status.dataset.state = 'ready';
      status.textContent = '已保存，MCP 开关在插件重新加载后生效。';
    } catch {
      enabled.checked = !enabled.checked;
      status.dataset.state = 'error';
      status.textContent = '保存未完成，请重试。';
    } finally {
      enabled.disabled = false;
    }
  };
  const models = document.createElement('a');
  models.className = 'agcf-model-link';
  models.href = '/model-settings' + location.search;
  const modelCopy = document.createElement('span');
  const modelTitle = document.createElement('strong');
  modelTitle.textContent = '模型与解析设置';
  modelCopy.append(modelTitle);
  models.append(modelCopy);
  section.append(label, status, models);
  (panel.querySelector('.agcf-settings-layout') || panel).append(section);
  let busy = false, checked = false;
  async function refresh() {
    if (busy) return;
    busy = true;
    checked = true;
    detect.disabled = true;
    detect.textContent = '检测中…';
    section.setAttribute('aria-busy', 'true');
    status.dataset.state = 'checking';
    status.textContent = '正在自动检测…';
    for (const {row, state} of rows.values()) {
      row.dataset.state = 'checking';
      row.querySelector('.agcf-connection-detail').hidden = true;
      state.textContent = '检测中';
    }
    try {
      const result = await rpc('autoDetectConnections');
      for (const item of result.checks) {
        const entry = rows.get(item.kind);
        if (!entry) continue;
        entry.message.textContent = item.ok ? '' : item.message;
        entry.message.hidden = item.ok;
        entry.message.dataset.ok = String(item.ok);
        entry.row.dataset.state = item.ok ? 'ready' : 'error';
        entry.state.textContent = item.ok ? (item.message === '已关闭' ? '已关闭' : '可用') : '待处理';
      }
      const settings = await rpc('connectionStatus');
      enabled.checked = settings.settings.mcpEnabled;
      status.dataset.state = result.checks.every(item => item.ok) ? 'ready' : 'error';
      status.textContent = '';
    } catch {
      status.dataset.state = 'error';
      status.textContent = '自动检测暂未完成，请重试。';
      for (const {row, state} of rows.values()) {
        row.dataset.state = 'error';
        state.textContent = '待确认';
      }
    } finally {
      busy = false;
      detect.disabled = false;
      detect.textContent = '重新检测';
      section.setAttribute('aria-busy', 'false');
    }
  }
  detect.onclick = refresh;
  document.querySelector('[data-section="settings"]')?.addEventListener('click', () => {if (!checked) void refresh();});
  if (location.pathname === '/settings') {
    document.querySelector('[data-section="settings"]')?.click();
    void refresh();
  }
})();
