export function renderWebUiHtml(requiresAuth: boolean, authenticated: boolean, projectLabel: string): string {
  const safeLabel = projectLabel.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  if (requiresAuth && !authenticated) {
    return `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Đăng nhập · Quản lý Bot Zalo-TG</title>
  <style>
    :root { color-scheme: dark; --bg:#0b1020; --card:#131b31; --border:#263252; --text:#eef2ff; --muted:#94a3b8; --accent:#38bdf8; --danger:#f87171; }
    * { box-sizing:border-box; }
    body { margin:0; min-height:100vh; display:flex; align-items:center; justify-content:center; padding:16px; background:radial-gradient(circle at top,#172554 0%,var(--bg) 60%); color:var(--text); font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif; }
    .card { width:100%; max-width:380px; background:var(--card); border:1px solid var(--border); border-radius:16px; padding:28px; box-shadow:0 20px 50px rgba(0,0,0,.45); }
    h1 { margin:0 0 6px; font-size:20px; }
    .sub { color:var(--muted); font-size:13px; margin-bottom:20px; word-break:break-all; }
    label { display:block; font-size:13px; color:var(--muted); margin-bottom:6px; }
    input { width:100%; padding:11px 12px; border-radius:10px; border:1px solid var(--border); background:#0a1022; color:var(--text); font-size:15px; outline:none; }
    input:focus { border-color:var(--accent); }
    button { width:100%; margin-top:14px; padding:11px; border:0; border-radius:10px; background:var(--accent); color:#071324; font-weight:700; font-size:15px; cursor:pointer; }
    button:disabled { opacity:.6; cursor:wait; }
    .err { margin-top:12px; color:var(--danger); font-size:13px; min-height:18px; }
  </style>
</head>
<body>
  <form class="card" id="loginForm">
    <h1>Zalo ↔ Telegram Bot</h1>
    <div class="sub">${safeLabel}</div>
    <label for="pw">Mật khẩu quản trị (WEB_UI_PASSWORD trong .env)</label>
    <input id="pw" type="password" autocomplete="current-password" placeholder="Nhập mật khẩu..." required autofocus />
    <button id="btn" type="submit">Đăng nhập</button>
    <div class="err" id="err"></div>
  </form>
  <script>
    const form = document.getElementById('loginForm');
    const err = document.getElementById('err');
    const btn = document.getElementById('btn');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      err.textContent = '';
      btn.disabled = true;
      try {
        const res = await fetch('/api/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ password: document.getElementById('pw').value })
        });
        const data = await res.json();
        if (!res.ok) {
          err.textContent = data.error || 'Sai mật khẩu';
          btn.disabled = false;
          return;
        }
        location.reload();
      } catch {
        err.textContent = 'Không kết nối được server';
        btn.disabled = false;
      }
    });
  </script>
</body>
</html>`;
  }

  return `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Quản lý Bot · ${safeLabel}</title>
  <style>
    :root {
      color-scheme: dark;
      --bg:#090e1a; --card:#11192d; --card2:#0c1324; --border:#23304e;
      --text:#eef2ff; --muted:#94a3b8; --green:#22c55e; --red:#ef4444;
      --yellow:#eab308; --blue:#38bdf8; --purple:#a78bfa;
    }
    * { box-sizing:border-box; }
    body { margin:0; background:var(--bg); color:var(--text); font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif; }
    .wrap { max-width:1180px; margin:0 auto; padding:18px; display:flex; flex-direction:column; gap:14px; }
    .top { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:12px; background:var(--card); border:1px solid var(--border); border-radius:14px; padding:16px 18px; }
    .title h1 { margin:0; font-size:19px; display:flex; align-items:center; gap:10px; flex-wrap:wrap; }
    .path { font-size:12px; color:var(--muted); margin-top:4px; font-family:ui-monospace,Consolas,monospace; }
    .badge { display:inline-flex; align-items:center; gap:6px; padding:4px 10px; border-radius:999px; font-size:12px; font-weight:700; text-transform:uppercase; letter-spacing:.03em; }
    .b-running,.b-online { background:rgba(34,197,94,.16); color:#4ade80; border:1px solid rgba(34,197,94,.35); }
    .b-stopped,.b-offline { background:rgba(148,163,184,.14); color:#cbd5e1; border:1px solid rgba(148,163,184,.3); }
    .b-starting,.b-restarting,.b-connecting,.b-reconnecting,.b-stopping { background:rgba(234,179,8,.16); color:#facc15; border:1px solid rgba(234,179,8,.35); }
    .b-crashed,.b-error { background:rgba(239,68,68,.16); color:#f87171; border:1px solid rgba(239,68,68,.35); }
    .actions { display:flex; flex-wrap:wrap; gap:8px; align-items:center; }
    button { border:1px solid var(--border); background:#1a2540; color:var(--text); padding:8px 13px; border-radius:10px; font-size:13px; font-weight:600; cursor:pointer; transition:.15s; }
    button:hover:not(:disabled) { filter:brightness(1.15); }
    button:disabled { opacity:.45; cursor:not-allowed; }
    .btn-sm { padding:6px 10px; font-size:12px; border-radius:8px; }
    .btn-start { background:#15803d; border-color:#22c55e; }
    .btn-stop { background:#991b1b; border-color:#ef4444; }
    .btn-restart { background:#0369a1; border-color:#38bdf8; }
    .btn-warn { background:#78350f; border-color:#f59e0b; }
    .btn-danger-sm { background:rgba(153,27,27,.45); border-color:rgba(239,68,68,.45); color:#fca5a5; padding:5px 9px; font-size:12px; }
    .grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(250px,1fr)); gap:12px; }
    .card { background:var(--card); border:1px solid var(--border); border-radius:14px; padding:15px 16px; }
    .card h2 { margin:0 0 10px; font-size:13px; color:var(--muted); text-transform:uppercase; letter-spacing:.05em; }
    .kv { display:flex; justify-content:space-between; gap:8px; padding:5px 0; border-bottom:1px solid rgba(255,255,255,.05); font-size:13px; }
    .kv:last-child { border-bottom:0; }
    .kv .k { color:var(--muted); }
    .kv .v { font-weight:600; text-align:right; word-break:break-all; }
    .pair-box { margin-top:10px; padding:10px 12px; border-radius:10px; background:rgba(56,189,248,.12); border:1px solid rgba(56,189,248,.35); font-size:13px; display:none; }
    .pair-code { font-size:20px; font-weight:800; letter-spacing:2px; color:#7dd3fc; margin-top:4px; font-family:ui-monospace,Consolas,monospace; }

    /* Modules Card */
    .mod-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(300px,1fr)); gap:12px; }
    .mod-box { background:var(--card2); border:1px solid var(--border); border-radius:12px; padding:14px; display:flex; flex-direction:column; gap:10px; }
    .mod-head { display:flex; align-items:center; justify-content:space-between; gap:10px; }
    .mod-title { font-weight:700; font-size:14.5px; display:flex; align-items:center; gap:8px; }
    .mod-desc { font-size:12.5px; color:var(--muted); line-height:1.45; }
    .switch { position:relative; display:inline-block; width:46px; height:25px; flex-shrink:0; }
    .switch input { opacity:0; width:0; height:0; }
    .slider { position:absolute; cursor:pointer; inset:0; background:#273452; border:1px solid var(--border); transition:.2s; border-radius:999px; }
    .slider:before { position:absolute; content:""; height:17px; width:17px; left:3px; bottom:3px; background:#cbd5e1; transition:.2s; border-radius:50%; }
    .switch input:checked + .slider { background:#15803d; border-color:#22c55e; }
    .switch input:checked + .slider:before { transform:translateX(21px); background:#fff; }
    .inline-row { display:flex; flex-wrap:wrap; gap:8px; align-items:center; }
    input[type=text], input[type=number], select, textarea {
      padding:8px 10px; border-radius:8px; border:1px solid var(--border);
      background:#070c18; color:var(--text); font-size:13px; outline:none; font-family:inherit;
    }
    input[type=text]:focus, input[type=number]:focus, select:focus, textarea:focus { border-color:var(--blue); }

    /* Order Rules Section */
    details.rules-panel { background:var(--card); border:1px solid var(--border); border-radius:14px; overflow:hidden; }
    details.rules-panel > summary {
      list-style:none; cursor:pointer; padding:15px 18px; display:flex; flex-wrap:wrap;
      align-items:center; justify-content:space-between; gap:10px; font-weight:700; font-size:15px; user-select:none;
    }
    details.rules-panel > summary::-webkit-details-marker { display:none; }
    .rules-body { padding:0 18px 18px; border-top:1px solid var(--border); display:flex; flex-direction:column; gap:14px; }
    .tabs { display:flex; gap:8px; margin-top:14px; flex-wrap:wrap; }
    .tab-btn { background:var(--card2); border:1px solid var(--border); color:var(--muted); padding:8px 14px; border-radius:9px; font-size:13px; font-weight:600; }
    .tab-btn.active { background:#0369a1; border-color:#38bdf8; color:#fff; }
    .form-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(240px,1fr)); gap:12px; }
    .f-group { display:flex; flex-direction:column; gap:5px; }
    .f-group label { font-size:12px; color:var(--muted); font-weight:600; }
    .f-group .hint { font-size:11.5px; color:#64748b; }
    .sub-sec { background:var(--card2); border:1px solid var(--border); border-radius:12px; padding:13px; display:flex; flex-direction:column; gap:10px; }
    .sub-head { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:8px; }
    .sub-head h3 { margin:0; font-size:13.5px; color:#e2e8f0; }
    .tbl-wrap { overflow-x:auto; }
    table.rtbl { width:100%; border-collapse:collapse; font-size:12.5px; min-width:560px; }
    table.rtbl th { text-align:left; color:var(--muted); font-weight:600; padding:6px 6px; border-bottom:1px solid var(--border); }
    table.rtbl td { padding:5px 6px; border-bottom:1px solid rgba(255,255,255,.04); vertical-align:middle; }
    table.rtbl input[type=text], table.rtbl select { width:100%; padding:6px 8px; font-size:12.5px; }
    .mono { font-family:ui-monospace,Cascadia Code,Consolas,monospace; }
    .err-box { background:rgba(239,68,68,.12); border:1px solid rgba(239,68,68,.4); color:#fca5a5; padding:10px 13px; border-radius:10px; font-size:12.5px; white-space:pre-wrap; display:none; }
    .preview-box { background:#060a15; border:1px solid var(--border); border-radius:10px; padding:12px; font-size:12.5px; display:none; overflow-x:auto; }
    table.ptbl { width:100%; border-collapse:collapse; font-size:12px; }
    table.ptbl th, table.ptbl td { border:1px solid #1e293b; padding:6px 8px; text-align:left; }
    table.ptbl th { background:#0f172a; color:#93c5fd; }

    .log-card { background:var(--card); border:1px solid var(--border); border-radius:14px; padding:14px 16px; display:flex; flex-direction:column; gap:10px; }
    .log-head { display:flex; flex-wrap:wrap; gap:8px; align-items:center; justify-content:space-between; }
    .log-tools { display:flex; flex-wrap:wrap; gap:8px; align-items:center; }
    .log-tools input[type=text] { width:200px; }
    .log-box { background:#060913; border:1px solid var(--border); border-radius:10px; padding:10px 12px; height:400px; overflow:auto; font-family:ui-monospace,Cascadia Code,Consolas,monospace; font-size:12.5px; line-height:1.48; }
    .log-line { white-space:pre-wrap; word-break:break-word; padding:1px 0; }
    .log-line .t { color:#64748b; margin-right:6px; }
    .log-stderr { color:#fca5a5; }
    .log-system { color:#7dd3fc; }
    label.chk { display:inline-flex; align-items:center; gap:6px; font-size:13px; color:var(--muted); cursor:pointer; user-select:none; }
    .toast { position:fixed; bottom:18px; right:18px; background:#1e293b; border:1px solid var(--border); padding:10px 14px; border-radius:10px; font-size:13px; box-shadow:0 10px 30px rgba(0,0,0,.45); display:none; z-index:99; max-width:360px; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="top">
      <div class="title">
        <h1>Zalo ↔ Telegram Bot <span id="botBadge" class="badge b-stopped">...</span></h1>
        <div class="path" id="projPath">${safeLabel}</div>
      </div>
      <div class="actions">
        <button class="btn-start" id="btnStart">▶ Bật Bot</button>
        <button class="btn-stop" id="btnStop">⏹ Tắt Bot</button>
        <button class="btn-restart" id="btnRestart">🔄 Khởi động lại</button>
        <label class="chk"><input type="checkbox" id="chkAuto" /> Tự chạy lại khi lỗi</label>
        ${requiresAuth ? '<button id="btnLogout">Đăng xuất</button>' : ''}
      </div>
    </div>

    <div class="grid">
      <div class="card">
        <h2>Tiến trình Bot</h2>
        <div class="kv"><span class="k">Trạng thái</span><span class="v" id="stStatus">-</span></div>
        <div class="kv"><span class="k">PID</span><span class="v" id="stPid">-</span></div>
        <div class="kv"><span class="k">Thời gian chạy</span><span class="v" id="stUptime">-</span></div>
        <div class="kv"><span class="k">Tự restart</span><span class="v" id="stRestarts">0</span></div>
        <div class="kv"><span class="k">Lần thoát cuối</span><span class="v" id="stExit">-</span></div>
        <div class="kv"><span class="k">Link từ xa</span><span class="v" id="stTunnel">-</span></div>
      </div>

      <div class="card">
        <h2>Kết nối dịch vụ</h2>
        <div class="kv"><span class="k">Telegram</span><span class="v" id="svTg">-</span></div>
        <div class="kv"><span class="k">Zalo</span><span class="v" id="svZalo">-</span></div>
        <div class="kv"><span class="k">Đơn hàng → Excel</span><span class="v" id="svOrders">-</span></div>
        <div class="kv"><span class="k">WhatsApp</span><span class="v" id="svWa">-</span></div>
        <div class="kv"><span class="k">Thư mục data</span><span class="v" id="stData">-</span></div>
      </div>

      <div class="card">
        <h2>Phiên WhatsApp & Zalo</h2>
        <div class="kv"><span class="k">WhatsApp</span><span class="v" id="waEnabled">-</span></div>
        <div class="kv"><span class="k">Số điện thoại</span><span class="v" id="waPhone">-</span></div>
        <div class="kv"><span class="k">Thiết bị ghép cặp</span><span class="v" id="waMe">-</span></div>
        <div class="kv"><span class="k">Zalo credentials</span><span class="v" id="zaloCreds">-</span></div>
        <div class="pair-box" id="pairBox">
          <div>Mã ghép cặp WhatsApp mới:</div>
          <div class="pair-code" id="pairCode"></div>
        </div>
        <div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap;">
          <button class="btn-warn" id="btnResetWa" title="Chỉ dùng khi cần ghép cặp lại WhatsApp">Xoá phiên WhatsApp</button>
        </div>
      </div>
    </div>

    <!-- Quản lý Tính năng (Modules) -->
    <div class="card">
      <h2>🧩 Quản lý Tính năng (Modules độc lập — Bật/Tắt không cần tắt Bot)</h2>
      <div class="mod-grid">
        <div class="mod-box">
          <div class="mod-head">
            <div class="mod-title">📦 Thu thập Đơn hàng → Excel</div>
            <label class="switch" title="Bật/Tắt tự động thu thập đơn hàng">
              <input type="checkbox" id="swOrders" />
              <span class="slider"></span>
            </label>
          </div>
          <div class="mod-desc">Tự động nhận diện tin báo đơn, lệnh reply huỷ/chốt và tin thu hồi từ nhóm chat để ghi Excel & xem báo cáo <code>/order</code>.</div>
          <div class="inline-row" style="justify-content:space-between;margin-top:2px;">
            <label class="chk"><input type="checkbox" id="chkOrderAdminOnly" /> Chỉ Admin mới gõ được <code>/order</code></label>
            <button class="btn-sm" id="btnOpenRules">📋 Sửa Form & Quy tắc Đơn</button>
          </div>
          <div class="inline-row" style="margin-top:6px;">
            <input type="text" id="inpOrderViewers" placeholder="Cấp toàn quyền /order & tải Excel: nhập ID hoặc @username (vd: 123456789, @ketoan hoặc *)" style="flex:1;min-width:0;" />
            <button class="btn-sm" id="btnSaveOrderViewers">💾 Lưu quyền</button>
          </div>


        </div>

        <div class="mod-box">
          <div class="mod-head">
            <div class="mod-title">💬 Kết nối WhatsApp (Đọc đơn)</div>
            <label class="switch" title="Bật/Tắt kết nối phụ WhatsApp">
              <input type="checkbox" id="swWhatsapp" />
              <span class="slider"></span>
            </label>
          </div>
          <div class="mod-desc">Liên kết số WhatsApp phụ ở chế độ chỉ đọc để gom đơn hàng từ nhóm WhatsApp về chung bảng Excel (tắt hoàn toàn nếu không dùng).</div>
          <div class="inline-row">
            <input type="text" id="inpWaPhone" placeholder="SĐT ghép cặp (vd: 84901234567)" style="flex:1;min-width:170px;" />
            <button class="btn-sm" id="btnSaveWaPhone">💾 Lưu SĐT</button>
          </div>


        </div>
      </div>
    </div>

    <!-- Cấu hình Form & Quy tắc Đơn hàng -->
    <details class="rules-panel" id="rulesPanel">
      <summary>
        <span>📋 Cấu hình Form &amp; Quy tắc Đơn hàng (<span id="rulesSummaryBadge" style="color:#38bdf8;font-weight:600;">đang tải…</span>)</span>
        <span style="font-size:12px;color:var(--muted);">Bấm để đóng / mở · Áp dụng tức thì không cần khởi động lại Bot</span>
      </summary>
      <div class="rules-body">
        <div class="tabs">
          <button type="button" class="tab-btn active" id="tabBtnVisual">🛠 Chế độ Trực quan (Form)</button>
          <button type="button" class="tab-btn" id="tabBtnJson">{ } Chế độ JSON nâng cao</button>
        </div>

        <div id="rulesErrors" class="err-box"></div>

        <!-- Tab 1: Visual Form -->
        <div id="paneVisual" style="display:flex;flex-direction:column;gap:14px;">
          <div class="sub-sec">
            <div class="sub-head"><h3>1. Nhận diện tin báo đơn &amp; Trạng thái</h3></div>
            <div class="form-grid">
              <div class="f-group">
                <label>Từ khoá mở đầu tin báo đơn (phân cách bằng dấu phẩy)</label>
                <input type="text" id="rfKeywords" placeholder="xuất kho, báo đơn" />
                <span class="hint">Không phân biệt hoa/thường hay dấu tiếng Việt.</span>
              </div>
              <div class="f-group">
                <label>Độ sai chính tả cho phép (0–3 ký tự)</label>
                <select id="rfTolerance">
                  <option value="0">0 — Khớp chính xác</option>
                  <option value="1">1 — Sai tối đa 1 chữ</option>
                  <option value="2">2 — Sai tối đa 2 chữ (Khuyên dùng)</option>
                  <option value="3">3 — Sai tối đa 3 chữ</option>
                </select>
              </div>
              <div class="f-group">
                <label>Từ loại trừ (có chữ này ở đầu tin sẽ KHÔNG tính là đơn)</label>
                <input type="text" id="rfExclude" placeholder="khẩu" />
              </div>
              <div class="f-group">
                <label>Trạng thái mặc định của đơn mới</label>
                <input type="text" id="rfDefaultStatus" placeholder="Mới" />
              </div>
              <div class="f-group">
                <label>Trạng thái KHÔNG cộng vào tổng /order</label>
                <input type="text" id="rfExcludeTotals" placeholder="Đã huỷ" />
              </div>
              <div class="f-group">
                <label>Dòng bỏ qua không tính là mặt hàng (phân cách dấu phẩy)</label>
                <input type="text" id="rfSkipLines" placeholder="bsx, bks, biển số, xe, lệnh, tài xế, sđt, ghi chú" />
              </div>
            </div>
            <details style="margin-top:4px;">
              <summary style="cursor:pointer;font-size:12px;color:var(--muted);">⚙️ Biểu thức nâng cao cho Mã kho &amp; Mẫu dòng mặt hàng (tuỳ chọn — bỏ trống để dùng mặc định)</summary>
              <div class="form-grid" style="margin-top:10px;">
                <div class="f-group">
                  <label>Regex Mã kho trên dòng đầu (warehousePattern)</label>
                  <input type="text" class="mono" id="rfWarehousePattern" placeholder="Mặc định: tự bắt chữ+số như AV2, KHO1" />
                </div>
                <div class="f-group">
                  <label>Regex Dòng mặt hàng (itemPattern — dùng nhóm ?&lt;name&gt; ?&lt;spec&gt; ?&lt;qty&gt; ?&lt;price&gt;)</label>
                  <input type="text" class="mono" id="rfItemPattern" placeholder="Mặc định: tên hàng (quy cách) x số lượng x đơn giá" />
                </div>
              </div>
            </details>
          </div>

          <div class="sub-sec">
            <div class="sub-head">
              <h3>2. Trường dữ liệu riêng bóc bằng Regex (fields)</h3>
              <div class="inline-row">
                <button type="button" class="btn-sm" id="btnPresetPlate">+ Mẫu trường Biển số xe</button>
                <button type="button" class="btn-sm" id="btnAddField">+ Thêm trường Regex</button>
              </div>
            </div>
            <div class="hint" style="font-size:12px;color:var(--muted);">Khai báo trường tại đây (vd: <code>bienSo</code>) rồi chọn nguồn <code>field.bienSo</code> ở bảng Cột Excel bên dưới.</div>
            <div class="tbl-wrap">
              <table class="rtbl">
                <thead>
                  <tr>
                    <th style="width:150px;">Tên mã (không dấu)</th>
                    <th style="width:145px;">Phạm vi tìm</th>
                    <th>Biểu thức chính quy (Regex)</th>
                    <th style="width:125px;">Biến đổi chữ</th>
                    <th style="width:60px;"></th>
                  </tr>
                </thead>
                <tbody id="tbFields"></tbody>
              </table>
            </div>
          </div>

          <div class="sub-sec">
            <div class="sub-head">
              <h3>3. Các cột ghi vào file Excel (columns)</h3>
              <button type="button" class="btn-sm" id="btnAddColumn">+ Thêm cột Excel</button>
            </div>
            <div class="hint" style="font-size:12px;color:var(--muted);">Lưu ý: Giữ nguyên cột có nguồn <code>rowId</code> và <code>status</code> để Bot tìm đúng dòng khi khách thu hồi hoặc reply huỷ/chốt đơn.</div>
            <div class="tbl-wrap">
              <table class="rtbl">
                <thead>
                  <tr>
                    <th style="width:90px;">Cột Excel</th>
                    <th>Tiêu đề cột</th>
                    <th style="width:230px;">Nguồn dữ liệu</th>
                    <th style="width:75px;">Ẩn cột</th>
                    <th style="width:60px;"></th>
                  </tr>
                </thead>
                <tbody id="tbColumns"></tbody>
              </table>
            </div>
          </div>

          <div class="sub-sec">
            <div class="sub-head">
              <h3>4. Hành động khi Reply vào tin đơn hàng (Huỷ / Chốt / Giao…)</h3>
              <button type="button" class="btn-sm" id="btnAddAction">+ Thêm hành động Reply</button>
            </div>
            <div class="tbl-wrap">
              <table class="rtbl">
                <thead>
                  <tr>
                    <th style="width:110px;">Tên mã</th>
                    <th>Từ khoá khi khách/admin Reply (phân cách phẩy)</th>
                    <th style="width:140px;">Đổi sang Trạng thái</th>
                    <th style="width:165px;">Phản hồi</th>
                    <th style="width:150px;">Nhóm nhận (ID)</th>
                    <th style="width:55px;"></th>
                  </tr>
                </thead>
                <tbody id="tbActions"></tbody>
              </table>
            </div>
          </div>

          <div class="sub-sec" id="secAiAutoReply">
            <div class="sub-head">
              <h3>5. AI Auto-Reply (Multi-AI: Gemini / OpenAI / Groq / OpenRouter / Custom)</h3>
              <div style="display:flex;gap:8px;align-items:center;">
                <button type="button" class="btn-sm" id="btnAddAiProfile">+ Thêm API Key</button>
                <button type="button" class="btn-sm" id="btnSaveAi" style="background:#2563eb;color:#fff;">Lưu cấu hình AI</button>
              </div>
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:14px;align-items:center;margin-bottom:10px;font-size:13px;">
              <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
                <input type="checkbox" id="aiEnabled" /> <b>Bật AI Auto-Reply</b>
              </label>
              <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
                <input type="checkbox" id="aiAutoFallback" /> Tự chuyển key dự phòng khi hết quota (429)
              </label>
              <label>Cooldown (giây): <input type="number" id="aiCooldown" min="1" max="300" style="width:65px;" /></label>
              <span id="aiSaveStatus" style="color:#4ade80;font-size:12.5px;"></span>
            </div>
            <div class="tbl-wrap" style="margin-bottom:10px;">
              <table class="rtbl">
                <thead>
                  <tr>
                    <th style="width:70px;">Dùng</th>
                    <th style="width:130px;">Tên</th>
                    <th style="width:110px;">Provider</th>
                    <th style="width:160px;">Model</th>
                    <th>API Key</th>
                    <th style="width:170px;">Base URL (nếu Custom)</th>
                    <th style="width:115px;"></th>
                  </tr>
                </thead>
                <tbody id="tbAiProfiles"></tbody>
              </table>
            </div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;font-size:12.5px;">
              <div>
                <div style="margin-bottom:4px;font-weight:600;">System Prompt (Vai trò & phong cách trả lời)</div>
                <textarea id="aiSystemPrompt" rows="3" style="width:100%;"></textarea>
              </div>
              <div style="display:flex;flex-direction:column;gap:6px;">
                <div style="display:flex;gap:12px;align-items:center;">
                  <label><b>Tin nhắn cá nhân (DM):</b>
                    <select id="aiDmMode">
                      <option value="off">Tắt</option>
                      <option value="all">Tất cả DM</option>
                      <option value="strangers">Chỉ người lạ</option>
                      <option value="whitelist">Danh sách cố định</option>
                    </select>
                  </label>
                  <label><b>Nhóm (Group):</b>
                    <select id="aiGroupMode">
                      <option value="off">Tắt</option>
                      <option value="all">Tất cả Nhóm</option>
                      <option value="whitelist">Danh sách cố định</option>
                    </select>
                  </label>
                </div>
                <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
                  <input type="checkbox" id="aiOnlyMention" /> Nhóm chỉ trả lời khi được @tag / có từ khóa
                </label>
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
                  <div>
                    <div style="color:var(--muted);margin-bottom:2px;display:flex;justify-content:space-between;align-items:center;">
                      <span>DM Whitelist (mỗi dòng: <code>id:tên</code>)</span>
                      <button type="button" class="btn-sm" onclick="openThreadPicker('aiDmWhitelist', false)">📋 Chọn DM</button>
                    </div>
                    <textarea id="aiDmWhitelist" rows="2" class="mono" style="width:100%;" placeholder="123456:Anh A"></textarea>
                  </div>
                  <div>
                    <div style="color:var(--muted);margin-bottom:2px;display:flex;justify-content:space-between;align-items:center;">
                      <span>Group Whitelist (mỗi dòng: <code>id:tên</code>)</span>
                      <button type="button" class="btn-sm" onclick="openThreadPicker('aiGroupWhitelist', true)">📋 Chọn Nhóm</button>
                    </div>
                    <textarea id="aiGroupWhitelist" rows="2" class="mono" style="width:100%;" placeholder="987654:Nhóm A2"></textarea>
                  </div>
                </div>
                <div id="threadPickerModal" style="display:none;position:fixed;inset:0;background:rgba(0,0,0,0.65);z-index:9999;align-items:center;justify-content:center;">
                  <div style="background:#0f172a;border:1px solid #334155;border-radius:10px;padding:16px;width:440px;max-width:92vw;max-height:80vh;display:flex;flex-direction:column;gap:10px;">
                    <div style="display:flex;justify-content:space-between;align-items:center;">
                      <b id="threadPickerTitle">Chọn từ danh sách</b>
                      <button type="button" class="btn-sm" onclick="document.getElementById('threadPickerModal').style.display='none'">✖</button>
                    </div>
                    <div id="threadPickerList" style="overflow-y:auto;max-height:52vh;display:flex;flex-direction:column;gap:6px;"></div>
                    <div style="display:flex;justify-content:flex-end;gap:8px;">
                      <button type="button" class="btn-sm" onclick="document.getElementById('threadPickerModal').style.display='none'">Đóng</button>
                      <button type="button" class="btn-primary" id="btnApplyThreadPicker">✅ Thêm vào danh sách</button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- Tab 2: Raw JSON -->
        <div id="paneJson" style="display:none;flex-direction:column;gap:8px;">
          <div style="font-size:12.5px;color:var(--muted);">Chỉnh sửa trực tiếp nội dung <code>data/order-rules.json</code> (hệ thống tự động kiểm tra lỗi cú pháp và sao lưu bản cũ trước khi lưu):</div>
          <textarea id="rawRulesJson" class="mono" style="width:100%;height:380px;line-height:1.45;"></textarea>
        </div>

        <!-- Nút Lưu / Khôi phục -->
        <div class="inline-row" style="justify-content:space-between;padding-top:4px;border-top:1px solid var(--border);">
          <div class="inline-row">
            <button type="button" class="btn-start" id="btnSaveRules">💾 Lưu &amp; Áp dụng quy tắc</button>
            <button type="button" id="btnReloadRules">🔄 Tải lại</button>
          </div>
          <button type="button" class="btn-warn" id="btnResetRules">♻️ Khôi phục mặc định</button>
        </div>

        <!-- Hộp Test thử tin nhắn mẫu -->
        <div class="sub-sec">
          <div class="sub-head">
            <h3>🧪 Test thử bóc tách tin nhắn mẫu (không ghi vào Excel thật)</h3>
            <button type="button" class="btn-restart btn-sm" id="btnTestParse">🧪 Thử bóc tách ngay</button>
          </div>
          <div class="form-grid">
            <div class="f-group" style="grid-column:1 / -1;">
              <label>Nội dung tin nhắn mẫu cần thử với quy tắc đang mở ở trên</label>
              <textarea id="testMsgInput" rows="4">Xuất kho av2-12.11
Sản phẩm mẫu A (10kg/th) x 10th x 17.5
Bsx: 29A 12345 (Công ty ABC)</textarea>
            </div>
            <div class="f-group">
              <label>Tên nhóm giả lập</label>
              <input type="text" id="testGroupInput" value="NHOM-01 - KH01 - Công Ty ABC" />
            </div>
            <div class="f-group">
              <label>Người gửi giả lập</label>
              <input type="text" id="testSenderInput" value="Nhân Viên Kho" />
            </div>
          </div>
          <div id="testPreviewBox" class="preview-box"></div>
        </div>
      </div>
    </details>

    <div class="log-card">
      <div class="log-head">
        <div style="font-weight:700;font-size:14px;">Console Log trực tiếp</div>
        <div class="log-tools">
          <input type="text" id="logFilter" placeholder="Lọc log (vd: WhatsApp, Zalo)..." />
          <label class="chk"><input type="checkbox" id="chkScroll" checked /> Tự cuộn</label>
          <button id="btnClearLog">Xoá log</button>
        </div>
      </div>
      <div class="log-box" id="logBox"></div>
    </div>
  </div>
  <div class="toast" id="toast"></div>

  <script>
    const $ = (id) => document.getElementById(id);
    const allLogs = [];
    let currentState = null;
    let builtinSources = [
      'date', 'groupName', 'orderName', 'spec', 'qty', 'price',
      'buyer', 'sender', 'warehouse', 'status', 'rowId', 'source'
    ];
    const sourceLabels = {
      date: 'date (Ngày báo đơn)',
      groupName: 'groupName (Tên nhóm)',
      orderName: 'orderName (Tên mặt hàng)',
      spec: 'spec (Quy cách)',
      qty: 'qty (Số lượng)',
      price: 'price (Đơn giá)',
      buyer: 'buyer (Người mua từ tên nhóm)',
      sender: 'sender (Người gửi tin)',
      warehouse: 'warehouse (Mã kho)',
      status: 'status (Trạng thái đơn)',
      rowId: 'rowId (Mã dòng hệ thống)',
      source: 'source (Nguồn Zalo/WhatsApp)'
    };
    let activeRulesTab = 'visual';

    function esc(s) {
      return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    function showToast(msg) {
      const t = $('toast');
      t.textContent = msg;
      t.style.display = 'block';
      clearTimeout(showToast._t);
      showToast._t = setTimeout(() => { t.style.display = 'none'; }, 3800);
    }

    function fmtUptime(sec) {
      if (!sec) return '-';
      const d = Math.floor(sec / 86400);
      const h = Math.floor((sec % 86400) / 3600);
      const m = Math.floor((sec % 3600) / 60);
      const s = sec % 60;
      const hms = [h, m, s].map(n => String(n).padStart(2, '0')).join(':');
      return d > 0 ? d + 'd ' + hms : hms;
    }

    function svcHtml(info) {
      if (!info) return '-';
      const map = {
        online: ['b-online', 'Đang kết nối'],
        connecting: ['b-connecting', 'Đang nối…'],
        reconnecting: ['b-reconnecting', 'Đang nối lại…'],
        error: ['b-error', 'Lỗi'],
        offline: ['b-offline', 'Ngắt'],
      };
      const pair = map[info.status] || ['b-offline', info.status];
      const detail = info.detail ? ' (' + info.detail.replace(/</g, '&lt;') + ')' : '';
      return '<span class="badge ' + pair[0] + '">' + pair[1] + '</span>' + detail;
    }

    function renderState(st) {
      currentState = st;
      const badgeMap = {
        running: ['b-running', 'Đang chạy'],
        starting: ['b-starting', 'Đang bật…'],
        stopping: ['b-stopping', 'Đang tắt…'],
        restarting: ['b-restarting', 'Đang restart…'],
        stopped: ['b-stopped', 'Đã tắt'],
        crashed: ['b-crashed', 'Lỗi dừng'],
      };
      const b = badgeMap[st.status] || ['b-stopped', st.status];
      $('botBadge').className = 'badge ' + b[0];
      $('botBadge').textContent = b[1];

      $('projPath').textContent = st.projectRoot;
      $('stStatus').textContent = b[1];
      $('stPid').textContent = st.pid ?? '-';
      $('stUptime').textContent = fmtUptime(st.uptimeSec);
      $('stRestarts').textContent = String(st.restartCount);
      $('stExit').textContent = st.lastExit
        ? ('code=' + st.lastExit.code + ' lúc ' + new Date(st.lastExit.at).toLocaleTimeString('vi-VN'))
        : '-';
      $('stTunnel').innerHTML = st.tunnelUrl
        ? ('<a href="' + st.tunnelUrl.replace(/"/g, '') + '" target="_blank" style="color:#38bdf8;text-decoration:none;">' + st.tunnelUrl.replace(/</g, '&lt;') + '</a>')
        : 'Đang cấp / tắt';
      $('stData').textContent = st.dataDir;

      const ordOn = st.features ? Boolean(st.features.orders?.enabled) : (st.ordersEnabled !== false);
      $('svTg').innerHTML = svcHtml(st.services?.telegram);
      $('svZalo').innerHTML = svcHtml(st.services?.zalo);
      $('svOrders').innerHTML = ordOn
        ? '<span class="badge b-online">Đang bật</span>'
        : '<span class="badge b-offline">Đã tắt</span>';
      $('svWa').innerHTML = st.whatsappEnabled
        ? svcHtml(st.services?.whatsapp)
        : '<span class="badge b-offline">Đã tắt</span>';

      $('waEnabled').textContent = st.whatsappEnabled ? 'Đang bật' : 'Đang tắt';
      $('waPhone').textContent = st.whatsappPhone || '-';
      $('waMe').textContent = !st.whatsappEnabled
        ? '-'
        : (st.whatsappRegistered ? (st.whatsappMeId || 'Đã ghép cặp') : 'Chưa ghép cặp');
      $('zaloCreds').textContent = st.zaloLoggedIn ? 'Đã có credentials.json' : 'Chưa đăng nhập';
      $('btnResetWa').style.display = (st.whatsappEnabled || st.whatsappRegistered) ? '' : 'none';

      if (st.waPairingCode) {
        $('pairBox').style.display = 'block';
        $('pairCode').textContent = st.waPairingCode;
      } else {
        $('pairBox').style.display = 'none';
      }

      // Đồng bộ công tắc Modules
      $('swOrders').checked = ordOn;
      $('chkOrderAdminOnly').checked = Boolean(st.features?.orders?.adminOnly);
      $('swWhatsapp').checked = Boolean(st.whatsappEnabled);
      if (document.activeElement !== $('inpWaPhone')) {
        $('inpWaPhone').value = st.whatsappPhone || '';
      }

      $('chkAuto').checked = Boolean(st.autoRestart);
      const isStopped = st.status === 'stopped' || st.status === 'crashed';
      const isBusy = st.status === 'stopping' || st.status === 'starting';
      $('btnStart').disabled = !isStopped;
      $('btnStop').disabled = isStopped || st.status === 'stopping';
      $('btnRestart').disabled = isBusy;
      $('btnResetWa').disabled = !(isStopped || !st.whatsappEnabled);
    }

    function appendLogDom(entry) {
      const filter = $('logFilter').value.trim().toLowerCase();
      if (filter && !entry.line.toLowerCase().includes(filter)) return;
      const box = $('logBox');
      const div = document.createElement('div');
      div.className = 'log-line' + (entry.stream === 'stderr' ? ' log-stderr' : entry.stream === 'system' ? ' log-system' : '');
      const t = document.createElement('span');
      t.className = 't';
      t.textContent = '[' + entry.at + ']';
      div.appendChild(t);
      div.appendChild(document.createTextNode(entry.line));
      box.appendChild(div);
      while (box.children.length > 500) box.removeChild(box.firstChild);
      if ($('chkScroll').checked) box.scrollTop = box.scrollHeight;
    }

    function rerenderLogs() {
      const box = $('logBox');
      box.innerHTML = '';
      for (const item of allLogs) appendLogDom(item);
    }

    async function postApi(url, body) {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (res.status === 401) { location.reload(); return null; }
      const data = await res.json().catch(() => ({}));
      data._httpOk = res.ok;
      return data;
    }

    /* ───────────── Quản lý Tính năng (Modules) ───────────── */
    async function saveFeaturesPatch(patch, msg) {
      const r = await postApi('/api/features', patch);
      if (r && r.ok) {
        if (r.state) renderState(r.state);
        showToast(msg || 'Đã cập nhật tính năng');
      } else {
        showToast((r && r.error) || 'Không lưu được cấu hình tính năng');
      }
    }

    $('swOrders').onchange = () => {
      const on = $('swOrders').checked;
      saveFeaturesPatch({ orders: { enabled: on } }, on ? '🟢 Đã BẬT Thu thập Đơn hàng' : '⚪ Đã TẮT Thu thập Đơn hàng');
    };
    $('chkOrderAdminOnly').onchange = () => {
      const adm = $('chkOrderAdminOnly').checked;
      saveFeaturesPatch({ orders: { adminOnly: adm } }, adm ? '🔒 Chỉ Admin mới dùng được /order' : '👥 Cả nhóm dùng được /order');
    };
    window.openThreadPicker = async function(targetId, isGroup) {
      const modal = document.getElementById('threadPickerModal');
      const listEl = document.getElementById('threadPickerList');
      const titleEl = document.getElementById('threadPickerTitle');
      titleEl.textContent = isGroup ? '📋 Chọn Nhóm (Group)' : '📋 Chọn Tin nhắn cá nhân (DM)';
      listEl.innerHTML = '<div style="color:var(--muted);">Đang tải danh sách...</div>';
      modal.style.display = 'flex';
      try {
        const res = await fetch('/api/threads');
        const data = await res.json();
        const items = (data.threads || []).filter((t) => Boolean(t.isGroup) === Boolean(isGroup));
        if (!items.length) {
          listEl.innerHTML = '<div style="color:var(--muted);">Chưa có dữ liệu. Hãy đợi có tin nhắn mới đến để bot tự ghi nhận.</div>';
          return;
        }
        listEl.innerHTML = items.map((t) =>
          '<label style="display:flex;align-items:center;gap:8px;padding:6px 8px;background:#1e293b;border-radius:6px;cursor:pointer;">' +
            '<input type="checkbox" class="tp-chk" value="' + escHtml(t.id) + '" data-name="' + escHtml(t.name) + '" />' +
            '<span><b>' + escHtml(t.name) + '</b> <code style="color:var(--muted);">' + escHtml(t.id) + '</code></span>' +
          '</label>'
        ).join('');
        document.getElementById('btnApplyThreadPicker').onclick = () => {
          const ta = document.getElementById(targetId);
          const existing = ta.value.trim();
          const lines = existing ? existing.split(/\\r?\\n/) : [];
          document.querySelectorAll('#threadPickerList .tp-chk:checked').forEach((chk) => {
            const line = chk.value + ':' + (chk.getAttribute('data-name') || chk.value);
            if (!lines.some((l) => l.startsWith(chk.value + ':'))) lines.push(line);
          });
          ta.value = lines.join('\\n');
          modal.style.display = 'none';
        };
      } catch (e) {
        listEl.innerHTML = '<div style="color:#f87171;">Lỗi tải danh sách</div>';
      }
    };
    fetch('/api/order-viewers').then(res => res.json()).then(r => {
      if (r && typeof r.viewers === 'string' && $('inpOrderViewers')) $('inpOrderViewers').value = r.viewers;
    }).catch(() => {});
    $('btnSaveOrderViewers').onclick = async () => {
      const viewers = ($('inpOrderViewers').value || '').trim();
      const res = await fetch('/api/order-viewers', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ viewers }) });
      const r = await res.json().catch(() => ({}));
      if (res.ok && r && r.ok) toast('✅ Đã lưu danh sách ID được xem /order');
      else toast('❌ ' + ((r && r.error) || 'Lỗi lưu quyền'), true);
    };
    $('swWhatsapp').onchange = () => {
      const on = $('swWhatsapp').checked;
      const phone = $('inpWaPhone').value.trim();
      saveFeaturesPatch({ whatsapp: { enabled: on, phone } }, on ? '🟢 Đã BẬT kết nối WhatsApp' : '⚪ Đã TẮT kết nối WhatsApp');
    };
    $('btnSaveWaPhone').onclick = () => {
      const phone = $('inpWaPhone').value.trim();
      saveFeaturesPatch({ whatsapp: { phone } }, '💾 Đã lưu số điện thoại WhatsApp');
    };
    $('btnOpenRules').onclick = () => {
      const p = $('rulesPanel');
      p.open = true;
      p.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };

    /* ───────────── Cấu hình Form & Quy tắc Đơn hàng ───────────── */
    function splitCsv(s) {
      return String(s || '').split(/[,;\\n]+/).map(x => x.trim()).filter(Boolean);
    }

    function currentFieldNames() {
      const names = [];
      document.querySelectorAll('#tbFields tr').forEach((tr) => {
        const n = tr.querySelector('.f-name')?.value?.trim();
        if (n) names.push(n);
      });
      return names;
    }

    function buildSourceOptionsHtml(selected) {
      const opts = [];
      for (const s of builtinSources) {
        const sel = s === selected ? ' selected' : '';
        opts.push('<option value="' + esc(s) + '"' + sel + '>' + esc(sourceLabels[s] || s) + '</option>');
      }
      const fNames = currentFieldNames();
      for (const fn of fNames) {
        const val = 'field.' + fn;
        const sel = val === selected ? ' selected' : '';
        opts.push('<option value="' + esc(val) + '"' + sel + '>field.' + esc(fn) + ' (Trường Regex)</option>');
      }
      if (selected && !builtinSources.includes(selected) && !fNames.map(x => 'field.' + x).includes(selected)) {
        opts.push('<option value="' + esc(selected) + '" selected>' + esc(selected) + '</option>');
      }
      return opts.join('');
    }

    function refreshColumnSourceDropdowns() {
      document.querySelectorAll('#tbColumns select.c-source').forEach((sel) => {
        const cur = sel.value;
        sel.innerHTML = buildSourceOptionsHtml(cur);
      });
    }

    function addFieldRow(f = { name: '', scope: 'message', pattern: '', transform: '' }) {
      const tr = document.createElement('tr');
      tr.innerHTML =
        '<td><input type="text" class="f-name mono" placeholder="bienSo" value="' + esc(f.name) + '" /></td>' +
        '<td><select class="f-scope">' +
          '<option value="message"' + (f.scope === 'message' ? ' selected' : '') + '>Cả tin (message)</option>' +
          '<option value="header"' + (f.scope === 'header' ? ' selected' : '') + '>Dòng đầu (header)</option>' +
          '<option value="item"' + (f.scope === 'item' ? ' selected' : '') + '>Dòng hàng (item)</option>' +
        '</select></td>' +
        '<td><input type="text" class="f-pattern mono" placeholder="Bsx[:\\\\s]*([^\\\\n(]+)" value="' + esc(f.pattern) + '" /></td>' +
        '<td><select class="f-transform">' +
          '<option value=""' + (!f.transform ? ' selected' : '') + '>Giữ nguyên</option>' +
          '<option value="upper"' + (f.transform === 'upper' ? ' selected' : '') + '>IN HOA</option>' +
          '<option value="lower"' + (f.transform === 'lower' ? ' selected' : '') + '>chữ thường</option>' +
          '<option value="trim"' + (f.transform === 'trim' ? ' selected' : '') + '>Cắt khoảng trắng</option>' +
        '</select></td>' +
        '<td><button type="button" class="btn-danger-sm">Xoá</button></td>';
      tr.querySelector('.f-name').addEventListener('input', refreshColumnSourceDropdowns);
      tr.querySelector('button').onclick = () => { tr.remove(); refreshColumnSourceDropdowns(); };
      $('tbFields').appendChild(tr);
      refreshColumnSourceDropdowns();
    }

    function addColumnRow(c = { col: '', header: '', source: 'orderName', hidden: false }) {
      const tr = document.createElement('tr');
      tr.innerHTML =
        '<td><input type="text" class="c-col mono" placeholder="AG" value="' + esc(c.col) + '" style="text-transform:uppercase;" /></td>' +
        '<td><input type="text" class="c-header" placeholder="Tiêu đề cột" value="' + esc(c.header) + '" /></td>' +
        '<td><select class="c-source">' + buildSourceOptionsHtml(c.source) + '</select></td>' +
        '<td style="text-align:center;"><input type="checkbox" class="c-hidden"' + (c.hidden ? ' checked' : '') + ' /></td>' +
        '<td><button type="button" class="btn-danger-sm">Xoá</button></td>';
      tr.querySelector('button').onclick = () => tr.remove();
      $('tbColumns').appendChild(tr);
    }

    function addActionRow(a = { name: '', keywords: [], status: '', replyMode: 'none', targetGroupId: '' }) {
      const tr = document.createElement('tr');
      const kwStr = Array.isArray(a.keywords) ? a.keywords.join(', ') : '';
      const rm = a.replyMode || 'none';
      tr.innerHTML =
        '<td><input type="text" class="a-name mono" placeholder="giao" value="' + esc(a.name) + '" /></td>' +
        '<td><input type="text" class="a-keywords" placeholder="đã giao, giao xong" value="' + esc(kwStr) + '" /></td>' +
        '<td><input type="text" class="a-status" placeholder="Đã giao" value="' + esc(a.status) + '" /></td>' +
        '<td><select class="a-reply">' +
          '<option value="none"' + (rm === 'none' ? ' selected' : '') + '>Không gửi tin</option>' +
          '<option value="echo_strip_price"' + (rm === 'echo_strip_price' ? ' selected' : '') + '>Copy đơn & xoá giá</option>' +
          '<option value="template"' + (rm === 'template' ? ' selected' : '') + '>Mẫu tuỳ chỉnh</option>' +
        '</select></td>' +
        '<td><input type="text" class="a-target mono" placeholder="Để trống = nhóm hiện tại" value="' + esc(a.targetGroupId || '') + '" /></td>' +
        '<td><button type="button" class="btn-danger-sm">Xoá</button></td>';
      tr.querySelector('button').onclick = () => tr.remove();
      $('tbActions').appendChild(tr);
    }

    function populateRulesForm(rules, rawText) {
      $('rfKeywords').value = (rules.trigger?.keywords || []).join(', ');
      $('rfTolerance').value = String(rules.trigger?.tolerance ?? 2);
      $('rfExclude').value = (rules.trigger?.exclude || []).join(', ');
      $('rfDefaultStatus').value = rules.defaultStatus || 'Mới';
      $('rfExcludeTotals').value = (rules.excludeFromTotals || []).join(', ');
      $('rfSkipLines').value = (rules.skipLines || []).join(', ');
      $('rfWarehousePattern').value = rules.warehousePattern || '';
      $('rfItemPattern').value = rules.itemPattern || '';

      $('tbFields').innerHTML = '';
      for (const f of (rules.fields || [])) addFieldRow(f);

      $('tbColumns').innerHTML = '';
      for (const c of (rules.columns || [])) addColumnRow(c);

      $('tbActions').innerHTML = '';
      for (const a of (rules.actions || [])) addActionRow(a);

      if (typeof rawText === 'string') {
        $('rawRulesJson').value = rawText;
      }
      $('rulesSummaryBadge').textContent =
        'từ khoá: ' + (rules.trigger?.keywords || []).join(', ') + ' · ' + (rules.columns || []).length + ' cột Excel';
    }

    function collectRulesFromForm() {
      const fields = [];
      document.querySelectorAll('#tbFields tr').forEach((tr) => {
        const name = tr.querySelector('.f-name').value.trim();
        const scope = tr.querySelector('.f-scope').value;
        const pattern = tr.querySelector('.f-pattern').value.trim();
        const transform = tr.querySelector('.f-transform').value;
        if (!name && !pattern) return;
        const item = { name, scope, pattern };
        if (transform) item.transform = transform;
        fields.push(item);
      });

      const columns = [];
      document.querySelectorAll('#tbColumns tr').forEach((tr) => {
        const col = tr.querySelector('.c-col').value.trim().toUpperCase();
        const header = tr.querySelector('.c-header').value.trim();
        const source = tr.querySelector('.c-source').value;
        const hidden = tr.querySelector('.c-hidden').checked;
        if (!col && !header) return;
        const item = { col, header, source };
        if (hidden) item.hidden = true;
        columns.push(item);
      });

      const actions = [];
      document.querySelectorAll('#tbActions tr').forEach((tr) => {
        const name = tr.querySelector('.a-name').value.trim();
        const keywords = splitCsv(tr.querySelector('.a-keywords').value);
        const status = tr.querySelector('.a-status').value.trim();
        const replyMode = tr.querySelector('.a-reply')?.value || 'none';
        const targetGroupId = tr.querySelector('.a-target')?.value.trim() || '';
        if (!name && !keywords.length && !status) return;
        const item = { name, keywords, status, replyMode };
        if (targetGroupId) item.targetGroupId = targetGroupId;
        actions.push(item);
      });

      const rules = {
        version: 1,
        trigger: {
          keywords: splitCsv($('rfKeywords').value),
          tolerance: Number($('rfTolerance').value),
          exclude: splitCsv($('rfExclude').value),
        },
        skipLines: splitCsv($('rfSkipLines').value),
        fields,
        columns,
        defaultStatus: $('rfDefaultStatus').value.trim(),
        actions,
        excludeFromTotals: splitCsv($('rfExcludeTotals').value),
      };
      const wp = $('rfWarehousePattern').value.trim();
      const ip = $('rfItemPattern').value.trim();
      if (wp) rules.warehousePattern = wp;
      if (ip) rules.itemPattern = ip;
      return rules;
    }

    function showRulesErrors(errors) {
      const box = $('rulesErrors');
      if (!errors || !errors.length) {
        box.style.display = 'none';
        box.textContent = '';
        return;
      }
      box.style.display = 'block';
      box.textContent = '❌ Cấu hình chưa hợp lệ:\\n• ' + errors.join('\\n• ');
    }

    async function loadRulesFromServer() {
      const res = await fetch('/api/orders/rules');
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data.sources)) builtinSources = data.sources;
      if (data.rules) populateRulesForm(data.rules, data.rawText);
      showRulesErrors([]);
    }

    $('tabBtnVisual').onclick = () => {
      if (activeRulesTab === 'json') {
        try {
          const parsed = JSON.parse($('rawRulesJson').value);
          populateRulesForm(parsed, $('rawRulesJson').value);
          showRulesErrors([]);
        } catch (e) {
          showRulesErrors(['JSON đang có lỗi cú pháp, hãy sửa trước khi chuyển sang chế độ Form: ' + e.message]);
          return;
        }
      }
      activeRulesTab = 'visual';
      $('tabBtnVisual').classList.add('active');
      $('tabBtnJson').classList.remove('active');
      $('paneVisual').style.display = 'flex';
      $('paneJson').style.display = 'none';
    };

    $('tabBtnJson').onclick = () => {
      if (activeRulesTab === 'visual') {
        const obj = collectRulesFromForm();
        $('rawRulesJson').value = JSON.stringify(obj, null, 2) + '\\n';
      }
      activeRulesTab = 'json';
      $('tabBtnJson').classList.add('active');
      $('tabBtnVisual').classList.remove('active');
      $('paneVisual').style.display = 'none';
      $('paneJson').style.display = 'flex';
    };

    $('btnAddField').onclick = () => addFieldRow();
    $('btnAddColumn').onclick = () => addColumnRow();
    $('btnAddAction').onclick = () => addActionRow();
    $('btnPresetPlate').onclick = () => {
      if (!currentFieldNames().includes('bienSo')) {
        addFieldRow({ name: 'bienSo', scope: 'message', pattern: 'Bsx[:\\\\s]*([^\\\\n(]+)', transform: 'upper' });
      }
      const existingCols = Array.from(document.querySelectorAll('#tbColumns .c-col')).map(el => el.value.trim().toUpperCase());
      if (!existingCols.includes('AG')) {
        addColumnRow({ col: 'AG', header: 'Biển số xe', source: 'field.bienSo', hidden: false });
      }
      showToast('Đã thêm mẫu trường field.bienSo + cột AG (bấm Lưu để áp dụng)');
    };

    $('btnSaveRules').onclick = async () => {
      showRulesErrors([]);
      const payload = activeRulesTab === 'json'
        ? { rawText: $('rawRulesJson').value }
        : { rules: collectRulesFromForm() };
      const r = await postApi('/api/orders/rules', payload);
      if (!r) return;
      if (!r.ok) {
        showRulesErrors(r.errors || ['Không thể lưu quy tắc']);
        return;
      }
      populateRulesForm(r.rules, r.rawText);
      showToast('✅ Đã lưu & áp dụng quy tắc đơn hàng ngay lập tức!');
    };

    $('btnReloadRules').onclick = async () => {
      await loadRulesFromServer();
      showToast('Đã tải lại quy tắc đang chạy trên máy chủ');
    };

    $('btnResetRules').onclick = async () => {
      if (!confirm('Khôi phục toàn bộ Form & Quy tắc đơn hàng về mặc định? (Bản hiện tại vẫn được tự sao lưu dự phòng)')) return;
      const r = await postApi('/api/orders/rules/reset');
      if (r && r.ok) {
        populateRulesForm(r.rules, r.rawText);
        showRulesErrors([]);
        showToast('♻️ Đã khôi phục quy tắc về mặc định');
      }
    };

    $('btnTestParse').onclick = async () => {
      showRulesErrors([]);
      const payload = {
        text: $('testMsgInput').value,
        groupName: $('testGroupInput').value,
        sender: $('testSenderInput').value,
      };
      if (activeRulesTab === 'json') payload.rawText = $('rawRulesJson').value;
      else payload.rules = collectRulesFromForm();

      const r = await postApi('/api/orders/test-parse', payload);
      const box = $('testPreviewBox');
      if (!r) return;
      if (!r.ok) {
        showRulesErrors(r.errors || ['Quy tắc đang chỉnh chưa hợp lệ để test']);
        box.style.display = 'none';
        return;
      }
      const p = r.preview;
      box.style.display = 'block';
      if (!p.matchedOrder) {
        const color = p.matchedAction ? '#38bdf8' : '#f87171';
        box.innerHTML = '<div style="color:' + color + ';font-weight:600;">' + esc(p.reason || 'Không khớp tin báo đơn') + '</div>';
        return;
      }
      const cols = p.rows[0]?.cells || [];
      let html = '<div style="color:#4ade80;font-weight:700;margin-bottom:8px;">✅ Khớp tin báo đơn! Sẽ sinh ra ' + p.rowCount + ' dòng Excel:</div>';
      html += '<table class="ptbl"><thead><tr>';
      for (const c of cols) {
        html += '<th>[' + esc(c.col) + '] ' + esc(c.header) + '<div style="font-weight:400;color:#64748b;font-size:11px;">' + esc(c.source) + '</div></th>';
      }
      html += '</tr></thead><tbody>';
      for (const row of p.rows) {
        html += '<tr>';
        for (const c of row.cells) {
          html += '<td>' + (c.value === null ? '<span style="color:#475569;">(trống)</span>' : esc(c.value)) + '</td>';
        }
        html += '</tr>';
      }
      html += '</tbody></table>';
      box.innerHTML = html;
    };

    /* ───────────── Điều khiển Tiến trình & Log ───────────── */
    $('btnStart').onclick = async () => {
      const r = await postApi('/api/bot/start');
      if (r) showToast(r.ok ? 'Đã gửi lệnh Bật Bot' : (r.error || 'Không bật được'));
    };
    $('btnStop').onclick = async () => {
      if (!confirm('Tắt bot Zalo-TG này?')) return;
      const r = await postApi('/api/bot/stop');
      if (r) showToast('Đã tắt bot');
    };
    $('btnRestart').onclick = async () => {
      const r = await postApi('/api/bot/restart');
      if (r) showToast('Đang khởi động lại bot…');
    };
    $('chkAuto').onchange = async () => {
      await postApi('/api/bot/auto-restart', { enabled: $('chkAuto').checked });
    };
    $('btnClearLog').onclick = async () => {
      allLogs.length = 0;
      $('logBox').innerHTML = '';
      await postApi('/api/logs/clear');
    };
    $('logFilter').oninput = rerenderLogs;
    $('btnResetWa').onclick = async () => {
      if (!confirm('Xoá phiên WhatsApp (whatsapp-auth) để ghép cặp lại từ đầu?')) return;
      const r = await postApi('/api/whatsapp/reset-auth');
      if (r) showToast(r.ok ? 'Đã xoá phiên WhatsApp.' : (r.error || 'Lỗi'));
    };
    if ($('btnLogout')) {
      $('btnLogout').onclick = async () => {
        await postApi('/api/logout');
        location.reload();
      };
    }

    async function init() {
      const [stRes, logRes] = await Promise.all([fetch('/api/status'), fetch('/api/logs')]);
      if (stRes.status === 401) { location.reload(); return; }
      renderState(await stRes.json());
      const logs = await logRes.json();
      for (const l of logs) { allLogs.push(l); appendLogDom(l); }
      await loadRulesFromServer();

      const es = new EventSource('/api/logs/stream');
      es.addEventListener('state', (e) => renderState(JSON.parse(e.data)));
      es.addEventListener('log', (e) => {
        const entry = JSON.parse(e.data);
        allLogs.push(entry);
        if (allLogs.length > 500) allLogs.shift();
        appendLogDom(entry);
      });
      es.addEventListener('logs_cleared', () => {
        allLogs.length = 0;
        $('logBox').innerHTML = '';
      });
    }

    setInterval(() => {
      if (currentState && currentState.startedAt) {
        currentState.uptimeSec = Math.floor((Date.now() - currentState.startedAt) / 1000);
        $('stUptime').textContent = fmtUptime(currentState.uptimeSec);
      }
    }, 1000);

    init();
    // ── AI Auto-Reply UI ───────────────────────────────────────────────────
    function escHtml(s) { return String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
    let aiCfg = null;
    function parseTargetsText(txt) {
      return String(txt || '').split(/\\r?\\n/).map(s => s.trim()).filter(Boolean).map(line => {
        const idx = line.indexOf(':');
        return idx > 0 ? { id: line.slice(0, idx).trim(), name: line.slice(idx + 1).trim() } : { id: line, name: line };
      });
    }
    function formatTargetsText(arr) {
      return (arr || []).map(t => t.name && t.name !== t.id ? (t.id + ':' + t.name) : t.id).join('\\n');
    }
    function renderAiProfiles() {
      const tb = document.getElementById('tbAiProfiles');
      if (!tb || !aiCfg) return;
      tb.innerHTML = '';
      (aiCfg.profiles || []).forEach((p, idx) => {
        const tr = document.createElement('tr');
        tr.innerHTML =
          '<td style="text-align:center;"><input type="radio" name="aiActiveProfile" ' + (aiCfg.activeProfileId === p.id ? 'checked' : '') + ' /></td>' +
          '<td><input type="text" class="ai-p-name" value="' + escHtml(p.name || '') + '" style="width:100%;" /></td>' +
          '<td><select class="ai-p-prov" style="width:100%;">' +
            ['gemini','openai','groq','openrouter','custom'].map(pv => '<option value="' + pv + '"' + (p.provider === pv ? ' selected' : '') + '>' + pv + '</option>').join('') +
          '</select></td>' +
          '<td><input type="text" class="ai-p-model" value="' + escHtml(p.model || '') + '" style="width:100%;" /></td>' +
          '<td><input type="password" class="ai-p-key" value="' + escHtml(p.apiKey || '') + '" style="width:100%;" placeholder="API Key..." /></td>' +
          '<td><input type="text" class="ai-p-url" value="' + escHtml(p.baseUrl || '') + '" style="width:100%;" placeholder="https://..." /></td>' +
          '<td style="display:flex;gap:4px;"><button type="button" class="btn-sm ai-p-test">Test</button><button type="button" class="btn-sm ai-p-del" style="background:#991b1b;color:#fff;">Xoá</button></td>';
        tr.querySelector('input[type=radio]').onchange = () => { aiCfg.activeProfileId = p.id; };
        tr.querySelector('.ai-p-name').oninput = (e) => { p.name = e.target.value; };
        tr.querySelector('.ai-p-prov').onchange = (e) => { p.provider = e.target.value; };
        tr.querySelector('.ai-p-model').oninput = (e) => { p.model = e.target.value; };
        tr.querySelector('.ai-p-key').oninput = (e) => { p.apiKey = e.target.value; };
        tr.querySelector('.ai-p-url').oninput = (e) => { p.baseUrl = e.target.value; };
        tr.querySelector('.ai-p-del').onclick = () => { aiCfg.profiles.splice(idx, 1); renderAiProfiles(); };
        tr.querySelector('.ai-p-test').onclick = async () => {
          const st = document.getElementById('aiSaveStatus');
          st.textContent = 'Đang test ' + p.name + '...';
          try {
            const r = await fetch('/api/ai-test', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ profile: p }) });
            const d = await r.json();
            st.style.color = d.ok ? '#4ade80' : '#f87171';
            st.textContent = d.ok ? ('OK: ' + d.message) : ('Lỗi: ' + d.message);
          } catch (err) { st.style.color = '#f87171'; st.textContent = 'Lỗi test: ' + err; }
        };
        tb.appendChild(tr);
      });
    }
    async function loadAiCfg() {
      try {
        const r = await fetch('/api/ai-config');
        const d = await r.json();
        if (!d.ok) return;
        aiCfg = d.config;
        document.getElementById('aiEnabled').checked = !!aiCfg.enabled;
        document.getElementById('aiAutoFallback').checked = !!aiCfg.autoFallback;
        document.getElementById('aiCooldown').value = aiCfg.cooldownSeconds ?? 5;
        document.getElementById('aiSystemPrompt').value = aiCfg.systemPrompt || '';
        document.getElementById('aiDmMode').value = aiCfg.dm?.mode || 'off';
        document.getElementById('aiGroupMode').value = aiCfg.group?.mode || 'off';
        document.getElementById('aiOnlyMention').checked = aiCfg.group?.onlyWhenMentioned !== false;
        document.getElementById('aiDmWhitelist').value = formatTargetsText(aiCfg.dm?.whitelist);
        document.getElementById('aiGroupWhitelist').value = formatTargetsText(aiCfg.group?.whitelist);
        renderAiProfiles();
      } catch {}
    }
    document.getElementById('btnAddAiProfile').onclick = () => {
      if (!aiCfg) return;
      const id = 'ai-' + Date.now();
      aiCfg.profiles.push({ id, name: 'Key mới', provider: 'gemini', apiKey: '', baseUrl: '', model: 'gemini-2.5-flash' });
      renderAiProfiles();
    };
    document.getElementById('btnSaveAi').onclick = async () => {
      if (!aiCfg) return;
      aiCfg.enabled = document.getElementById('aiEnabled').checked;
      aiCfg.autoFallback = document.getElementById('aiAutoFallback').checked;
      aiCfg.cooldownSeconds = Number(document.getElementById('aiCooldown').value) || 5;
      aiCfg.systemPrompt = document.getElementById('aiSystemPrompt').value;
      aiCfg.dm = { ...(aiCfg.dm || {}), mode: document.getElementById('aiDmMode').value, whitelist: parseTargetsText(document.getElementById('aiDmWhitelist').value) };
      aiCfg.group = { ...(aiCfg.group || {}), mode: document.getElementById('aiGroupMode').value, onlyWhenMentioned: document.getElementById('aiOnlyMention').checked, whitelist: parseTargetsText(document.getElementById('aiGroupWhitelist').value) };
      const st = document.getElementById('aiSaveStatus');
      try {
        const r = await fetch('/api/ai-config', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ config: aiCfg }) });
        const d = await r.json();
        st.style.color = d.ok ? '#4ade80' : '#f87171';
        st.textContent = d.ok ? 'Đã lưu cấu hình AI!' : ('Lỗi: ' + (d.error || ''));
      } catch (err) { st.style.color = '#f87171'; st.textContent = 'Lỗi lưu: ' + err; }
    };
    void loadAiCfg();
  </script>
</body>
</html>`;
}
