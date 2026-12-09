// ซิงก์บันทึกตรวจ PC ↔ iPhone ผ่าน Firestore (แผนฟรี Spark)
// ทุกอย่างอยู่ใต้ rebarCheck/ ของแอปนี้เท่านั้น ไม่ปนกับข้อมูลแอปอื่นในโปรเจกต์ Firebase เดียวกัน
// rebarCheck/{uid}/records/{id}        ข้อมูลบันทึก (ไม่มีรูป)
// rebarCheck/{uid}/photos/{id}_{step}  รูปย่อ base64 (< 1 MiB ต่อเอกสาร)
// ไม่ผูกกับ DOM เพื่อทดสอบด้วย Firestore จำลองได้

const STEPS = ['wide', 'tape'];
const timeOf = r => r.updatedAt || r.createdAt || 0;
export const sigOf = s => s.sig || `${s.blob.size}:${s.at}`;

export function createSync({ config, loadSdk, store, kv, toDataURL, fromDataURL, onState = () => {}, onData = () => {}, timeoutMs = 60000 }) {
  const state = { status: config ? 'signedout' : 'off', email: null, lastOk: null, error: null };
  let fb = null, root = null, unsub = null, ready = false;
  let queue = Promise.resolve();   // ทำงานทีละอย่าง กันแย่งกันเขียน

  const set = patch => { Object.assign(state, patch); onState(state); };
  const enqueue = fn => (queue = queue.then(fn, fn));
  const limit = p => new Promise((res, rej) => {
    const t = setTimeout(() => rej(Object.assign(new Error(`เกิน ${timeoutMs / 1000} วินาที`), { code: 'timeout' })), timeoutMs);
    p.then(v => { clearTimeout(t); res(v); }, e => { clearTimeout(t); rej(e); });
  });
  const explain = e => {
    const tips = {
      'permission-denied': 'Firestore Rules ไม่อนุญาตบัญชีนี้ — ตรวจอีเมลใน Rules แล้วกด Publish',
      'timeout': 'เน็ตช้าหรือยังไม่ได้สร้างฐานข้อมูล (default)',
      'unavailable': 'ติดต่อ cloud ไม่ได้ — ตรวจอินเทอร์เน็ต',
      'auth/unauthorized-domain': 'เพิ่มโดเมนเว็บใน Authentication → Authorized domains',
      'auth/popup-blocked': 'เบราว์เซอร์บล็อกหน้าต่างล็อกอิน — อนุญาต popup แล้วลองใหม่',
      'resource-exhausted': 'เกินโควตาฟรีของวันนี้',
    };
    return `${tips[e.code] || 'ซิงก์ไม่สำเร็จ'} [${e.code || e.name}] ${e.message || ''}`;
  };
  const ok = () => set({ status: 'ok', lastOk: Date.now(), error: null });
  const sick = e => set({ status: 'sick', error: explain(e) });
  const col = name => root.collection(name);
  const map = k => kv.get(k, {});
  const mark = (k, key, val) => { const m = map(k); if (val === undefined) delete m[key]; else m[key] = val; kv.set(k, m); };

  function docOf(rec) {
    const shots = {};
    for (const step of STEPS) {
      const s = rec.shots && rec.shots[step]; if (!s) continue;
      const { blob, remote, ...meta } = s; shots[step] = { ...meta, sig: sigOf(s) };
    }
    return JSON.parse(JSON.stringify({ ...rec, shots, updatedAt: timeOf(rec), deleted: false }));  // ตัด undefined
  }

  async function pushOne(rec, force) {
    const ref = col('records').doc(rec.id);
    const cur = await limit(ref.get());
    if (cur.exists && cur.data().updatedAt > timeOf(rec)) return 'older';    // อีกเครื่องใหม่กว่า ไม่ทับ
    for (const step of STEPS) {                                               // รูปขึ้นก่อน แล้วค่อยเขียนบันทึก
      const s = rec.shots && rec.shots[step]; if (!s) continue;
      const key = `${rec.id}_${step}`, sig = sigOf(s), same = map('uploaded')[key] === sig;
      if (same && (!force || s.remote)) continue;
      const data = await toDataURL(s.blob);
      await limit(col('photos').doc(key).set({ data, sig, updatedAt: timeOf(rec) }));
      mark('uploaded', key, sig);
    }
    await limit(ref.set(docOf(rec)));
    mark('pushed', rec.id, timeOf(rec));
    return 'sent';
  }

  async function flushDeletes() {
    for (const [id, at] of Object.entries(map('tombs'))) {
      await limit(col('records').doc(id).set({ id, deleted: true, updatedAt: at }));
      for (const step of STEPS) { await limit(col('photos').doc(`${id}_${step}`).delete()); mark('uploaded', `${id}_${step}`, undefined); }
      mark('tombs', id, undefined); mark('pushed', id, undefined);
    }
  }

  async function doPush({ force = false } = {}) {
    if (!root || !ready) return { sent: 0, failed: [] };
    const failed = []; let sent = 0, lastErr = null;
    set({ status: 'busy' });
    try { await flushDeletes(); } catch (e) { lastErr = e; failed.push('รายการที่ลบ'); }
    for (const rec of await store.all()) {                                    // ทีละบันทึก พลาดอันไหนข้าม
      if (!force && (map('pushed')[rec.id] || 0) >= timeOf(rec)) continue;
      try { if (await pushOne(rec, force) === 'sent') sent++; }
      catch (e) { lastErr = e; failed.push(rec.label || rec.id); }
    }
    if (failed.length) set({ status: 'sick', error: `ส่งไม่สำเร็จ: ${failed.join(', ')} — ${explain(lastErr)}` });
    else ok();
    return { sent, failed };
  }

  async function applyRemote(d) {
    const local = (await store.all()).find(r => r.id === d.id);
    const tomb = map('tombs')[d.id];
    if (tomb && tomb >= d.updatedAt) return false;
    if (d.deleted) {
      if (local && timeOf(local) <= d.updatedAt) { await store.del(d.id); return true; }
      return false;
    }
    if (local && timeOf(local) >= d.updatedAt) {
      if (timeOf(local) === d.updatedAt) mark('pushed', d.id, d.updatedAt);
      return false;
    }
    const shots = {};
    for (const [step, meta] of Object.entries(d.shots || {})) {
      const mine = local && local.shots && local.shots[step];
      if (mine && sigOf(mine) === meta.sig) { shots[step] = { ...meta, blob: mine.blob, remote: mine.remote }; }
      else {
        const p = await limit(col('photos').doc(`${d.id}_${step}`).get());
        if (!p.exists || p.data().sig !== meta.sig) return false;               // รูปยังไม่ครบ รอรอบหน้า
        shots[step] = { ...meta, blob: await fromDataURL(p.data().data), remote: true };
      }
      mark('uploaded', `${d.id}_${step}`, meta.sig);
    }
    const { deleted, ...rest } = d;
    await store.put({ ...rest, shots });
    mark('pushed', d.id, d.updatedAt);
    return true;
  }

  function listen() {
    return new Promise(resolve => {
      unsub = col('records').onSnapshot(snap => {
        const docs = snap.docChanges().filter(c => c.type !== 'removed').map(c => c.doc.data());
        enqueue(async () => {
          try {
            let changed = false;
            for (const d of docs) if (await applyRemote(d)) changed = true;
            if (changed) onData();
            ok();
          } catch (e) { sick(e); }
          resolve();
        });
      }, e => { sick(e); resolve(); });
    });
  }

  async function onUser(user) {
    if (unsub) { unsub(); unsub = null; }
    ready = false; root = null;
    if (!user) { set({ status: 'signedout', email: null }); return; }
    if (kv.get('uid', null) !== user.uid) { kv.set('uploaded', {}); kv.set('pushed', {}); kv.set('uid', user.uid); }
    root = fb.firestore().collection('rebarCheck').doc(user.uid);
    set({ status: 'busy', email: user.email, error: null });
    await listen();                 // รับของ cloud ให้เสร็จก่อน
    ready = true;
    await enqueue(() => doPush());  // แล้วค่อยส่งของที่ค้าง
  }

  return {
    state,
    async start() {
      if (!config) return;
      try {
        fb = await loadSdk();
        if (!fb.apps.length) fb.initializeApp(config);
        fb.auth().onAuthStateChanged(u => { onUser(u).catch(sick); });
      } catch (e) { sick(e); }
    },
    async login() {
      if (!fb) return;
      try { await fb.auth().signInWithPopup(new fb.auth.GoogleAuthProvider()); } catch (e) { sick(e); }
    },
    async logout() { if (fb) await fb.auth().signOut(); },
    push: opts => enqueue(() => doPush(opts)),
    removed(id) { if (!config) return; mark('tombs', id, Date.now()); return enqueue(() => doPush()); },
    async compare() {
      if (!root) return [];
      const snap = await limit(col('records').get());
      const cloud = new Map(snap.docs.map(x => [x.data().id, x.data()]));
      const rows = (await store.all()).map(r => {
        const c = cloud.get(r.id); cloud.delete(r.id);
        return { id: r.id, label: r.label, state: !c ? 'ยังไม่ขึ้น' : c.deleted ? 'ถูกลบบน cloud' : c.updatedAt < timeOf(r) ? 'มีแก้ใหม่' : c.updatedAt > timeOf(r) ? 'cloud ใหม่กว่า' : 'ครบ' };
      });
      for (const c of cloud.values()) if (!c.deleted) rows.push({ id: c.id, label: c.label, state: 'มีเฉพาะบน cloud' });
      return rows;
    },
    idle: () => queue,
  };
}
