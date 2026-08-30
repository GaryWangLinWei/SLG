const API_BASE = '';
const PAGE_SIZE = 10;
let adminKey = localStorage.getItem('adminKey');
let codesPage = 1;
let devicesPage = 1;
let devicesSearch = '';

// DOM Elements
const loginScreen = document.getElementById('loginScreen');
const dashboard = document.getElementById('dashboard');
const loginBtn = document.getElementById('loginBtn');
const logoutBtn = document.getElementById('logoutBtn');
const adminKeyInput = document.getElementById('adminKey');
const loginError = document.getElementById('loginError');

function formatDate(timestamp) {
  if (!timestamp) return '-';
  return new Date(timestamp).toLocaleString('zh-CN');
}

function renderPagination(containerId, currentPage, totalItems, loadFn) {
  const container = document.getElementById(containerId);
  const totalPages = Math.max(1, Math.ceil(totalItems / PAGE_SIZE));

  if (totalPages <= 1) {
    container.innerHTML = '';
    return;
  }

  let html = '';
  html += `<button ${currentPage <= 1 ? 'disabled' : ''} data-page="${currentPage - 1}">上一页</button>`;

  // 显示页码：总是显示第 1 页、最后一页，当前页附近 ±2
  const pages = new Set();
  pages.add(1);
  pages.add(totalPages);
  for (let i = Math.max(1, currentPage - 2); i <= Math.min(totalPages, currentPage + 2); i++) {
    pages.add(i);
  }
  const sorted = Array.from(pages).sort((a, b) => a - b);

  let last = 0;
  for (const p of sorted) {
    if (p - last > 1) {
      html += '<span class="page-info">…</span>';
    }
    html += `<button class="${p === currentPage ? 'active' : ''}" data-page="${p}">${p}</button>`;
    last = p;
  }

  html += `<button ${currentPage >= totalPages ? 'disabled' : ''} data-page="${currentPage + 1}">下一页</button>`;
  html += `<span class="page-info">共 ${totalItems} 条</span>`;

  container.innerHTML = html;
  container.querySelectorAll('button[data-page]').forEach(btn => {
    btn.addEventListener('click', () => {
      const page = parseInt(btn.dataset.page);
      loadFn(page);
    });
  });
}

async function apiRequest(path, options = {}) {
  const headers = {
    'Content-Type': 'application/json',
    'X-Admin-Key': adminKey,
    ...options.headers
  };

  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers
  });

  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error || '请求失败');
  }

  return data;
}

async function loadStats() {
  try {
    const data = await apiRequest('/api/admin/stats');
    document.getElementById('totalCodes').textContent = data.stats.total;
    document.getElementById('unusedCodes').textContent = data.stats.unused;
    document.getElementById('usedCodes').textContent = data.stats.used;
    document.getElementById('deviceCount').textContent = '-';
    // 异步获取设备数量
    apiRequest('/api/admin/devices?limit=1').then(d => {
      document.getElementById('deviceCount').textContent = d.total;
    }).catch(() => {});
  } catch (e) {
    console.error('Failed to load stats:', e);
  }
}

function renderStatus(status) {
  const map = { unused: '未使用', used: '已使用', revoked: '已吊销', exported: '已导出' };
  return map[status] || status;
}

async function loadCodes(page = 1) {
  try {
    codesPage = page;
    const offset = (page - 1) * PAGE_SIZE;
    const data = await apiRequest(`/api/admin/codes?limit=${PAGE_SIZE}&offset=${offset}`);
    const tbody = document.getElementById('codesTable');
    tbody.innerHTML = data.codes.map(code => `
      <tr>
        <td>${code.status === 'unused' ? `<input type="checkbox" class="code-checkbox" data-id="${code.id}" data-code="${code.code}">` : ''}</td>
        <td><code>${code.code}</code></td>
        <td><span class="tier-badge tier-${code.tier || 'basic'}">${code.tier === 'pro' ? '🏆 Pro' : '基础'}</span></td>
        <td>${code.duration_days}天</td>
        <td><span class="status status-${code.status}">${renderStatus(code.status)}</span></td>
        <td>${formatDate(code.created_at)}</td>
        <td>
          ${code.status !== 'revoked' ? `<button class="btn btn-danger revoke-btn" data-id="${code.id}">吊销</button>` : '-'}
        </td>
      </tr>
    `).join('');

    // Keep the existing revoke-btn event listener code below this line unchanged
    document.querySelectorAll('.revoke-btn').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        const id = e.target.dataset.id;
        if (confirm('确定要吊销此激活码吗？')) {
          try {
            await apiRequest(`/api/admin/codes/${id}/revoke`, { method: 'POST' });
            loadCodes(codesPage);
            loadStats();
          } catch (err) {
            alert('吊销失败: ' + err.message);
          }
        }
      });
    });

    renderPagination('codesPagination', page, data.total, loadCodes);
  } catch (e) {
    console.error('Failed to load codes:', e);
  }
}

async function loadDevices(page = 1) {
  try {
    devicesPage = page;
    const offset = (page - 1) * PAGE_SIZE;
    const searchParam = devicesSearch ? `&search=${encodeURIComponent(devicesSearch)}` : '';
    const data = await apiRequest(`/api/admin/devices?limit=${PAGE_SIZE}&offset=${offset}${searchParam}`);
    const tbody = document.getElementById('devicesTable');
    tbody.innerHTML = data.devices.map((device, idx) => {
      const detailId = 'dev-detail-' + idx;
      const codeCount = device.codes.length;
      return `
        <tr class="device-row" data-detail="${detailId}">
          <td><code>${device.device_fingerprint}</code></td>
          <td>${formatDate(device.last_heartbeat_at)}</td>
          <td>${formatDate(device.expires_at)}</td>
          <td>
            <span class="code-count-link" data-detail="${detailId}" style="cursor:pointer;color:#6366f1;text-decoration:underline;">
              ${codeCount} 条 ▶
            </span>
          </td>
          <td>
            <button class="btn btn-danger delete-device-btn" data-fingerprint="${device.device_fingerprint}" title="删除设备" style="padding:2px 8px;font-size:16px;line-height:1;">✕</button>
          </td>
        </tr>
        <tr id="${detailId}" class="device-detail" style="display:none;">
          <td colspan="5" style="padding:8px 12px;background:rgba(15,23,42,0.6);color:#cbd5e1;">
            <table style="width:100%;margin:0;border-collapse:collapse;">
              <thead>
                <tr>
                  <th style="padding:4px 8px;font-size:11px;text-align:left;color:#64748b;border-bottom:1px solid rgba(100,116,139,0.2);">激活码</th>
                  <th style="padding:4px 8px;font-size:11px;text-align:left;color:#64748b;border-bottom:1px solid rgba(100,116,139,0.2);">绑定时间</th>
                  <th style="padding:4px 8px;font-size:11px;text-align:left;color:#64748b;border-bottom:1px solid rgba(100,116,139,0.2);width:100px;">操作</th>
                </tr>
              </thead>
              <tbody>
                ${device.codes.map(c => `
                  <tr>
                    <td style="padding:3px 8px;font-size:12px;border-bottom:1px solid rgba(100,116,139,0.1);"><code style="color:#93c5fd;">${c.code}</code></td>
                    <td style="padding:3px 8px;font-size:12px;border-bottom:1px solid rgba(100,116,139,0.1);">${formatDate(c.bound_at)}</td>
                    <td style="padding:3px 8px;font-size:12px;border-bottom:1px solid rgba(100,116,139,0.1);">
                      <button class="btn btn-sm edit-code-btn" data-code="${c.code}" style="padding:2px 8px;font-size:11px;background:#6366f1;color:#fff;">编辑</button>
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </td>
        </tr>
      `;
    }).join('');

    // 展开/收起
    tbody.querySelectorAll('.code-count-link').forEach(link => {
      link.addEventListener('click', () => {
        const detailRow = document.getElementById(link.dataset.detail);
        if (detailRow) {
          const open = detailRow.style.display !== 'none';
          detailRow.style.display = open ? 'none' : 'table-row';
          const count = link.textContent.match(/\d+/)?.[0] || '';
          link.textContent = open ? `${count} 条 ▶` : `${count} 条 ▼`;
        }
      });
    });

    // 删除设备
    tbody.querySelectorAll('.delete-device-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        const fp = btn.dataset.fingerprint;
        if (!confirm(`确定要删除设备 ${fp.slice(0,16)}... 的所有绑定记录吗？此操作不可撤销。`)) return;
        try {
          const res = await apiRequest(`/api/admin/devices/${encodeURIComponent(fp)}`, { method: 'DELETE' });
          alert(res.message);
          loadDevices(devicesPage);
        } catch (err) {
          alert('删除失败: ' + err.message);
        }
      });
    });

    // 编辑激活码
    tbody.querySelectorAll('.edit-code-btn').forEach(btn => {
      btn.addEventListener('click', () => editCode(btn.dataset.code));
    });

    renderPagination('devicesPagination', page, data.total, loadDevices);
  } catch (e) {
    console.error('Failed to load devices:', e);
  }
}

// 通过 code 字符串查 ID，弹窗修改 tier / 加天数
async function editCode(code) {
  try {
    // 直接走 lookup 接口拿 id（早期实现是每 100 条翻页拉全量列表直到匹配，卡密多了会很慢）
    const detail = await fetchCodeDetail(code);
    if (!detail) { alert('未找到激活码'); return; }
    const id = detail.code.id;
    const info = detail.code;

    const currentTier = info.tier || 'basic';
    const currentExpire = info.expires_at ? new Date(info.expires_at).toLocaleString('zh-CN') : '未激活';

    const tierInput = prompt(
      `激活码：${code}\n当前级别：${currentTier === 'pro' ? 'Pro' : '基础'}\n当前到期：${currentExpire}\n\n请输入新级别（basic 或 pro，留空不改）：`,
      currentTier
    );
    if (tierInput === null) return; // 取消

    const daysInput = prompt('设置剩余天数（从现在起 N 天后到期，留空不改）：', '');
    if (daysInput === null) return;

    const body = {};
    const trimmed = tierInput.trim();
    if (trimmed && trimmed !== currentTier) {
      if (trimmed !== 'basic' && trimmed !== 'pro') { alert('级别必须为 basic 或 pro'); return; }
      body.tier = trimmed;
    }
    const daysStr = daysInput.trim();
    if (daysStr) {
      const days = parseInt(daysStr);
      if (isNaN(days) || days <= 0) { alert('天数必须为正整数'); return; }
      body.setDays = days;
    }

    if (Object.keys(body).length === 0) { alert('未做任何修改'); return; }

    const res = await apiRequest(`/api/admin/codes/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body)
    });
    alert(`修改成功\n新级别：${res.code.tier}\n新到期：${new Date(res.code.expires_at).toLocaleString('zh-CN')}`);
    loadDevices(devicesPage);
    loadCodes(codesPage);
  } catch (e) {
    alert('修改失败: ' + e.message);
  }
}

async function generateCodes(count, durationDays, tier) {
  try {
    const data = await apiRequest('/api/admin/codes/generate', {
      method: 'POST',
      body: JSON.stringify({ count, durationDays, tier })
    });

    const codesText = data.codes.map(c => c.code).join('\n');
    document.getElementById('newCodesText').value = codesText;
    document.getElementById('generatedCodes').style.display = 'block';

    loadCodes();
    loadStats();
  } catch (e) {
    alert('生成失败: ' + e.message);
  }
}

function login(key) {
  adminKey = key;
  localStorage.setItem('adminKey', key);
  loginScreen.style.display = 'none';
  dashboard.style.display = 'block';
  loadStats();
  loadCodes();
}

function logout() {
  adminKey = null;
  localStorage.removeItem('adminKey');
  loginScreen.style.display = 'flex';
  dashboard.style.display = 'none';
  adminKeyInput.value = '';
}

// Event Listeners
loginBtn.addEventListener('click', async () => {
  const key = adminKeyInput.value.trim();
  if (!key) {
    loginError.textContent = '请输入管理员密钥';
    loginError.style.display = 'block';
    return;
  }

  // Test the key
  try {
    const testKey = key;
    const response = await fetch(`${API_BASE}/api/admin/stats`, {
      headers: { 'X-Admin-Key': testKey }
    });

    if (response.ok) {
      login(key);
      loginError.style.display = 'none';
    } else {
      loginError.textContent = '无效的管理员密钥';
      loginError.style.display = 'block';
    }
  } catch (e) {
    loginError.textContent = '连接服务器失败';
    loginError.style.display = 'block';
  }
});

logoutBtn.addEventListener('click', logout);

document.getElementById('generateBtn').addEventListener('click', () => {
  const count = parseInt(document.getElementById('generateCount').value);
  const duration = parseInt(document.getElementById('generateDuration').value);
  const tier = document.getElementById('generateTier').value;
  generateCodes(count, duration, tier);
});

document.getElementById('copyBtn').addEventListener('click', () => {
  const textarea = document.getElementById('newCodesText');
  textarea.select();
  document.execCommand('copy');
  alert('已复制到剪贴板');
});

// Tabs
document.querySelectorAll('.tab-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach(c => {
      c.classList.remove('active');
      c.style.display = 'none';
    });
    btn.classList.add('active');
    const target = document.getElementById(btn.dataset.tab + 'Tab');
    target.classList.add('active');
    target.style.display = 'block';

    if (btn.dataset.tab === 'devices') {
      loadDevices();
    }
  });
});

// Enter key in login
adminKeyInput.addEventListener('keypress', (e) => {
  if (e.key === 'Enter') {
    loginBtn.click();
  }
});

// 全选 checkbox
document.getElementById('selectAllCheckbox').addEventListener('change', function () {
  document.querySelectorAll('.code-checkbox').forEach(cb => { cb.checked = this.checked; });
});

document.getElementById('selectAllBtn').addEventListener('click', () => {
  document.querySelectorAll('.code-checkbox').forEach(cb => { cb.checked = true; });
  document.getElementById('selectAllCheckbox').checked = true;
});

document.getElementById('deselectAllBtn').addEventListener('click', () => {
  document.querySelectorAll('.code-checkbox').forEach(cb => { cb.checked = false; });
  document.getElementById('selectAllCheckbox').checked = false;
});

// 导出 TXT
document.getElementById('exportBtn').addEventListener('click', async () => {
  const checked = document.querySelectorAll('.code-checkbox:checked');
  const ids = Array.from(checked).map(cb => parseInt(cb.dataset.id));

  try {
    const response = await fetch(`/api/admin/codes/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Key': adminKey },
      body: JSON.stringify(ids.length > 0 ? { ids } : {})
    });

    if (!response.ok) {
      const err = await response.json().catch(() => ({}));
      throw new Error(err.error || '导出失败');
    }

    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'activation-codes.txt';
    a.click();
    URL.revokeObjectURL(url);

    loadCodes();
    loadStats();
  } catch (e) {
    alert('导出失败: ' + e.message);
  }
});

// Auto login if key exists
if (adminKey) {
  fetch(`${API_BASE}/api/admin/stats`, {
    headers: { 'X-Admin-Key': adminKey }
  }).then(res => {
    if (res.ok) {
      login(adminKey);
    }
  }).catch(() => {});
}

// 设备搜索
const deviceSearchInput = document.getElementById('deviceSearchInput');
const deviceSearchBtn = document.getElementById('deviceSearchBtn');
const deviceClearBtn = document.getElementById('deviceClearBtn');

function doDeviceSearch() {
  devicesSearch = deviceSearchInput.value.trim();
  loadDevices(1);
}

if (deviceSearchBtn) deviceSearchBtn.addEventListener('click', doDeviceSearch);
if (deviceSearchInput) {
  deviceSearchInput.addEventListener('keypress', (e) => {
    if (e.key === 'Enter') doDeviceSearch();
  });
}
if (deviceClearBtn) {
  deviceClearBtn.addEventListener('click', () => {
    deviceSearchInput.value = '';
    devicesSearch = '';
    loadDevices(1);
  });
}

// ===== 卡密查询 =====

const lookupInput = document.getElementById('lookupInput');
const lookupBtn = document.getElementById('lookupBtn');
const lookupClearBtn = document.getElementById('lookupClearBtn');
const lookupResult = document.getElementById('lookupResult');

function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

function formatRemaining(ms) {
  if (!ms || ms <= 0) return '<span style="color:#f87171;">已过期 / 未激活</span>';
  const days = ms / 86400000;
  const color = days < 3 ? '#fbbf24' : '#4ade80';
  return `<span style="color:${color};">剩余 ${days.toFixed(2)} 天</span>`;
}

/** 按卡密明文查详情，返回 detail 或 null（顺带给 editCode 复用，省掉翻页扫全量） */
async function fetchCodeDetail(code) {
  try {
    return await apiRequest(`/api/admin/codes/lookup?code=${encodeURIComponent(code)}`);
  } catch (e) {
    return null;
  }
}

function renderLookupDetail(d) {
  const c = d.code;
  const tierLabel = c.tier === 'pro' ? '🏆 Pro' : '基础';
  const typeMap = { normal: '普通', trial: '试用', invite: '邀请' };

  const bindingHtml = d.binding
    ? `<table style="width:100%;">
         <tbody>
           <tr><th style="width:120px;">设备指纹</th><td><code>${escapeHtml(d.binding.device_fingerprint)}</code></td></tr>
           <tr><th>绑定时间</th><td>${formatDate(d.binding.bound_at)}</td></tr>
           <tr><th>最后心跳</th><td>${formatDate(d.binding.last_heartbeat_at)}</td></tr>
         </tbody>
       </table>`
    : '<p style="color:#94a3b8;">当前无绑定设备</p>';

  const logsHtml = d.unbindLogs.length
    ? `<div class="table-container"><table>
         <thead><tr><th>时间</th><th>来源</th><th>设备指纹</th><th>IP</th></tr></thead>
         <tbody>${d.unbindLogs.map(l => `
           <tr>
             <td>${formatDate(l.created_at)}</td>
             <td>${l.source === 'admin' ? '管理员' : '用户自助'}</td>
             <td><code>${escapeHtml(String(l.device_fingerprint).slice(0, 16))}…</code></td>
             <td>${escapeHtml(l.ip_address || '-')}</td>
           </tr>`).join('')}</tbody>
       </table></div>`
    : '<p style="color:#94a3b8;">无解绑记录</p>';

  lookupResult.innerHTML = `
    <div class="card" style="margin-top:0;">
      <h3>基本信息</h3>
      <table style="width:100%;">
        <tbody>
          <tr><th style="width:120px;">激活码</th><td><code>${escapeHtml(c.code)}</code>（ID ${c.id}）</td></tr>
          <tr><th>状态</th><td><span class="status status-${c.status}">${renderStatus(c.status)}</span></td></tr>
          <tr><th>级别 / 类型</th><td><span class="tier-badge tier-${c.tier || 'basic'}">${tierLabel}</span> · ${typeMap[c.type] || c.type || '普通'}</td></tr>
          <tr><th>时长</th><td>${c.duration_days} 天</td></tr>
          <tr><th>创建时间</th><td>${formatDate(c.created_at)}</td></tr>
          <tr><th>激活时间</th><td>${formatDate(c.used_at)}</td></tr>
          <tr><th>到期时间</th><td>${formatDate(c.expires_at)} &nbsp; ${formatRemaining(d.remainingMs)}</td></tr>
          <tr><th>最近解绑</th><td>${formatDate(c.last_unbound_at)}${c.last_unbound_at ? '' : '（从未解绑）'}</td></tr>
        </tbody>
      </table>

      <h3 style="margin-top:20px;">绑定设备</h3>
      ${bindingHtml}

      <h3 style="margin-top:20px;">解绑历史</h3>
      ${logsHtml}

      <div class="toolbar" style="margin-top:20px;display:flex;gap:8px;">
        <button id="lookupUnbindBtn" class="btn btn-primary btn-sm" ${d.binding ? '' : 'disabled'} data-id="${c.id}">解绑</button>
        <button id="lookupEditBtn" class="btn btn-secondary btn-sm" data-code="${escapeHtml(c.code)}">改级别 / 天数</button>
        <button id="lookupRevokeBtn" class="btn btn-danger btn-sm" ${c.status === 'revoked' ? 'disabled' : ''} data-id="${c.id}">吊销</button>
      </div>
    </div>
  `;

  const unbindBtn = document.getElementById('lookupUnbindBtn');
  if (unbindBtn && d.binding) {
    unbindBtn.addEventListener('click', async () => {
      const fp = d.binding.device_fingerprint;
      if (!confirm(
        `确定解绑激活码 ${c.code}？\n\n` +
        `当前设备：${fp.slice(0, 16)}…\n` +
        `效果与用户自助解绑一致：剩余时长保留，可在新设备重新激活。\n` +
        `该设备会被立即踢下线。`
      )) return;
      try {
        const res = await apiRequest(`/api/admin/codes/${c.id}/unbind`, { method: 'POST' });
        alert(res.message);
        doLookup();
      } catch (err) {
        alert('解绑失败: ' + err.message);
      }
    });
  }

  document.getElementById('lookupEditBtn').addEventListener('click', async () => {
    await editCode(c.code);
    doLookup();
  });

  const revokeBtn = document.getElementById('lookupRevokeBtn');
  if (revokeBtn && c.status !== 'revoked') {
    revokeBtn.addEventListener('click', async () => {
      if (!confirm(`确定吊销激活码 ${c.code}？吊销后无法再激活。`)) return;
      try {
        const res = await apiRequest(`/api/admin/codes/${c.id}/revoke`, { method: 'POST' });
        alert(res.message);
        doLookup();
        loadStats();
      } catch (err) {
        alert('吊销失败: ' + err.message);
      }
    });
  }
}

async function doLookup() {
  const code = lookupInput.value.trim();
  if (!code) {
    lookupResult.innerHTML = '<p style="color:#94a3b8;">请输入卡密</p>';
    return;
  }

  lookupResult.innerHTML = '<p style="color:#94a3b8;">查询中…</p>';
  const detail = await fetchCodeDetail(code);
  if (!detail) {
    lookupResult.innerHTML = `<p style="color:#f87171;">未找到卡密 <code>${escapeHtml(code)}</code></p>`;
    return;
  }
  renderLookupDetail(detail);
}

if (lookupBtn) lookupBtn.addEventListener('click', doLookup);
if (lookupInput) {
  lookupInput.addEventListener('keypress', (e) => {
    if (e.key === 'Enter') doLookup();
  });
}
if (lookupClearBtn) {
  lookupClearBtn.addEventListener('click', () => {
    lookupInput.value = '';
    lookupResult.innerHTML = '';
  });
}
