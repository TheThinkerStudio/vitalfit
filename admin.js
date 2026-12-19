/* VitalFit trang quản lý: sản phẩm, đơn hàng, phòng tập, PT, đăng ký liên kết. */
(function () {
  const { db, isMissingTable, session, signIn, signOut, sendReset, takeRecoveryFromUrl, setPassword, esc, money, safeUrl, toast } = window.VF;
  const root = document.getElementById('admin');
  const $ = (s) => root.querySelector(s);

  // Mỗi mục quản lý: bảng, cột hiển thị, các trường trong form.
  const SECTIONS = {
    stats: { label: 'Thống kê' },
    products: {
      label: 'Sản phẩm', table: 'shop_products', order: 'sort_order.asc,created_at.desc',
      title: (r) => r.name, sub: (r) => [r.category, r.sale_price != null ? `${money(r.sale_price)} (gốc ${money(r.price)})` : money(r.price), r.stock == null ? 'Không giới hạn' : `Kho: ${r.stock}`].filter(Boolean).join(' · '),
      fields: [
        ['name', 'Tên sản phẩm', 'text', true], ['category', 'Danh mục', 'text'], ['price', 'Giá (đồng)', 'number', true], ['sale_price', 'Giá khuyến mãi (để trống nếu không)', 'number'],
        ['stock', 'Tồn kho (để trống = không giới hạn)', 'number'], ['sort_order', 'Thứ tự hiển thị (nhỏ lên trước)', 'number'],
        ['image_url', 'Ảnh sản phẩm', 'image'], ['description', 'Mô tả', 'textarea'], ['is_active', 'Đang bán', 'bool'],
      ],
    },
    orders: { label: 'Đơn hàng', table: 'shop_orders', order: 'created_at.desc' },
    gyms: {
      label: 'Phòng tập', table: 'partner_gyms', order: 'sort_order.asc,created_at.desc',
      title: (r) => r.name, sub: (r) => [r.area, r.address, r.phone].filter(Boolean).join(' · '),
      fields: [
        ['name', 'Tên phòng tập', 'text', true], ['area', 'Khu vực', 'text'], ['address', 'Địa chỉ', 'text'], ['phone', 'Số điện thoại', 'text'],
        ['map_url', 'Link Google Maps', 'url'], ['sort_order', 'Thứ tự hiển thị', 'number'], ['image_url', 'Ảnh', 'image'],
        ['perks', 'Ưu đãi cho thành viên VitalFit', 'textarea'], ['is_active', 'Hiện trên trang', 'bool'],
      ],
    },
    trainers: {
      label: 'PT', table: 'partner_trainers', order: 'sort_order.asc,created_at.desc',
      title: (r) => r.name, sub: (r) => [r.specialty, r.experience_years ? `${r.experience_years} năm` : ''].filter(Boolean).join(' · '),
      fields: [
        ['name', 'Tên PT', 'text', true], ['specialty', 'Chuyên môn', 'text'], ['experience_years', 'Số năm kinh nghiệm', 'number'], ['gym_id', 'Phòng tập', 'gym'],
        ['contact_url', 'Link liên hệ (Zalo, Facebook…)', 'url'], ['sort_order', 'Thứ tự hiển thị', 'number'], ['image_url', 'Ảnh đại diện', 'image'],
        ['bio', 'Giới thiệu ngắn', 'textarea'], ['is_active', 'Hiện trên trang', 'bool'],
      ],
    },
    ptreview: { label: 'Duyệt PT', table: 'partner_requests', order: 'created_at.desc', filter: '&kind=eq.pt' },
    requests: { label: 'Đăng ký liên kết', table: 'partner_requests', order: 'created_at.desc', filter: '&kind=neq.pt' },
    notify: { label: 'Cài đặt email' },
  };
  const ORDER_STATUS = { new: 'Mới', confirmed: 'Đã xác nhận', shipping: 'Đang giao', done: 'Hoàn tất', cancelled: 'Đã hủy' };
  const REQ_KIND = { gym: 'Phòng tập', pt: 'PT', gymer: 'Gymer' };
  const REQ_STATUS = { new: 'Mới', contacted: 'Đã liên hệ', done: 'Xong' };
  const PT_STATUS = { new: 'Chờ duyệt', contacted: 'Đã liên hệ', approved: 'Đã nhận', rejected: 'Từ chối' };
  const SHOP = window.VITALFIT_SHOP || {};
  const PT_MIN = Number(SHOP.ptMinYears) || 0;
  // Kiểm tra hồ sơ PT theo tiêu chuẩn trong shop-config.js, trả về danh sách lý do chưa đạt.
  function ptGaps(r) {
    const gaps = [];
    if (PT_MIN && !(Number(r.experience_years) >= PT_MIN)) gaps.push(`cần từ ${PT_MIN} năm kinh nghiệm`);
    if (SHOP.ptRequireCertificate && !String(r.certificate || '').trim()) gaps.push('chưa có chứng chỉ');
    if (!String(r.specialty || '').trim()) gaps.push('chưa ghi chuyên môn');
    return gaps;
  }

  const state = { tab: 'stats', stats: null, rows: {}, editing: null, gyms: [], missing: false };

  /* Đăng nhập */
  function renderLogin(msg) {
    document.getElementById('logout').hidden = true;
    root.innerHTML = `
      <form class="card form login" id="loginForm">
        <h2>Đăng nhập quản lý</h2>
        <p class="muted small">Dùng tài khoản quản trị của app VitalFit Lịch tập.</p>
        ${msg ? `<p class="notice">${esc(msg)}</p>` : ''}
        <label>Email<input name="email" type="email" required autocomplete="username" /></label>
        <label>Mật khẩu<input name="password" type="password" required autocomplete="current-password" /></label>
        <button class="btn btn-primary full" type="submit">Đăng nhập</button>
        <button class="btn btn-text full" type="button" id="forgot">Quên mật khẩu?</button>
      </form>`;
    $('#forgot').addEventListener('click', renderForgot);
    $('#loginForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(e.target)), btn = e.target.querySelector('button');
      btn.disabled = true;
      try { await signIn(f.email.trim(), f.password); await start(); }
      catch (err) { toast(err.message === 'Invalid login credentials' ? 'Sai email hoặc mật khẩu.' : err.message, true); btn.disabled = false; }
    });
  }

  function renderForgot() {
    document.getElementById('logout').hidden = true;
    root.innerHTML = `
      <form class="card form login" id="forgotForm">
        <h2>Lấy lại mật khẩu</h2>
        <p class="muted small">Nhập email quản trị. VitalFit sẽ gửi đường dẫn đặt mật khẩu mới vào hộp thư (xem cả mục Spam).</p>
        <label>Email<input name="email" type="email" required autocomplete="username" /></label>
        <button class="btn btn-primary full" type="submit">Gửi email khôi phục</button>
        <button class="btn btn-text full" type="button" id="backLogin">← Quay lại đăng nhập</button>
      </form>`;
    $('#backLogin').addEventListener('click', () => renderLogin());
    $('#forgotForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = e.target.querySelector('[type=submit]'); btn.disabled = true;
      try { await sendReset(e.target.elements.email.value.trim()); renderLogin('Nếu email đã đăng ký, đường dẫn đặt lại mật khẩu đã được gửi. Mở email trên máy này để đặt mật khẩu mới.'); }
      catch (err) { toast(err.status === 429 ? 'Bạn gửi quá nhiều lần, chờ một lúc rồi thử lại.' : err.message, true); btn.disabled = false; }
    });
  }

  function renderNewPassword() {
    document.getElementById('logout').hidden = true;
    root.innerHTML = `
      <form class="card form login" id="newPwForm">
        <h2>Đặt mật khẩu mới</h2>
        <p class="muted small">Mật khẩu này dùng chung cho trang Quản lý và app VitalFit Lịch tập.</p>
        <label>Mật khẩu mới<input name="password" type="password" minlength="8" required autocomplete="new-password" /></label>
        <label>Nhập lại mật khẩu<input name="confirm" type="password" minlength="8" required autocomplete="new-password" /></label>
        <button class="btn btn-primary full" type="submit">Cập nhật mật khẩu</button>
      </form>`;
    $('#newPwForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target.elements;
      if (f.password.value !== f.confirm.value) return toast('Hai mật khẩu chưa khớp.', true);
      const btn = e.target.querySelector('[type=submit]'); btn.disabled = true;
      try { await setPassword(f.password.value); toast('Đã cập nhật mật khẩu mới.'); await start(); }
      catch (err) { toast(err.message, true); btn.disabled = false; }
    });
  }

  async function start() {
    if (!session.read()) return renderLogin();
    let ok = false;
    try { ok = await db.rpc('is_app_admin', {}); } catch (e) { session.write(null); return renderLogin('Phiên đăng nhập hết hạn, đăng nhập lại nhé.'); }
    if (!ok) { await signOut(); return renderLogin('Tài khoản này không có quyền quản lý.'); }
    document.getElementById('logout').hidden = false;
    await refreshBadges();
    await loadTab();
  }

  async function refreshBadges() { try { state.stats = await db.rpc('admin_stats', {}); } catch { /* bảng thống kê chưa có */ } }

  async function loadTab() {
    const s = SECTIONS[state.tab];
    try {
      if (state.tab === 'stats') { state.stats = await db.rpc('admin_stats', {}); state.missing = false; return render(); }
      if (state.tab === 'notify') { try { state.notify = await db.rpc('admin_notify_status', {}); state.notifyErr = ''; } catch (err) { state.notify = null; state.notifyErr = err.message; } state.missing = false; return render(); }
      state.rows[state.tab] = await db.list(s.table, `select=*&order=${s.order}&limit=300${s.filter || ''}`);
      if (state.tab === 'trainers' || !state.gyms.length) state.gyms = await db.list('partner_gyms', 'select=id,name&order=name.asc');
      state.missing = false;
    } catch (e) {
      if (isMissingTable(e)) state.missing = true; else toast(e.message, true);
      state.rows[state.tab] = [];
    }
    render();
  }

  /* Giao diện */
  function render() {
    const s = SECTIONS[state.tab];
    const t = (state.stats && state.stats.totals) || {};
    const badge = { orders: t.pending_orders, ptreview: t.pt_pending };
    const tabs = Object.entries(SECTIONS).map(([k, v]) => `<button data-tab="${k}" class="${k === state.tab ? 'active' : ''}">${v.label}${badge[k] ? `<span class="n">${badge[k]}</span>` : ''}</button>`).join('');
    let body = '';
    if (state.missing) body = '<p class="notice">Bảng dữ liệu cho mục này chưa được tạo trên Supabase. Chạy file supabase/trang-chu.sql một lần là xong.</p>';
    else if (state.tab === 'stats') body = renderStats();
    else if (state.tab === 'notify') body = renderNotify();
    else if (state.tab === 'ptreview') body = renderPtReview();
    else if (state.tab === 'orders') body = renderOrders();
    else if (state.tab === 'requests') body = renderRequests();
    else body = renderList(s);
    root.innerHTML = `<div class="tabs">${tabs}</div>${body}`;
  }

  const thumb = (url, name) => (safeUrl(url) ? `<div class="thumb"><img src="${esc(safeUrl(url))}" alt="" /></div>` : `<div class="thumb ph"><span>${esc(String(name || '?').slice(0, 2).toUpperCase())}</span></div>`);

  function renderList(s) {
    const rows = state.rows[state.tab] || [];
    const editor = state.editing ? renderEditor(s, state.editing) : '';
    return `
      <div class="toolbar"><p class="muted">${rows.length} mục</p><button class="btn btn-primary btn-sm" data-new>+ Thêm ${s.label.toLowerCase()}</button></div>
      ${editor}
      <div class="items">${rows.length ? rows.map((r) => `
        <div class="item${r.is_active === false ? ' off' : ''}">
          ${thumb(r.image_url, r.name)}
          <div class="info"><b>${esc(s.title(r))}</b><small class="muted">${esc(s.sub(r))}${r.is_active === false ? ' · Đang ẩn' : ''}</small></div>
          <div class="acts">
            <button class="btn btn-sm btn-ghost" data-toggle="${esc(r.id)}">${r.is_active === false ? 'Hiện' : 'Ẩn'}</button>
            <button class="btn btn-sm btn-ghost" data-edit="${esc(r.id)}">Sửa</button>
            <button class="btn btn-sm btn-danger" data-del="${esc(r.id)}">Xóa</button>
          </div>
        </div>`).join('') : '<p class="empty">Chưa có mục nào. Bấm "+ Thêm" để bắt đầu.</p>'}</div>`;
  }

  function renderEditor(s, row) {
    const input = ([k, label, type, req]) => {
      const v = row[k] ?? '';
      if (type === 'bool') return `<label class="check wide"><input type="checkbox" name="${k}" ${row[k] !== false ? 'checked' : ''} />${label}</label>`;
      if (type === 'textarea') return `<label class="wide">${label}<textarea name="${k}">${esc(v)}</textarea></label>`;
      if (type === 'gym') return `<label>${label}<select name="${k}"><option value="">Không chọn</option>${state.gyms.map((g) => `<option value="${esc(g.id)}" ${g.id === v ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}</select></label>`;
      if (type === 'image') return `<label class="wide">${label}<div class="img-field">${safeUrl(v) ? `<img src="${esc(safeUrl(v))}" alt="" id="imgPreview" />` : ''}<input type="file" accept="image/*" data-upload="${k}" /></div><input name="${k}" value="${esc(v)}" placeholder="…hoặc dán link ảnh https://" /></label>`;
      return `<label>${label}<input name="${k}" type="${type === 'number' ? 'number' : type === 'url' ? 'url' : 'text'}" ${type === 'number' ? 'min="0" step="1"' : ''} value="${esc(v)}" ${req ? 'required' : ''} /></label>`;
    };
    return `<div class="card editor"><form class="form" id="editForm">
      <h3 class="wide">${row.id ? 'Sửa' : 'Thêm'} ${s.label.toLowerCase()}</h3>
      ${s.fields.map(input).join('')}
      <div class="wide row-actions"><button class="btn btn-primary" type="submit">Lưu</button><button class="btn btn-ghost" type="button" data-cancel>Hủy</button></div>
    </form></div>`;
  }

  function renderOrders() {
    const rows = state.rows.orders || [];
    const revenue = rows.filter((o) => o.status === 'done').reduce((s, o) => s + o.total, 0);
    return `<div class="toolbar"><p class="muted">${rows.length} đơn · Doanh thu đơn hoàn tất: <b class="accent">${money(revenue)}</b></p><button class="btn btn-sm btn-ghost" data-reload>Tải lại</button></div>
      <div class="items">${rows.length ? rows.map((o) => `
        <div class="order">
          <div class="order-top"><b>#${esc(o.code)} · ${esc(o.customer_name)}</b><span class="status ${esc(o.status)}">${esc(ORDER_STATUS[o.status] || o.status)}</span></div>
          <p class="small muted">${new Date(o.created_at).toLocaleString('vi-VN')} · <a class="accent" href="tel:${esc(o.phone)}">${esc(o.phone)}</a> · ${o.payment === 'bank' ? 'Chuyển khoản' : 'Trả khi nhận'}</p>
          <p class="small">${esc(o.address)}</p>
          ${o.note ? `<p class="small muted">Ghi chú: ${esc(o.note)}</p>` : ''}
          <ul>${(o.items || []).map((i) => `<li>${esc(i.name)} × ${Number(i.qty)} — ${money(i.price * i.qty)}</li>`).join('')}</ul>
          <div class="order-top"><b class="accent">Tổng ${money(o.total)}</b>
            <select data-ostatus="${esc(o.id)}">${Object.entries(ORDER_STATUS).map(([k, v]) => `<option value="${k}" ${k === o.status ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
        </div>`).join('') : '<p class="empty">Chưa có đơn hàng nào.</p>'}</div>`;
  }

  function renderRequests() {
    const rows = state.rows.requests || [];
    return `<div class="toolbar"><p class="muted">${rows.length} đăng ký</p><button class="btn btn-sm btn-ghost" data-reload>Tải lại</button></div>
      <div class="items">${rows.length ? rows.map((r) => `
        <div class="order">
          <div class="order-top"><b><span class="tag">${esc(REQ_KIND[r.kind] || r.kind)}</span> ${esc(r.name)}</b>
            <select data-rstatus="${esc(r.id)}">${Object.entries(REQ_STATUS).map(([k, v]) => `<option value="${k}" ${k === r.status ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
          <p class="small muted">${new Date(r.created_at).toLocaleString('vi-VN')} · <a class="accent" href="tel:${esc(r.phone)}">${esc(r.phone)}</a>${r.area ? ` · ${esc(r.area)}` : ''}</p>
          ${r.message ? `<p class="small">${esc(r.message)}</p>` : ''}
        </div>`).join('') : '<p class="empty">Chưa có đăng ký nào.</p>'}</div>`;
  }

  /* Thống kê tăng trưởng */
  function growth(series, key) {
    const n = series.length, cur = n ? series[n - 1][key] : 0, prev = n > 1 ? series[n - 2][key] : 0;
    if (!prev) return cur ? '<span class="up">mới so với tháng trước</span>' : '<span class="muted">chưa có số liệu tháng trước</span>';
    const pct = Math.round(((cur - prev) / prev) * 100);
    return `<span class="${pct >= 0 ? 'up' : 'down'}">${pct >= 0 ? '▲' : '▼'} ${Math.abs(pct)}% so với tháng trước</span>`;
  }
  function bars(series, key, fmt = (v) => v) {
    const max = Math.max(1, ...series.map((m) => m[key]));
    return `<div class="bars">${series.map((m) => `<div class="bar-col" title="${esc(m.month)}: ${esc(fmt(m[key]))}"><span class="v">${esc(fmt(m[key]))}</span><i style="height:${Math.round((m[key] / max) * 100)}%"></i><small>${esc(m.month.slice(0, 2))}</small></div>`).join('')}</div>`;
  }
  function renderStats() {
    const st = state.stats; if (!st) return '<p class="empty">Đang tải…</p>';
    const t = st.totals, m = st.monthly || [];
    const short = (v) => (v >= 1e6 ? `${(v / 1e6).toFixed(1).replace('.0', '')}tr` : v >= 1e3 ? `${Math.round(v / 1e3)}k` : v);
    const kpi = (label, value, sub) => `<div class="kpi card"><span class="muted small">${label}</span><strong>${value}</strong><small>${sub || ''}</small></div>`;
    const chart = (title, key, fmt) => `<div class="card chart"><div class="chart-head"><b>${title}</b><small>${growth(m, key)}</small></div>${bars(m, key, fmt)}</div>`;
    return `
      <div class="toolbar"><p class="muted">Số liệu 6 tháng gần nhất</p><button class="btn btn-sm btn-ghost" data-reload>Tải lại</button></div>
      <div class="kpis">
        ${kpi('Người dùng app', t.users, `${t.active_users_30d} người tập trong 30 ngày`)}
        ${kpi('Buổi tập đã ghi', t.workouts, '')}
        ${kpi('Doanh thu (đơn hoàn tất)', money(t.revenue), `${t.orders} đơn · ${t.pending_orders} đang xử lý`)}
        ${kpi('Đối tác', `${t.gyms} phòng · ${t.trainers} PT`, `${t.products} sản phẩm đang bán`)}
        ${kpi('Đăng ký chờ xử lý', t.requests_new, `${t.pt_pending} hồ sơ PT chờ duyệt`)}
      </div>
      <div class="charts">
        ${chart('Người dùng mới', 'users')}
        ${chart('Người tập trong tháng', 'active_users')}
        ${chart('Buổi tập', 'workouts')}
        ${chart('Đơn hàng', 'orders')}
        ${chart('Doanh thu', 'revenue', short)}
        ${chart('Đăng ký liên kết', 'requests')}
      </div>`;
  }

  /* Duyệt hồ sơ PT */
  function renderPtReview() {
    const rows = state.rows.ptreview || [];
    const crit = `Tiêu chuẩn: ${PT_MIN ? `từ ${PT_MIN} năm kinh nghiệm` : 'không yêu cầu kinh nghiệm'}${SHOP.ptRequireCertificate ? ', có chứng chỉ' : ''}, có ghi chuyên môn. Đổi tiêu chuẩn trong shop-config.js.`;
    return `<div class="toolbar"><p class="muted small">${crit}</p><button class="btn btn-sm btn-ghost" data-reload>Tải lại</button></div>
      <div class="items">${rows.length ? rows.map((r) => {
        const gaps = ptGaps(r), done = r.status === 'approved' || r.status === 'rejected';
        return `
        <div class="order">
          <div class="order-top"><b>${esc(r.name)}</b><span class="status ${r.status === 'approved' ? '' : r.status === 'rejected' ? 'cancelled' : 'new'}">${esc(PT_STATUS[r.status] || r.status)}</span></div>
          <p class="small muted">${new Date(r.created_at).toLocaleString('vi-VN')} · <a class="accent" href="tel:${esc(r.phone)}">${esc(r.phone)}</a>${r.area ? ` · ${esc(r.area)}` : ''}</p>
          <p class="small">Chuyên môn: <b>${esc(r.specialty || '—')}</b> · Kinh nghiệm: <b>${r.experience_years != null ? `${Number(r.experience_years)} năm` : '—'}</b></p>
          <p class="small">Chứng chỉ: ${esc(r.certificate || '—')}${safeUrl(r.contact_url) ? ` · <a class="accent" href="${esc(safeUrl(r.contact_url))}" target="_blank" rel="noopener">Link liên hệ</a>` : ''}</p>
          ${r.message ? `<p class="small muted">${esc(r.message)}</p>` : ''}
          ${done ? '' : `<p class="small ${gaps.length ? 'gap' : 'ok'}">${gaps.length ? `Chưa đủ tiêu chuẩn: ${esc(gaps.join(', '))}` : '✓ Đủ tiêu chuẩn'}</p>
          <div class="row-actions">
            <button class="btn btn-sm btn-primary" data-approve="${esc(r.id)}">${gaps.length ? 'Vẫn nhận' : 'Nhận PT'}</button>
            ${r.status === 'new' ? `<button class="btn btn-sm btn-ghost" data-pt-status="contacted" data-id="${esc(r.id)}">Đã liên hệ</button>` : ''}
            <button class="btn btn-sm btn-danger" data-pt-status="rejected" data-id="${esc(r.id)}">Từ chối</button>
          </div>`}
        </div>`;
      }).join('') : '<p class="empty">Chưa có hồ sơ PT nào.</p>'}</div>`;
  }

  /* Lưu dữ liệu */
  function collect(form, s) {
    const out = {};
    for (const [k, , type] of s.fields) {
      const el = form.elements[k];
      if (type === 'bool') out[k] = el.checked;
      else if (type === 'number') out[k] = el.value === '' ? (k === 'price' ? 0 : k === 'sort_order' ? 0 : null) : Math.round(Number(el.value));
      else out[k] = el.value.trim() || null;
    }
    return out;
  }

  root.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    const s = SECTIONS[state.tab], rows = state.rows[state.tab] || [];
    try {
      if (t.dataset.tab) { state.tab = t.dataset.tab; state.editing = null; await loadTab(); }
      else if (t.hasAttribute('data-new')) { state.editing = { is_active: true }; render(); }
      else if (t.dataset.edit) { state.editing = { ...rows.find((r) => r.id === t.dataset.edit) }; render(); window.scrollTo({ top: 0, behavior: 'smooth' }); }
      else if (t.hasAttribute('data-cancel')) { state.editing = null; render(); }
      else if (t.hasAttribute('data-reload')) await loadTab();
      else if (t.dataset.approve) { t.disabled = true; await db.rpc('approve_pt_request', { p_id: t.dataset.approve }); toast('Đã nhận PT. Hồ sơ đã hiện trong tab PT và trên trang chủ.'); await refreshBadges(); await loadTab(); }
      else if (t.dataset.ptStatus) { await db.update('partner_requests', t.dataset.id, { status: t.dataset.ptStatus }); toast('Đã cập nhật.'); await refreshBadges(); await loadTab(); }
      else if (t.dataset.toggle) { const r = rows.find((x) => x.id === t.dataset.toggle); await db.update(s.table, r.id, { is_active: r.is_active === false }); await loadTab(); }
      else if (t.dataset.del) {
        const r = rows.find((x) => x.id === t.dataset.del);
        if (t.dataset.confirm !== '1') { t.dataset.confirm = '1'; t.textContent = 'Bấm lần nữa để xóa'; setTimeout(() => { if (t.isConnected) { t.dataset.confirm = ''; t.textContent = 'Xóa'; } }, 3000); return; }
        await db.remove(s.table, r.id); toast(`Đã xóa "${r.name}".`); await loadTab();
      }
    } catch (err) { toast(err.message, true); }
  });

  root.addEventListener('change', async (e) => {
    const t = e.target;
    try {
      if (t.dataset.ostatus) { await db.update('shop_orders', t.dataset.ostatus, { status: t.value }); toast('Đã cập nhật đơn hàng.'); await loadTab(); }
      else if (t.dataset.rstatus) { await db.update('partner_requests', t.dataset.rstatus, { status: t.value }); toast('Đã cập nhật.'); }
      else if (t.dataset.upload && t.files[0]) {
        const file = t.files[0];
        if (file.size > 5 * 1024 * 1024) return toast('Ảnh tối đa 5MB.', true);
        toast('Đang tải ảnh lên…');
        const url = await db.upload('shop-images', file);
        t.form.elements[t.dataset.upload].value = url;
        toast('Đã tải ảnh lên.');
      }
    } catch (err) { toast(err.message, true); }
  });

  // Cài đặt email báo đăng ký mới (Brevo). Khóa được lưu thẳng vào Supabase Vault, trang này không hiện lại khóa.
  function renderNotify() {
    const n = state.notify;
    if (!n) return `<p class="notice">Chưa đọc được cài đặt${state.notifyErr ? ': ' + esc(state.notifyErr) : ''}. Có thể phần báo email chưa được cài trên Supabase.</p>`;
    const ok = n.key && n.sender && n.email;
    return `
      <div class="card" style="padding:20px;max-width:640px">
        <h3 style="margin:0 0 6px">Báo email khi có người đăng ký</h3>
        <p class="muted small" style="margin:0 0 14px">Mỗi khi có người gửi form "Liên kết" ở trang chủ, VitalFit gửi một email báo cho bạn qua Brevo.<br>Trạng thái: <b>${ok ? 'Đang bật' : 'Chưa bật (điền đủ 3 ô bên dưới)'}</b></p>
        <form id="notifyForm" class="form" style="grid-template-columns:1fr;padding:0">
          <label>Khóa API của Brevo ${n.key ? '<small class="muted">(đã lưu, để trống nếu không đổi)</small>' : ''}<input name="key" type="password" autocomplete="off" placeholder="xkeysib-..." /></label>
          <label>Email người gửi (email bạn đã xác minh trong Brevo)<input name="sender" type="email" value="${esc(n.sender || '')}" /></label>
          <label>Email nhận thông báo<input name="email" type="email" value="${esc(n.email || '')}" /></label>
          <button class="btn btn-primary" type="submit">Lưu cài đặt</button>
        </form>
      </div>`;
  }

  root.addEventListener('submit', async (e) => {
    if (e.target.id === 'notifyForm') {
      e.preventDefault();
      const f = e.target, btn = f.querySelector('[type=submit]');
      btn.disabled = true;
      try {
        await db.rpc('admin_set_notify', { p_api_key: f.key.value.trim(), p_sender: f.sender.value.trim(), p_email: f.email.value.trim() });
        toast('Đã lưu. Thử gửi một đăng ký ở trang chủ để kiểm tra.'); await loadTab();
      } catch (err) { toast(err.message, true); btn.disabled = false; }
      return;
    }
    if (e.target.id !== 'editForm') return;
    e.preventDefault();
    const s = SECTIONS[state.tab], row = collect(e.target, s), btn = e.target.querySelector('[type=submit]');
    if (row.sale_price != null && row.sale_price >= row.price) return toast('Giá khuyến mãi phải thấp hơn giá gốc.', true);
    btn.disabled = true;
    try {
      if (state.tab === 'products') row.updated_at = new Date().toISOString();
      if (state.editing.id) await db.update(s.table, state.editing.id, row); else await db.insert(s.table, row);
      toast('Đã lưu.'); state.editing = null; await loadTab();
    } catch (err) { toast(err.message, true); btn.disabled = false; }
  });

  document.getElementById('logout').addEventListener('click', async () => { await signOut(); renderLogin(); });
  const back = takeRecoveryFromUrl();
  if (back && back.error) renderLogin(`Đường dẫn khôi phục đã hết hạn hoặc không hợp lệ (${back.error}). Gửi lại email nhé.`);
  else if (back && back.recovery) renderNewPassword();
  else start();
})();
