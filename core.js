export const SCHEMA = 1;
const enc = new TextEncoder();
const b64 = a => btoa(String.fromCharCode(...new Uint8Array(a)));
export const uid = () => crypto.randomUUID();
export const today = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const addDays = (s, n) => { const d = new Date(s + 'T12:00'); d.setDate(d.getDate() + n); return today(d); };
export async function hashPw(pw, salt = b64(crypto.getRandomValues(new Uint8Array(16)))) {
  const key = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name:'PBKDF2', hash:'SHA-256', salt:enc.encode(salt), iterations:210000 }, key, 256);
  return { salt, hash: b64(bits) };
}

/* StorageAdapter: getAll(), put(records[]), replace(records[]) */
export class MemoryAdapter {
  m = new Map();
  async getAll() { return [...this.m.values()].map(r => structuredClone(r)); }
  async put(rs) { rs.forEach(r => this.m.set(r.id, structuredClone(r))); }
  async replace(rs) { this.m.clear(); await this.put(rs); }
}
export class IDBAdapter {
  open() { return this.db ??= new Promise((ok, no) => { const q = indexedDB.open('gym', 1);
    q.onupgradeneeded = () => q.result.createObjectStore('r', { keyPath:'id' });
    q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); }); }
  async tx(mode, fn) { const db = await this.open(); return new Promise((ok, no) => {
    const t = db.transaction('r', mode), q = fn(t.objectStore('r'));
    t.oncomplete = () => ok(q?.result); t.onerror = t.onabort = () => no(t.error); }); }
  getAll() { return this.tx('readonly', s => s.getAll()); }
  put(rs) { return this.tx('readwrite', s => { rs.forEach(r => s.put(r)); }); }
  replace(rs) { return this.tx('readwrite', s => { s.clear(); rs.forEach(r => s.put(r)); }); }
}
/* Implement push/pull in a subclass to add cloud sync later */
export class CloudSyncProvider { isReady() { return false; }
  async push(_records) { throw Error('غير مربوط'); } async pull(_since) { throw Error('غير مربوط'); } }
/* Talks to google-script/Code.gs on the Super Admin's Drive */
export class DriveSyncAdapter extends CloudSyncProvider {
  folder = 'Energy GYM'; url = globalThis.localStorage?.getItem('syncUrl') || ''; auth = null;
  setUrl(u) { if (u && !/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(u)) throw Error('رابط المزامنة غير صحيح'); this.url = u; globalThis.localStorage?.setItem('syncUrl', u); }
  isReady() { return !!(this.url && this.auth); }
  async call(body) {
    const res = await (await fetch(this.url, { method:'POST', body:JSON.stringify({ ...this.auth, ...body }) })).json();
    if (res.error) throw Error(res.error);
    return res;
  }
  async pull() { return (await this.call({ op:'pull' })).records; }
  async push(records) { return (await this.call({ op:'push', records })).rejected; }
}
export const CATEGORIES = ['رواتب','إيجار','مشتريات','كهرباء','إنترنت','مياه','نظافة','صيانة','أخرى'];
export const category = e => e.category || (e.name?.startsWith('شراء') ? 'مشتريات' : 'أخرى');

export class SyncEngine {
  constructor(store, provider = new CloudSyncProvider()) { this.store = store; this.provider = provider; }
  async export() { return { app:'energy-gym', schemaVersion:SCHEMA, exportedAt:new Date().toISOString(), records:await this.store.getAll() }; }
  async import(file, mode) {
    if (!['energy-gym','gym-pwa'].includes(file?.app) || file.schemaVersion !== SCHEMA) throw Error('ملف غير متوافق (schemaVersion)');
    const rs = file.records;
    if (!Array.isArray(rs) || !rs.every(r => r?.id && r.type && typeof r.updatedAt === 'number') || !rs.some(r => r.id === 'admin' && r.hash))
      throw Error('الملف تالف أو ناقص');
    if (mode === 'replace') { await this.store.replace(rs); return rs.length; }
    return this.merge(rs);
  }
  /* newest updatedAt wins; if both sides changed since the last sync, both copies are logged */
  async merge(rs) {
    const local = new Map((await this.store.getAll()).map(r => [r.id, r])), out = [];
    let n = 0;
    for (const r of rs) {
      const l = local.get(r.id);
      if (!l) { out.push(r); n++; continue; }
      if (l.type !== r.type) throw Error('تعارض في نوع السجل: ' + r.id);
      if (l.updatedAt === r.updatedAt) continue;
      const dirty = l.syncStatus ? l.syncStatus !== 'synced' : l.updatedAt > 0;
      const conflict = dirty && r.updatedAt !== l.syncedAt && r.type !== 'audit';
      const winner = r.updatedAt > l.updatedAt ? r : l;
      if (conflict) out.push({ id:`cf-${r.id}-${l.updatedAt}-${r.updatedAt}`, type:'conflict', recordId:r.id, local:l, remote:r, updatedAt:Date.now(), syncStatus:'pending' });
      if (winner === r || conflict) { out.push({ ...winner, syncStatus:conflict ? 'conflict' : winner.syncStatus }); n++; }
    }
    await this.store.put(out); return n;
  }
  async syncNow() {
    if (!this.provider.isReady()) throw Error('المزامنة السحابية غير مربوطة بعد');
    await this.merge(await this.provider.pull(0));
    const send = (await this.store.getAll()).filter(r => r.syncStatus !== 'synced' && r.type !== 'conflict' && r.updatedAt > 0);
    const rejected = await this.provider.push(send) || [];
    await this.store.put(send.filter(r => !rejected.includes(r.id)).map(r => ({ ...r, syncStatus:'synced', syncedAt:r.updatedAt })));
    return rejected.length;
  }
}

export const PERMS = { 'players.view':'عرض اللاعبين', 'players.add':'إضافة لاعب/اشتراك', 'players.edit':'تعديل لاعب', 'players.del':'حذف لاعب',
  'attend':'تسجيل حضور', 'pay':'تحصيل', 'sell':'بيع منتجات', 'stock.view':'عرض المخزون', 'count.do':'إجراء جرد', 'count.edit':'تعديل الجرد',
  'branches.manage':'إدارة الفروع والشيفتات', 'plans.manage':'إدارة الأنظمة والاشتراكات', 'finance':'المصروفات', 'reports':'التقارير', 'audit':'سجل التدقيق' };
export const ROLES = {
  'مدير فرع': Object.keys(PERMS).filter(p => p !== 'audit'),
  'مشرف شيفت': ['players.view','players.add','players.edit','attend','pay','sell','stock.view','count.do'],
  'استقبال': ['players.view','players.add','attend','pay','sell'],
  'محاسب': ['players.view','pay','finance','reports'],
  'أمين مخزن': ['stock.view','count.do','sell'],
  'جرد فقط': ['stock.view','count.do'],
};
const RULE = { branch:'branches.manage', shift:'branches.manage', system:'plans.manage', plan:'plans.manage', expense:'finance' };

export class Gym {
  user = null; data = new Map();
  constructor(store) { this.store = store; this.drive = new DriveSyncAdapter(); this.sync = new SyncEngine(store, this.drive); }
  async load() {
    this.data = new Map((await this.store.getAll()).map(r => [r.id, r]));
    if (!this.data.size) await this.seed();
    if (!this.data.has('settings')) { const s = { id:'settings', type:'settings', gymName:'Energy GYM', driveAccount:'', updatedAt:0 }; await this.store.put([s]); this.data.set(s.id, s); }
  }
  async seed() { /* fixed ids and updatedAt 0, so imported data always wins a merge */
    const s = [], add = (type, id, o) => s.push({ id, type, updatedAt:0, ...o });
    add('user', 'admin', { username:'admin', name:'Super Admin', role:'super', perms:[], branchId:'', mustChange:true, ...await hashPw('admin123') });
    ['الفرع الأول','الفرع الثاني','الفرع الثالث'].forEach((name, i) =>
      add('branch', 'br'+(i+1), { name, active:true, d0:'m', d1:'f', d2:'m', d3:'f', d4:'m', d5:'x', d6:'m' }));
    [['حديد فقط','any'],['كارديو فقط','any'],['حديد + كارديو','any'],['زومبا ولياقة (سيدات)','f'],['تأهيل كليات عسكرية','m']].forEach(([name, gender], i) => {
      const systemId = 'sys'+(i+1);
      add('system', systemId, { name, gender, branches:['br1','br2','br3'] });
      const periods = i === 4 ? [['شهري',30,12]] : [['شهري',30,12],['ربع سنوي',90,36],['نصف سنوي',180,72],['سنوي',365,144],['حصة',1,1]];
      periods.forEach(([p, days, sessions], j) => add('plan', `pl${i}-${j}`, { name:`${name} - ${p}`, systemId, days, sessions, price:0 }));
    });
    await this.store.put(s); s.forEach(r => this.data.set(r.id, r));
  }
  list(type) { return [...this.data.values()].filter(r => r.type === type && !r.deleted); }
  get(id) { return this.data.get(id); }
  can(p, branchId) { const u = this.user; if (!u) return false; if (u.role === 'super') return true;
    return u.perms.includes(p) && (!u.branchId || !branchId || u.branchId === branchId); }
  need(p, b) { if (!(p === 'super' ? this.user?.role === 'super' : this.can(p, b))) throw Error('ليس لديك صلاحية'); }
  /* every write goes through here: records + audit entry in one transaction */
  async write(action, ...recs) {
    const now = Date.now();
    const log = { id:uid(), type:'audit', updatedAt:now, by:this.user?.username, action,
      detail:recs.map(r => `${r.type}: ${r.name || r.reason || r.id}`).join('، ') };
    const all = [...recs.map(r => ({ ...r, id:r.id || uid(), createdAt:r.createdAt || now, updatedAt:now, syncStatus:'pending' })), { ...log, syncStatus:'pending', branchRef:recs[0].type === 'branch' ? recs[0].id : recs[0].branchId }];
    await this.store.put(all); all.forEach(r => this.data.set(r.id, r)); this.onWrite?.(); return all[0];
  }
  async login(username, pw) {
    const d = this.drive;
    d.auth = null;
    if (d.url) try {
      const { salt, empty } = await d.call({ op:'salt', username });
      if (!empty) { d.auth = { username, hash:(await hashPw(pw, salt)).hash }; await this.sync.merge(await d.pull()); await this.load(); }
    } catch (e) { /* offline, or a password changed here and not uploaded yet: use the local account */
      if (!(e instanceof TypeError) && this.list('user').find(x => x.username === username)?.syncStatus !== 'pending') throw e; d.auth = null; }
    const u = this.list('user').find(x => x.username === username);
    if (!u || u.active === false || (await hashPw(pw, u.salt)).hash !== u.hash) throw Error('بيانات الدخول غير صحيحة');
    return this.user = u;
  }
  async save(type, obj, password) {
    const old = obj.id && this.get(obj.id);
    if (old && old.type !== type) throw Error('نوع السجل لا يطابق');
    const rec = { ...old, ...obj, type };
    let action = `${old ? 'تعديل' : 'إضافة'} ${type}`;
    if (type === 'user') {
      this.need('super');
      if (this.list('user').some(u => u.username === rec.username && u.id !== rec.id)) throw Error('اسم المستخدم مستخدم');
      if (rec.id === 'admin') Object.assign(rec, { role:'super', active:true });
      if (password) { if (password.length < 8) throw Error('كلمة المرور 8 أحرف على الأقل'); Object.assign(rec, await hashPw(password), { mustChange:false }); }
      else if (!old) throw Error('أدخل كلمة مرور');
    } else if (type === 'product') this.need('super');
    else if (type === 'settings') { this.need('super'); rec.id = 'settings'; if (!rec.gymName?.trim()) throw Error('اسم الجيم مطلوب'); }
    else if (type === 'branch') {
      old ? this.need('branches.manage', rec.id) : this.need('super');
      if (!rec.name?.trim()) throw Error('اسم الفرع مطلوب');
      if (old && old.name !== rec.name) action = `تغيير اسم فرع من «${old.name}» إلى «${rec.name}»`;
    }
    else if (type === 'player') { this.need(old ? 'players.edit' : 'players.add', rec.branchId); if (old) this.need('players.edit', old.branchId); }
    else if (RULE[type]) { this.need(RULE[type], rec.branchId); if (old) this.need(RULE[type], old.branchId); }
    else throw Error('نوع غير مسموح');
    const out = await this.write(action, rec);
    if (out.id === this.user.id) this.user = out;
    return out;
  }
  async remove(id) {
    const r = this.get(id);
    if (id === 'admin') throw Error('لا يمكن حذف الحساب الرئيسي');
    if (r.type === 'branch') this.need('super');
    else if (r.type === 'player') this.need('players.del', r.branchId);
    else if (RULE[r.type]) this.need(RULE[r.type], r.branchId);
    else this.need('super');
    if (r.type === 'branch' && [...this.data.values()].some(x => !x.deleted && x.branchId === id)) throw Error('الفرع مرتبط ببيانات: عطّله بدل الحذف');
    if (r.type === 'player' && this.list('sub').some(s => s.playerId === id && this.due(s) > 0)) throw Error('على اللاعب مبلغ مستحق');
    await this.write('حذف ' + r.type, { ...r, deleted:true });
  }
  used(subId) { return this.list('attend').filter(a => a.subId === subId).length; }
  paid(subId) { return this.list('payment').filter(p => p.subId === subId).reduce((s, p) => s + p.amount, 0); }
  due(sub) { return Math.round((sub.price - this.paid(sub.id)) * 100) / 100; }
  async subscribe({ playerId, planId, price, paid, start = today(), dueDate = '' }) {
    const p = this.get(playerId), plan = this.get(planId);
    this.need('players.add', p.branchId);
    if (!this.get(p.branchId).active) throw Error('الفرع معطّل');
    if (!this.get(plan.systemId).branches.includes(p.branchId)) throw Error('النظام غير متاح في فرع اللاعب');
    if (!(price >= 0 && paid >= 0 && paid <= price)) throw Error('راجع السعر والمدفوع');
    const sub = { id:uid(), type:'sub', name:plan.name, playerId, branchId:p.branchId, systemId:plan.systemId, price, start, end:addDays(start, plan.days - 1), sessions:plan.sessions, dueDate };
    const pay = paid ? [{ type:'payment', subId:sub.id, branchId:p.branchId, amount:paid, date:today(), kind:plan.days === 1 ? 'حصص' : 'اشتراكات' }] : [];
    return this.write('اشتراك جديد', sub, ...pay);
  }
  async collect(subId, amount) {
    const s = this.get(subId); this.need('pay', s.branchId);
    if (!(amount > 0 && amount <= this.due(s))) throw Error('مبلغ غير صالح');
    await this.write('تحصيل', { type:'payment', subId, branchId:s.branchId, amount, date:today(), kind:'تحصيل مؤجل' });
  }
  async attend(subId, date = today()) {
    const s = this.get(subId); this.need('attend', s.branchId);
    const day = this.get(s.branchId)['d' + new Date(date + 'T12:00').getDay()], g = this.get(s.playerId).gender;
    if (date < s.start || date > s.end) throw Error('الاشتراك خارج مدته');
    if (this.used(subId) >= s.sessions) throw Error('لا يوجد رصيد حصص');
    if (day === 'c' || (day !== 'x' && day !== g)) throw Error('اليوم غير مخصص لهذا اللاعب في الفرع');
    await this.write('حضور', { type:'attend', subId, branchId:s.branchId, date });
  }
  stock(productId, branchId) { return this.list('move').filter(m => m.productId === productId && m.branchId === branchId).reduce((s, m) => s + m.qty, 0); }
  /* qty is in base units; a carton is multiplied by product.factor */
  async move(kind, productId, branchId, qty, carton = false) {
    const p = this.get(productId); kind === 'sale' ? this.need('sell', branchId) : this.need('super');
    const units = qty * (carton ? p.factor : 1);
    if (!(units > 0)) throw Error('كمية غير صالحة');
    if (kind === 'sale' && units > this.stock(productId, branchId)) throw Error('الرصيد لا يكفي');
    const m = { type:'move', name:p.name, productId, branchId, qty:kind === 'sale' ? -units : units, date:today(), ...(kind === 'sale' && { buy:p.buy, sell:p.sell }) };
    const money = kind === 'sale' ? { type:'payment', branchId, amount:units * p.sell, date:m.date, kind:'مبيعات' }
      : { type:'expense', branchId, amount:units * p.buy, date:m.date, name:'شراء ' + p.name, category:'مشتريات' };
    await this.write(kind === 'sale' ? 'بيع' : 'توريد', m, money);
  }
  async count(productId, branchId, actual, reason, countId) {
    const old = countId && this.get(countId);
    if (countId) { if (old?.type !== 'count') throw Error('سجل جرد غير صالح'); ({ productId, branchId } = old); }
    this.need(old ? 'count.edit' : 'count.do', branchId);
    if (!(actual >= 0)) throw Error('العدد الفعلي غير صالح');
    const p = this.get(productId), theory = old ? old.theory : this.stock(productId, branchId), diff = actual - theory;
    if (diff && !reason) throw Error('سجل سبب الفرق');
    const id = old?.id || uid();
    await this.write(old ? 'تعديل جرد' : 'جرد',
      { ...old, id, type:'count', name:p.name, productId, branchId, theory, actual, diff, reason, date:old?.date || today() },
      { id:'adj-' + id, type:'move', name:'تسوية جرد', productId, branchId, qty:diff, date:old?.date || today() });
  }
  async syncNow(setupKey) {
    const u = this.user; if (!u) throw Error('سجل الدخول أولاً');
    const key = 'auth:' + u.username, last = this.synced?.[key] || globalThis.localStorage?.getItem(key);
    let n, used;
    for (const hash of [u.hash, last].filter(Boolean)) {
      this.drive.auth = { username:u.username, hash, setupKey }; used = hash;
      try { n = await this.sync.syncNow(); break; } catch (e) { if (hash === last || !last || last === u.hash) throw e; }
    }
    if (used !== u.hash) { this.drive.auth = { username:u.username, hash:u.hash }; n = await this.sync.syncNow(); } /* password changed */
    this.drive.auth = { username:u.username, hash:u.hash };
    globalThis.localStorage?.setItem(key, u.hash); (this.synced ??= {})[key] = u.hash;
    await this.load(); this.user = this.get(u.id); return n;
  }
  async exportAll() { this.need('super'); return this.sync.export(); }
  async importData(file, mode) {
    this.need('super');
    const n = await this.sync.import(file, mode); await this.load();
    await this.write(`استيراد (${mode}) ${n} سجل`, { ...this.get('settings') }); this.user = null; return n;
  }
  customerData() {
    this.need('super');
    const b = id => this.get(id)?.name ?? '', iso = t => new Date(t || 0).toISOString();
    const subs = this.list('sub'), ids = new Set(this.list('player').map(p => p.id));
    const tables = {
      customers: this.list('player').map(p => { const mine = subs.filter(s => s.playerId === p.id); return {
        customer_id:p.id, name:p.name, phone:p.phone || '', gender:p.gender, birth_date:p.birth || '', branch_id:p.branchId, branch_name:b(p.branchId), notes:p.notes || '',
        total_paid:mine.reduce((a, s) => a + this.paid(s.id), 0), total_due:mine.reduce((a, s) => a + this.due(s), 0), updated_at:iso(p.updatedAt) }; }),
      subscriptions: subs.filter(s => ids.has(s.playerId)).map(s => ({ subscription_id:s.id, customer_id:s.playerId, plan:s.name, branch_name:b(s.branchId), start_date:s.start, end_date:s.end,
        sessions_total:s.sessions, sessions_used:this.used(s.id), price:s.price, paid:this.paid(s.id), due:this.due(s), due_date:s.dueDate, updated_at:iso(s.updatedAt) })),
      payments: this.list('payment').filter(p => p.subId).map(p => ({ payment_id:p.id, subscription_id:p.subId, date:p.date, amount:p.amount, kind:p.kind, branch_name:b(p.branchId) })),
      attendance: this.list('attend').map(a => ({ attendance_id:a.id, subscription_id:a.subId, date:a.date, branch_name:b(a.branchId) })),
    };
    return { template:'energy-gym-customers', schemaVersion:SCHEMA, exportedAt:new Date().toISOString(), updatedAt:iso(Math.max(0, ...this.list('player').map(p => p.updatedAt))),
      readme:'Join customers.customer_id = subscriptions.customer_id; subscriptions.subscription_id = payments.subscription_id = attendance.subscription_id. Import updates customers only.',
      fieldMapping:{ customer_id:'id', name:'name', phone:'phone', gender:'gender (m|f)', birth_date:'birth', branch_id:'branchId', notes:'notes', updated_at:'updatedAt (ISO 8601)' },
      example:{ customer_id:'c-001', name:'أحمد', phone:'01000000000', gender:'m', birth_date:'2000-01-31', branch_id:'br1', notes:'', updated_at:'2026-01-01T00:00:00.000Z' }, tables };
  }
  /* all rows are validated before anything is written */
  async importCustomers(file) {
    this.need('super');
    if (file?.template !== 'energy-gym-customers' || file.schemaVersion !== SCHEMA || !Array.isArray(file.tables?.customers)) throw Error('قالب غير متوافق');
    const recs = [];
    for (const c of file.tables.customers) {
      const old = this.get(c.customer_id), at = Date.parse(c.updated_at);
      if (!c.customer_id || !c.name || !['m','f'].includes(c.gender) || this.get(c.branch_id)?.type !== 'branch' || !Number.isFinite(at) || (old && old.type !== 'player')) throw Error('صف غير صالح: ' + (c.name || c.customer_id));
      if (!old || at > old.updatedAt) recs.push({ ...old, id:c.customer_id, type:'player', name:c.name, phone:String(c.phone ?? ''), gender:c.gender, birth:c.birth_date || '', branchId:c.branch_id, notes:c.notes || '' });
    }
    if (recs.length) await this.write('استيراد عملاء', ...recs);
    return recs.length;
  }
  dashboard(from, to, branchId = '') {
    this.need('reports', branchId); if (this.user.role !== 'super' && this.user.branchId && !branchId) throw Error('اختر فرعك');
    const inR = r => r.date >= from && r.date <= to && (!branchId || r.branchId === branchId);
    const sales = this.list('move').filter(m => inR(m) && m.qty < 0 && m.name !== 'تسوية جرد');
    const products = this.list('product').map(p => { const mine = sales.filter(m => m.productId === p.id);
      const qty = mine.reduce((a, m) => a - m.qty, 0), revenue = mine.reduce((a, m) => a - m.qty * (m.sell ?? p.sell), 0), cost = mine.reduce((a, m) => a - m.qty * (m.buy ?? p.buy), 0);
      return { name:p.name, buy:p.buy, sell:p.sell, margin:p.sell - p.buy, pct:p.sell ? Math.round((p.sell - p.buy) / p.sell * 1000) / 10 : 0, qty, revenue, cost, profit:revenue - cost }; });
    const expenses = Object.fromEntries(CATEGORIES.map(c => [c, this.list('expense').filter(e => inR(e) && category(e) === c).reduce((a, e) => a + e.amount, 0)]));
    const income = this.list('payment').filter(inR).reduce((a, p) => a + p.amount, 0), spent = Object.values(expenses).reduce((a, b) => a + b, 0);
    const cogs = products.reduce((a, p) => a + p.cost, 0);
    return { products, expenses, income, spent, cogs, cash:income - spent, profit:income - cogs - (spent - expenses['مشتريات']) };
  }
  report(from, to, branchId) {
    this.need('reports', branchId);
    const inR = r => r.date >= from && r.date <= to && r.branchId === branchId;
    const r = { 'اشتراكات':0, 'حصص':0, 'مبيعات':0, 'تحصيل مؤجل':0 };
    this.list('payment').filter(inR).forEach(p => r[p.kind] += p.amount);
    const income = Object.values(r).reduce((a, b) => a + b, 0);
    const out = this.list('expense').filter(inR).reduce((a, e) => a + e.amount, 0);
    const due = this.list('sub').filter(s => s.branchId === branchId).reduce((a, s) => a + this.due(s), 0);
    return { ...r, 'إجمالي الإيرادات':income, 'المصروفات':out, 'صافي التدفق':income - out, 'مستحق حالياً':due };
  }
}
