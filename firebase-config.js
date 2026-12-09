// วาง Web app config จาก Firebase Console (Project settings → General → Your apps → Config)
// ค่านี้ไม่ใช่ความลับ ความปลอดภัยอยู่ที่ Firestore Rules
// ❌ ห้ามวางไฟล์ Service account (มี "private_key") ที่นี่เด็ดขาด
//
// ตัวอย่าง: export const firebaseConfig = { apiKey: '...', authDomain: '...', projectId: '...', appId: '...' };
export const firebaseConfig = null;
