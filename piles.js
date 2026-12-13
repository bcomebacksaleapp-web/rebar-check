// หาเสาเข็มในโมเดล (แท่งแนวดิ่งเรียวยาว) แล้วตั้งรหัสตามผัง: แถว A,B,C… (A = แถวหน้าตามมุมมองเริ่มต้น) · ต้นที่ 1,2,3… จากซ้าย
export function detectPiles(THREE, root) {
  const out = [], v = new THREE.Vector3();
  root.updateMatrixWorld(true);
  root.traverse(o => {
    if (!o.isMesh) return;
    const pos = o.geometry.getAttribute('position'), idx = o.geometry.index;
    const n = idx ? idx.count : pos.count, parent = new Map(), pts = [], keys = [];
    const find = k => { let r = parent.get(k) ?? k; while (r !== (parent.get(r) ?? r)) r = parent.get(r); parent.set(k, r); return r; };
    for (let i = 0; i < n; i++) {
      v.fromBufferAttribute(pos, idx ? idx.getX(i) : i).applyMatrix4(o.matrixWorld);
      pts.push(v.clone()); keys.push(`${Math.round(v.x * 500)},${Math.round(v.y * 500)},${Math.round(v.z * 500)}`);   // รวมจุดที่ห่างกัน < 2 มม.
    }
    for (let i = 0; i + 2 < n; i += 3) {
      const a = find(keys[i]);
      parent.set(find(keys[i + 1]), a); parent.set(find(keys[i + 2]), a);
    }
    const boxes = new Map();
    pts.forEach((p, i) => { const r = find(keys[i]); if (!boxes.has(r)) boxes.set(r, new THREE.Box3()); boxes.get(r).expandByPoint(p); });
    boxes.forEach(b => {
      const s = b.getSize(new THREE.Vector3()), w = Math.max(s.x, s.z);
      if (w > 0.05 && w < 0.8 && s.y > 2 && s.y > w * 6) out.push({ box: b, c: b.getCenter(new THREE.Vector3()), size: s });
    });
  });
  const rows = [];
  [...out].sort((a, b) => b.c.z - a.c.z).forEach(p => {
    const row = rows.find(r => Math.abs(r.z - p.c.z) < 0.6);
    if (row) row.list.push(p); else rows.push({ z: p.c.z, list: [p] });
  });
  rows.forEach((r, i) => r.list.sort((a, b) => a.c.x - b.c.x).forEach((p, j) => { p.code = `P-${String.fromCharCode(65 + i % 26)}${j + 1}`; }));
  return rows.flatMap(r => r.list);
}
