import { Gym, IDBAdapter, PERMS, ROLES, today } from './core.js';
const gym = new Gym(new IDBAdapter()), $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const opts = type => gym.list(type).map(r => [r.id, r.name]);
const myBranches = () => opts('branch').filter(([id]) => gym.get(id).active && (!gym.user.branchId || gym.user.branchId === id));
const nameOf = id => gym.get(id)?.name ?? '';
let tab = '', acts = [];
const btn = (label, fn, show = true) => show ? `<button data-a="${acts.push(fn) - 1}">${label}</button>` : '';
const table = (head, rows) => rows.length ? `<div class="scroll"><table><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr>${rows.map(r => `<tr>${r.map((c, i) => `<td>${c?.html ?? esc(c)}</td>`).join('')}</tr>`).join('')}</table></div>` : '<p>لا توجد بيانات بعد.</p>';
const H = html => ({ html });
const toast = m => { $('#msg').textContent = m; $('#msg').hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => $('#msg').hidden = true, 4000); };
const run = async fn => { try { await fn(); render(); } catch (e) { toast(e.message); } };

/* field: [key, label, type, options] */
function form(title, fields, val, submit) {
  const d = $('#dlg');
  d.innerHTML = `<form method="dialog"><h2>${title}</h2>${fields.map(([k, label, t = 'text', o]) => {
    const v = val[k] ?? '';
    const sel = o && `<select name="${k}" ${t === 'multi' ? 'multiple' : ''}>${o.map(([id, n]) => `<option value="${esc(id)}" ${[].concat(v).includes(id) ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>`;
    return `<label>${label}${sel || `<input name="${k}" type="${t}" ${t === 'number' ? 'min="0" step="any"' : ''} ${t === 'checkbox' ? (v ? 'checked' : '') : `value="${esc(v)}"`}>`}</label>`;
  }).join('')}<div class="row"><button class="main">حفظ</button><button type="button" id="x">إلغاء</button></div><p id="err" role="alert"></p></form>`;
  d.querySelector('#x').onclick = () => d.close();
  d.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    const out = {};
    for (const [k, , t] of fields) { const el = e.target.elements[k];
      out[k] = t === 'multi' ? [...el.selectedOptions].map(o => o.value) : t === 'checkbox' ? el.checked : t === 'number' ? Number(el.value) : el.value.trim(); }
    try { await submit(out); d.close(); render(); } catch (x) { d.querySelector('#err').textContent = x.message; }
  };
  d.showModal();
}
const edit = (type, fields, rec = {}) => form(rec.id ? 'تعديل' : 'إضافة', fields, rec, o => gym.save(type, { ...rec, ...o }));
const del = id => () => confirm('تأكيد الحذف؟') && run(() => gym.remove(id));
function crud(title, type, fields, cols, perm, rows = gym.list(type)) {
  return `<h2>${title}</h2>${btn('إضافة', () => edit(type, fields()), perm)}` + table([...cols.map(c => c[0]), ''],
    rows.map(r => [...cols.map(c => c[1](r)), H(btn('تعديل', () => edit(type, fields(), r), perm) + btn('حذف', del(r.id), perm))]));
}
const DAYS = ['الأحد','الاثنين','الثلاثاء','الأربعاء','الخميس','الجمعة','السبت'];
const GENDER = [['m','رجالي'],['f','حريمي'],['x','مختلط'],['c','مغلق']];
const playerF = () => [['name','الاسم'],['phone','الموبايل','tel'],['gender','النوع','select',GENDER.slice(0, 2)],['birth','تاريخ الميلاد','date'],['branchId','الفرع','select',myBranches()],['notes','ملاحظات']];
const subscribe = p => form('اشتراك: ' + esc(p.name), [['planId','الباقة','select',gym.list('plan').filter(x => gym.get(x.systemId).branches.includes(p.branchId)).map(x => [x.id, `${x.name} (${x.sessions} حصة، ${x.price})`])],
  ['price','السعر المتفق عليه','number'],['paid','المدفوع الآن','number'],['start','البداية','date'],['dueDate','موعد سداد الباقي','date']], { start:today() }, o => gym.subscribe({ ...o, playerId:p.id }));
function profile(p) {
  const d = $('#dlg'), subs = gym.list('sub').filter(s => s.playerId === p.id);
  d.innerHTML = `<h2>${esc(p.name)}</h2>` + subs.map(s => `<section><h3>${esc(s.name)}</h3><p>${s.start} إلى ${s.end}<br>حصص متبقية: <b>${s.sessions - gym.used(s.id)}</b> من ${s.sessions}<br>المتبقي للدفع: <b>${gym.due(s)}</b> ${esc(s.dueDate)}</p>
    ${btn('حضور', () => run(async () => { await gym.attend(s.id); d.close(); toast('تم الحضور'); }), gym.can('attend', s.branchId))}
    ${btn('تحصيل', () => { d.close(); form('تحصيل', [['amount','المبلغ','number']], {}, o => gym.collect(s.id, o.amount)); }, gym.can('pay', s.branchId) && gym.due(s) > 0)}
    ${table(['التاريخ','العملية','المبلغ'], [...gym.list('payment').filter(x => x.subId === s.id).map(x => [x.date, x.kind, x.amount]), ...gym.list('attend').filter(x => x.subId === s.id).map(x => [x.date, 'حضور', ''])])}</section>`).join('') + '<form method="dialog"><button>إغلاق</button></form>';
  d.showModal();
}
const csv = rows => { const cell = v => `"${String(v).replace(/^[=+@\t\r]|^-(?!\d)/, "'$&").replace(/"/g, '""')}"`;
  download('report.csv', '\ufeffsep=,\r\n' + rows.map(r => r.map(cell).join(',')).join('\r\n'), 'text/csv;charset=utf-8'); };
function download(name, text, type) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); }
let range = { from:today(), to:today() };
const back = n => { const d = new Date(); d.setDate(d.getDate() - n); return today(d); };

const TABS = {
  players: ['اللاعبون', () => gym.can('players.view'), () => `<h2>اللاعبون</h2>${btn('لاعب جديد', () => edit('player', playerF()), gym.can('players.add'))}` +
    table(['الاسم','الموبايل','الفرع','المستحق',''], gym.list('player').filter(p => gym.can('players.view', p.branchId)).map(p => [p.name, p.phone, nameOf(p.branchId),
      gym.list('sub').filter(s => s.playerId === p.id).reduce((a, s) => a + gym.due(s), 0),
      H(btn('الملف', () => profile(p)) + btn('اشتراك', () => subscribe(p), gym.can('players.add', p.branchId)) + btn('تعديل', () => edit('player', playerF(), p), gym.can('players.edit', p.branchId)) + btn('حذف', del(p.id), gym.can('players.del', p.branchId)))]))],
  plans: ['الأنظمة', () => gym.can('plans.manage'), () =>
    crud('الأنظمة', 'system', () => [['name','الاسم'],['gender','الفئة','select',[['any','الجميع'],['m','رجال'],['f','سيدات']]],['branches','الفروع','multi',opts('branch')]], [['النظام', r => r.name], ['الفروع', r => r.branches.map(nameOf).join('، ')]], true) +
    crud('الاشتراكات والبرامج', 'plan', () => [['name','الاسم'],['systemId','النظام','select',opts('system')],['days','المدة بالأيام','number'],['sessions','عدد الحصص','number'],['price','السعر','number']], [['الباقة', r => r.name], ['أيام', r => r.days], ['حصص', r => r.sessions], ['السعر', r => r.price]], true)],
  branches: ['الفروع', () => gym.can('branches.manage'), () =>
    crud('الفروع', 'branch', () => [['name','الاسم'],['active','مفعّل','checkbox'], ...DAYS.map((d, i) => ['d' + i, d, 'select', GENDER])], [['الفرع', r => r.name], ['الحالة', r => r.active ? 'مفعّل' : 'معطّل']], true) +
    crud('الشيفتات', 'shift', () => [['name','الشيفت'],['branchId','الفرع','select',myBranches()],['from','من','time'],['to','إلى','time'],['staff','الطاقم','multi',opts('user')]], [['الشيفت', r => r.name], ['الفرع', r => nameOf(r.branchId)], ['الوقت', r => `${r.from} - ${r.to}`], ['الطاقم', r => r.staff.map(nameOf).join('، ')]], true)],
  stock: ['المخزون', () => gym.can('stock.view'), () => {
    const sup = gym.user.role === 'super';
    const op = (kind, p) => () => form(kind === 'sale' ? 'بيع' : 'توريد', [['branchId','الفرع','select',myBranches()],['qty','الكمية','number'],['unit','الوحدة','select',[['u',p.unit],['c','كرتونة']]]], {}, o => gym.move(kind, p.id, o.branchId, o.qty, o.unit === 'c'));
    const count = (p, c) => () => form('جرد: ' + esc(p.name), [...(c ? [] : [['branchId','الفرع','select',myBranches()]]), ['actual','العدد الفعلي (' + esc(p.unit) + ')','number'],['reason','سبب الفرق']], c || {}, o => gym.count(p.id, c?.branchId || o.branchId, o.actual, o.reason, c?.id));
    const f = () => [['name','الصنف'],['category','التصنيف','select',['مكملات','فيتامينات','مشروبات','عسل','سناكس','أنظمة غذائية'].map(x => [x, x])],['unit','وحدة القياس','select',[['كيس','كيس'],['عبوة','عبوة']]],['factor','العدد في الكرتونة','number'],['buy','شراء الوحدة','number'],['sell','بيع الوحدة','number']];
    return `<h2>المخزون</h2>${btn('صنف جديد', () => edit('product', f(), { factor:1 }), sup)}` + table(['الصنف', ...myBranches().map(b => esc(b[1])), ''], gym.list('product').map(p => [p.name,
      ...myBranches().map(([b]) => { const n = gym.stock(p.id, b); return `${n} ${p.unit} (${Math.floor(n / p.factor)} كرتونة + ${n % p.factor})`; }),
      H(btn('بيع', op('sale', p), gym.can('sell')) + btn('جرد', count(p), gym.can('count.do')) + btn('توريد', op('buy', p), sup) + btn('تعديل', () => edit('product', f(), p), sup) + btn('حذف', del(p.id), sup))])) +
      '<h2>سجل الجرد</h2>' + table(['التاريخ','الصنف','الفرع','النظري','الفعلي','الفرق','السبب',''], gym.list('count').filter(c => gym.can('stock.view', c.branchId)).map(c => [c.date, c.name, nameOf(c.branchId), c.theory, c.actual, c.diff, c.reason, H(btn('تعديل', count(gym.get(c.productId), c), gym.can('count.edit', c.branchId)))]));
  }],
  expenses: ['المصروفات', () => gym.can('finance'), () => crud('المصروفات', 'expense', () => [['name','البند'],['branchId','الفرع','select',myBranches()],['amount','المبلغ','number'],['date','التاريخ','date']], [['البند', r => r.name], ['الفرع', r => nameOf(r.branchId)], ['المبلغ', r => r.amount], ['التاريخ', r => r.date]], true, gym.list('expense').filter(e => gym.can('finance', e.branchId)))],
  reports: ['التقارير', () => gym.can('reports'), () => {
    const bs = opts('branch').filter(([id]) => gym.can('reports', id)), data = bs.map(([id]) => gym.report(range.from, range.to, id)), keys = Object.keys(data[0] || {});
    const total = gym.user.branchId ? [] : ['الإجمالي'];
    const rows = keys.map(k => [k, ...data.map(d => d[k]), ...total.map(() => data.reduce((a, d) => a + d[k], 0))]);
    const head = ['البند', ...bs.map(b => b[1]), ...total];
    const set = n => () => { range = { from:back(n), to:today() }; render(); };
    return `<h2>التقارير</h2><p>من ${range.from} إلى ${range.to}</p>${btn('اليوم', set(0))}${btn('آخر 7 أيام', set(6))}${btn('آخر 30 يوم', set(29))}${btn('آخر سنة', set(364))}${btn('فترة محددة', () => form('الفترة', [['from','من','date'],['to','إلى','date']], range, async o => range = o))}${btn('تصدير Excel (CSV)', () => csv([head, ...rows]))}` + table(head.map(esc), rows);
  }],
  users: ['الحسابات', () => gym.user.role === 'super', () => {
    const open = (u = {}) => form('الحساب', [['name','الاسم'],['username','اسم المستخدم'],['password','كلمة المرور (اتركها فارغة للإبقاء)','password'],['role','الدور','select',[['super','Super Admin'], ...Object.keys(ROLES).map(r => [r, r])]],['reset','تطبيق صلاحيات الدور الافتراضية','checkbox'],['perms','الصلاحيات','multi',Object.entries(PERMS)],['branchId','الفرع','select',[['','كل الفروع'], ...opts('branch')]],['active','مفعّل','checkbox']],
      { active:true, reset:!u.id, role:'استقبال', ...u }, ({ password, reset, ...o }) => gym.save('user', { ...u, ...o, perms:reset ? ROLES[o.role] || [] : o.perms }, password));
    return `<h2>الحسابات</h2>${btn('حساب جديد', () => open())}` + table(['الاسم','المستخدم','الدور',''], gym.list('user').map(u => [u.name, u.username, u.role, H(btn('تعديل', () => open(u)) + btn('حذف', del(u.id), u.id !== 'admin'))]));
  }],
  audit: ['السجل', () => gym.can('audit'), () => '<h2>سجل التدقيق</h2>' + table(['الوقت','المستخدم','العملية','التفاصيل'], gym.list('audit').sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 300).map(a => [new Date(a.updatedAt).toLocaleString('ar-EG'), a.by, a.action, a.detail]))],
  backup: ['النسخ', () => gym.user.role === 'super', () => {
    const imp = mode => () => { const i = document.createElement('input'); i.type = 'file'; i.accept = '.json';
      i.onchange = () => run(async () => { if (!confirm(mode === 'replace' ? 'سيتم استبدال كل البيانات. متأكد؟' : 'دمج الملف؟')) return;
        const n = await gym.sync.import(JSON.parse(await i.files[0].text()), mode); await gym.load();
        await gym.write(`استيراد (${mode}) ${n} سجل`); gym.user = null; toast('تم الاستيراد، سجل الدخول من جديد'); }); i.click(); };
    return `<h2>النسخ والمزامنة</h2><p>الملف يحتوي كل البيانات وبصمات كلمات المرور. احفظه في مكان آمن.</p>${btn('تصدير JSON', () => run(async () => download(`gym-${today()}.json`, JSON.stringify(await gym.sync.export()), 'application/json')))}${btn('استيراد: دمج', imp('merge'))}${btn('استيراد: استبدال كامل', imp('replace'))}`;
  }],
};
function render() {
  acts = [];
  const u = gym.user, main = $('main'), nav = $('nav');
  if (!u || u.mustChange) {
    nav.innerHTML = '';
    main.innerHTML = `<form id="login"><h2>${u ? 'غيّر كلمة المرور الافتراضية' : 'تسجيل الدخول'}</h2>${u ? '' : '<label>المستخدم<input name="u" autocomplete="username" required></label>'}<label>${u ? 'كلمة المرور الجديدة' : 'كلمة المرور'}<input name="p" type="password" required></label><button class="main">${u ? 'حفظ' : 'دخول'}</button></form>`;
    $('#login').onsubmit = e => { e.preventDefault(); const f = e.target.elements; run(() => u ? gym.save('user', u, f.p.value) : gym.login(f.u.value.trim(), f.p.value)); };
    return;
  }
  const open = Object.entries(TABS).filter(([, t]) => t[1]());
  if (!open.some(([k]) => k === tab)) tab = open[0]?.[0];
  nav.innerHTML = open.map(([k, t]) => btn(t[0], () => { tab = k; render(); }).replace('<button', `<button ${k === tab ? 'aria-current="page"' : ''}`)).join('') + btn('خروج', () => { gym.user = null; render(); });
  main.innerHTML = tab ? TABS[tab][2]() : '<p>لا توجد صلاحيات لهذا الحساب.</p>';
}
document.addEventListener('click', e => { const a = e.target.dataset?.a; if (a !== undefined) acts[a](); });
await gym.load(); render();
navigator.storage?.persist?.();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js');
