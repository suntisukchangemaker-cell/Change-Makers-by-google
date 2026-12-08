# QA Report — Change makers (CivicHub Unified Platform)

- **วันที่ตรวจ:** 08/12/2026
- **Production:** **https://change-makers.ai.studio**
- **ผู้ตรวจ:** QA Lead (SubQ Savant)
- **Repo:** `/home/sun/projects/Change-Makers-by-google`
- **เอกสารตั้งต้น:** `.aistudio/artifacts/brain/af41d65f-.../spec_requirement.md` (ตามที่ผู้ใช้กำหนด), `.aistudio/chat-log.md`, `security_spec.md`, SRS 4 ระบบใน `public/assets/aistudio/`

> **อัปเดต 08/12/2026 (commit `32f148a`):** โค้ดใน repo ถูกแก้ไขหลายรายการหลังรายงานฉบับแรก (rules, server, App, dependency) โดยเฉพาะ P1-01..04, P1-06..07 และ P2 หลายข้อถูกแก้แล้ว — **ให้อ่าน §14 ประกอบ**: §7–§8 เป็น baseline เดิม ณ ตอนตรวจแรก ส่วน §14 คือสถานะล่าสุด ณ HEAD และ production ยังรันบิลด์เก่าอยู่ (ดู §14.1)

---

## 1. สรุปผู้บริหาร (Executive Summary)

โปรเจกต์คือแพลตฟอร์ม **4 ระบบ** บน React 19 + Vite + Tailwind v4 + Firebase (Auth/Firestore) และ Express server สำหรับ Vault crypto/rate-limit:

| ระบบ | Route | บทบาท |
| :-- | :-- | :-- |
| เว็บข่าว (News) | `/`, `/news`, `/news/{slug}` | อ่านข่าว/กิจกรรมสาธารณะ |
| กิจกรรม MICE | `/events`, `/events/{id}`, `/events/{id}/pass` | ลงทะเบียน, QR Pass, เช็กอิน |
| พื้นที่ทีม CMS | `/hub` | โพสต์, บอร์ด/Thread, โปรเจกต์, จัดการอีเวนต์, ทีม |
| Vault | `/vault` | คลังรหัสผ่านทีม เข้ารหัส AES-256-GCM |

**ผลโดยรวม:** production เปิดให้บริการปกติและ flow สาธารณะทำงานได้จริง แต่พบ **ข้อบกพร่องระดับ P1 จำนวน 7 รายการ** ส่วนใหญ่อยู่ที่ช่องว่างการบังคับสิทธิ์ของ Firestore Rules และ Vault API, ความถูกต้องของยอดผู้เข้าร่วมอีเวนต์ และความพร้อมของ build/test บนเครื่องใหม่

**จุดที่น่ากังวลที่สุด 3 อันดับแรก:**

1. **ผู้ใช้ที่ล็อกอินสามารถแจกแจง invite code ของทุกองค์กรได้** แล้วใช้ code นั้นเข้าร่วมองค์กรใดก็ได้ (`org_invites` list + การที่ผู้ใช้ทั่วไปตั้ง global role ของตัวเองเป็น `member` ได้)
2. **ผู้ใช้ที่ล็อกอินคนใดก็ได้แก้ `activeCount` ของอีเวนต์สาธารณะได้โดยตรง** (±1) → ปล่อยที่นั่งเกิน / บล็อกที่นั่ง / ยอดไม่ตรงกับรายชื่อจริง
3. **`POST /api/vault/reveal` ไม่ตรวจสมาชิกภาพองค์กรหรือสิทธิ์โฟลเดอร์เลย** ตรวจแค่ token + อายุ auth + rate limit และไม่ตรวจว่า `auditLogId` มีจริงหรือเป็นของผู้เรียก → ขัดกับ NFR-01 และข้อ 7.3 ของ SRS ที่ระบุว่า "สิทธิ์ถูกตรวจที่เซิร์ฟเวอร์ทุกคำขอ"

**Quality Gates บนเครื่อง:** `vite build` ผ่าน, `eslint firestore.rules` ผ่าน, แต่ `npm install` ล้มด้วย ERESOLVE, `npm test` และ `tsc --noEmit` ล้มเพราะขาด `@testing-library/dom` (เมื่อติดตั้งเพิ่มแบบ no-save แล้ว เทสต์ผ่าน 37/37)

---

## 2. ระดับความรุนแรง

| ระดับ | ความหมาย |
| :-- | :-- |
| **P1** | ความปลอดภัย/สิทธิ์/ข้อมูลสูญหาย/เพดานจำนวน หรือไม่สามารถรัน/เทสต์ได้ → ต้องแก้ก่อนปล่อย |
| **P2** | ฟังก์ชันหลักผิด/ขัดสเปก/ข้อมูลไม่สอดคล้อง/ประสิทธิภาพ |
| **P3** | ความสะดวกใช้งาน, คุณภาพโค้ด, a11y, SEO, เอกสาร |

เครื่องหมายหลักฐาน: ✅ ตรวจแล้วผ่าน · ❌ ตรวจแล้วไม่ผ่าน · 🕵 ตรวจจากโค้ด · ⏳ ยังไม่ได้ทดสอบ (ต้องใช้บัญชี/env)

---

## 3. เอกสารอ้างอิงและบริบท

โปรเจกต์มีเอกสารหลายรุ่นซึ่งไม่ตรงกัน:

| รุ่น | ไฟล์ | เนื้อหา |
| :-- | :-- | :-- |
| A (3 เว็บ รวมบัญชี) | `brain/af41d65f-.../spec_requirement.md` | Portal/Org/Vault, campaigns, ProjectTask ครบทุกฟิลด์, PDPA, 24 ชม., KeePass/TOTP, Drive/Calendar workspace |
| B (MVP blueprint) | `brain/1e42f626-.../spec_requirement.md` | 3 เว็บ + Multi-Org, US-01..08, 24 ชม., Google Calendar sync |
| C (ประวัติคำสั่ง) | `.aistudio/chat-log.md` | คำสั่งจริงตลอดการพัฒนา รวมคำสั่งล่าสุด "เขียน web ใหม่ตาม SRS 4 ระบบ" |
| D (4 ระบบ) | `public/assets/aistudio/SRS...Change_makers__4...md` | สเปกที่ตรงกับ production มากที่สุด: News/CMS/MICE/Vault, Flow Stage, OD-01..10 |
| E (ความปลอดภัย) | `security_spec.md` | Data invariants, Dirty Dozen |
| F (โค้ดจริง) | repo + production bundle | สิ่งที่ deploy อยู่จริง |

**ข้อสรุปสำคัญ:** production รันโค้ดรุ่น 4 ระบบ (SRS D) ขณะที่ `spec_requirement.md` รุ่น A ซึ่งถูกระบุว่า "Current Implementation" จริง ๆ แล้วเป็นรุ่นก่อนการ rebuild และมีหลายข้อที่ถูกแทนที่แล้ว (เช่น ไม่มี payment แล้ว, ไม่มี Drive/Calendar workspace ใน MVP, ยกเลิกได้ถึงเวลาเริ่ม ไม่ใช่ 24 ชม. ก่อน). รายงานนี้จึงยึด **โค้ดจริง + SRS D** เป็นหลัก และเทียบกับ A/B/chat-log ทุกจุดที่แตกต่าง

Production bundle ที่ตรวจ: `/assets/index-RD7oqZc5.js` (1,282,377 ไบต์) มีชุดฟีเจอร์ตรงกับ source ปัจจุบัน (ตรวจ string ของฟีเจอร์สำคัญ: `[[รูปที่`, `ยกเลิกการลงทะเบียน`, `staffUids`)

---

## 4. Quality Gates

| Gate | คำสั่ง | ผล | หลักฐาน |
| :-- | :-- | :-: | :-- |
| ติดตั้ง dependencies | `npm install` | ❌ | `ERESOLVE`: root `esbuild@^0.25.0` ขัดกับ `vite@8.4.1` ที่ต้องการ `esbuild@^0.27||^0.28`; ต้องใช้ `--legacy-peer-deps` |
| ติดตั้ง (workaround) | `npm install --legacy-peer-deps` | ✅ | 538 packages |
| Test | `npm test` | ❌ | `PlatformFlows.test.tsx` ล้ม: `Cannot find module '@testing-library/dom'`; 3 ไฟล์ผ่าน 25 เคส |
| Test (หลังติดตั้ง `@testing-library/dom` แบบ no-save) | `npm test` | ✅ | **4 ไฟล์ / 37 เคสผ่านทั้งหมด** |
| Typecheck | `npm run lint` (`tsc --noEmit`) | ❌ → ✅ | ล้มด้วย `fireEvent`/`screen` ไม่ถูก export (root cause เดียวกัน); ผ่านหลังติดตั้ง dependency ที่ขาด |
| Build | `npm run build` | ✅ | 1,728 modules, JS 1,282 kB (gzip 369 kB) — มีคำเตือน chunk > 500 kB |
| Firestore Rules lint | `npx eslint firestore.rules` | ✅ | ไม่มี error |
| Start production | `NODE_ENV=production PORT=3199 node server.ts` | ✅ | เริ่มทำงานบน Node v22.23.2 (type stripping) |

> หมายเหตุ: ไม่ได้แก้ไฟล์โปรเจกต์ใด ๆ; `@testing-library/dom` ติดตั้งแบบ `--no-save` เพื่อรันเทสต์เท่านั้น และลบ `package-lock.json` ที่ npm สร้างออกแล้ว

---

## 5. Production Smoke Test

ทดสอบ live เมื่อ 08/12/2026 บน https://change-makers.ai.studio:

| หัวข้อ | ผล | หลักฐาน |
| :-- | :-: | :-- |
| หน้าแรก `/` และฟีดข่าว | ✅ | แสดงโพสต์, ตัวกรองหมวด/แท็ก, กิจกรรมที่กำลังจะมาถึง (หลังโหลด 2 วิ) |
| `/events` | ✅ | แสดงการ์ดอีเวนต์และยอดที่นั่ง |
| `/events/{id}` | ✅ | รายละเอียด, Google Calendar link (เวลา UTC ถูกต้อง `20261220T020000Z/20261220T050000Z`, `ctz=Asia/Bangkok`) |
| `/events/{id}/pass` ตอนไม่ล็อกอิน | ✅ | เปิด Auth modal กลับไปหน้า login |
| `/news/{slug}` deep link | ✅ | เปิดบทความ, ตั้ง `document.title`, แสดง linked event |
| `/news/unknown` | ✅ | หน้า 404 "ไม่พบเนื้อหา" |
| `/hub`, `/vault` ตอนไม่ล็อกอิน | ✅ | แสดงข้อความต้องล็อกอิน / ไม่มีสิทธิ์ |
| `/join/{code}` ตอนไม่ล็อกอิน | ✅ | หน้าเชิญ + ปุ่มล็อกอิน |
| ปุ่มแชร์ข่าว | ✅ | กดแล้วเปลี่ยนเป็น "คัดลอกลิงก์แล้ว" |
| ปุ่ม "เพิ่มลง Google Calendar" | ✅ | เปิด URL ปฏิทินพร้อมชื่อ/เวลา/สถานที่ |
| Mobile 360px (5 หน้า) | ✅ | `scrollWidth == clientWidth == 360` ไม่มีแนวนอนล้น |
| Console error/warning | ✅ | 0 รายการระหว่าง smoke test |
| axe-core WCAG 2 A/AA (หน้าแรก, events, article; guest) | ✅ | 0 violations |
| `/api/health` | ⚠️ | 200 OK แต่เปิดเผย `projectId`, `databaseId`, `adminEmail` |
| Security headers | ❌ | ไม่มี CSP, HSTS, X-Frame-Options/frame-ancestors, X-Content-Type-Options; มี `x-powered-by: Express` |
| Compression | ❌ | ไม่มี gzip/br แม้ส่ง `Accept-Encoding` → JS 1.28 MB ทุกครั้ง |
| Cache ของ hashed asset | ❌ | `cache-control: private, max-age=0` + `Expires` อดีต → โหลดซ้ำทุกครั้ง |
| Unknown API route | ❌ | `/api/does-not-exist` → **200 text/html** (index.html) ไม่ใช่ 404 JSON |
| `robots.txt`, `sitemap.xml` | ❌ | คืน index.html 200 (ไม่มีไฟล์จริง) |
| `/api/vault/*` ไม่มี token | ✅ | 401 `{"error":"Unauthorized"}` |

---

## 6. สิ่งที่ผ่านและควรเก็บไว้ (Strengths)

- Firestore Rules มี **default-deny** และแยก PII (`users_private`) ออกจากข้อมูลสาธารณะ
- Vault แยก ciphertext ไว้ `vault_secrets` (list: false), เข้ารหัส AES-256-GCM พร้อม HKDF แยก key ต่อ org, AAD ผูก `orgId:keyVersion`, IV สุ่ม 12 ไบต์ทุกครั้ง
- Reveal มี no-store header, ต้อง re-auth ≤ 5 นาที, rate limit 10/นาที, audit log แบบ append-only (Rules ห้าม update/delete)
- บอร์ด `#ทั่วไป` ถูกล็อกไม่ให้เปลี่ยนชื่อ/เก็บถาวร/ลบ และมีเพดาน 10 กระดาน (ตรรกะหลัก)
- Thread 1 ชั้นถูกบังคับทั้ง UI และ Rules (`parent.parentId == null`)
- QR token สุ่ม 128 บิต, ลงทะเบียนแบบ transaction กันที่นั่งเกิน, เช็กอินซ้ำแจ้งเวลาเดิม
- มาตรฐานวันที่ `dd/mm/yyyy` + `HH:mm` เขต `Asia/Bangkok` และมี unit test
- Validation รูปภาพ 5 MiB, ตัด EXIF ด้วย canvas re-encode, sanitizer กัน XSS และมี test ครอบคลุม
- Mobile-first 360px ไม่ล้นแนวนอนจริงบน production, touch target ส่วนใหญ่ ≥ 44px
- ไม่มีการส่งอีเมล/ข้อความยืนยัน (ตรงตามคำสั่ง)

---

## 7. Defect Log

### 7.1 P1 — High (7 รายการ)

#### P1-01 · SEC · การแจกแจง invite code และเข้าร่วมองค์กรใดก็ได้
- **หลักฐาน 🕵:** `firestore.rules` L56-60 (`isTeamStaffGlobal`), L472-474 (`org_roles` list), L561-563 (`org_invites` list), L577-579 (`users_public` list), L475-496 (ผู้ใช้ปรับ `org_roles/{uid}` ของตนจาก `web_member` → `member` ได้เมื่อสร้าง primary org)
- **ผลกระทบ:** ผู้ใช้ล็อกอินคนใดก็ได้สร้างองค์กรของตัวเอง (flow ปกติใน UI) → global role กลายเป็น `member` → query `org_invites` ทั้ง collection ได้ → นำ code ที่ยัง active ไป `/join/{code}` เพื่อเข้าเป็นสมาชิกองค์กรอื่นได้ (แล้วได้สิทธิ์บอร์ด/อีเวนต์/Vault ขององค์กรนั้นตาม role member) รวมถึงอ่าน `org_roles` และ `users_public` ของทุกคน (email/displayName)
- **คาดหวัง:** invite ต้องเข้าถึงได้เฉพาะ lead/admin ขององค์กรนั้น; list ต้องผูกกับ orgId ที่เป็นสมาชิก
- **แก้ไข:** เปลี่ยน `org_invites` list เป็น `isOrgLeadOrAdmin(existing().orgId)`; จำกัด `org_roles` list/`users_public` list ให้แอดมินหรือสมาชิกองค์กรที่เกี่ยวข้อง; พิจารณาไม่ให้ผู้ใช้ทั่วไป อ่าน invite doc ได้เมื่อไม่ใช่สมาชิก (ใช้ server-side join ตรวจ code แทน)

#### P1-02 · SEC · ใครก็ได้ที่ล็อกอินแก้ `activeCount` ของอีเวนต์ได้
- **หลักฐาน 🕵:** `firestore.rules` L789-817 โดยเฉพาะ branch L807-816: `isSignedIn() && diff.hasOnly(['activeCount','updatedAt']) && activeCount ±1 && flowStage in ['public','members_portal'] ...`
- **ผลกระทบ:** `web_member` ที่ไม่มีสิทธิ์ใด ๆ ก็ลด `activeCount` ของอีเวนต์สาธารณะได้เรื่อย ๆ (ปลดที่นั่ง → คนสมัครเกิน capacity) หรือเพิ่มจนเต็ม (denial of registration) โดยไม่ต้องมี registration
- **คาดหวัง:** การเปลี่ยน `activeCount` ต้องเกิดคู่กับการสร้าง/ยกเลิก registration เท่านั้น
- **แก้ไข:** ลบบรานช์นี้ออก แล้วพึ่ง `getAfter(...activeCount)` ในกฎของ registrations (มีอยู่แล้ว) หรือย้ายการนับที่นั่งไป server-side transaction/RPC

#### P1-03 · SEC · Vault reveal API ไม่ตรวจสิทธิ์ผู้เรียก
- **หลักฐาน 🕵:** `server.ts` L134-217: ตรวจ `verifyBearerUser` → `auth_time ≤ 300s` → rate limit → ตรวจแค่ว่ามี `orgId`, `itemId`, `encryptedPassword`, `iv`; **ไม่เคยอ่าน `vault_folders`/`vault_items` เพื่อตรวจสิทธิ์** และไม่ตรวจว่า `auditLogId` มีจริง เป็นของ org/ผู้เรียก หรือเป็น action reveal
- **ผลกระทบ:** ขัด NFR-01 และ SRS 7.3 ("สิทธิ์ถูกตรวจที่เซิร์ฟเวอร์ทุกคำขอ") ผู้ใช้ที่ล็อกอินแต่ไม่มีสิทธิ์ org (หรือถูกถอด/ถูกลด role เป็น editor) ยังถอดรหัส ciphertext ที่ตนถืออยู่ได้; audit log ปลอมได้; client ที่ถูกแก้สามารถเรียก decrypt โดยไม่ผ่าน UI/folder ACL
- **คาดหวัง:** เซิร์ฟเวอร์ต้องโหลด folder/item จาก Firestore (admin SDK), ตรวจ membership + `use` ขึ้นไป, บันทึก audit ที่ server, และถอดรหัสเฉพาะ ciphertext ของ item นั้น
- **แก้ไข:** รับ `itemId` + `orgId` จาก client, อ่าน secret จาก Firestore ฝั่ง server, ตรวจ `canReadVaultFolder` ด้วยข้อมูลจริง, เขียน audit log ฝั่ง server (fail-closed), แล้วค่อยถอดรหัส

#### P1-04 · SEC · Master key สำรองแบบ hardcode
- **หลักฐาน 🕵:** `serverCrypto.ts` L3-8: `VAULT_ENCRYPTION_KEY || 'civichub-dev-vault-master-key-change-in-prod'`
- **ผลกระทบ:** ถ้า Cloud Run ไม่ได้ตั้ง env นี้ ข้อมูล Vault ทั้งหมดจะถูกเข้ารหัสด้วย key ที่เปิดเผยใน source → ถอดรหัสได้โดยใครก็ตามที่มี ciphertext (และยังถอดข้อมูลเก่าไม่ได้ถ้าเปลี่ยน key ภายหลัง)
- **คาดหวัง:** fail-closed เมื่อไม่มี key ใน production
- **แก้ไข:** throw ถ้าไม่มี `VAULT_ENCRYPTION_KEY` เมื่อ `NODE_ENV === 'production'`; ตรวจ secret ใน Cloud Run; พิจารณา Secret Manager/KMS (SEC-VAULT-01)

#### P1-05 · DATA · ลบโฟลเดอร์ Vault ทำให้ item/secret เข้าไม่ถึงถาวร
- **หลักฐาน 🕵:** `VaultWorkspace.tsx` L640-667 (`deleteDoc` โฟลเดอร์เท่านั้น; modal แค่เตือน) + `firestore.rules` L986-1008 (`canReadVaultFolderById` ต้องมี folder อยู่จริง)
- **ผลกระทบ:** เมื่อ admin ลบโฟลเดอร์ที่มีรายการอยู่ item และ ciphertext ยังอยู่ใน DB แต่ไม่มีวันเปิดได้อีก → ข้อมูลสูญหายถาวร
- **แก้ไข:** บล็อกการลบเมื่อยังมี item (หรือ cascade ลบ/ย้ายก่อน), ทำ soft delete ของโฟลเดอร์, เพิ่ม transaction ตรวจจำนวน item

#### P1-06 · BUILD · `npm install` ล้มด้วย ERESOLVE
- **หลักฐาน ❌:** `npm error Conflicting peer dependency: esbuild@0.28.2` — root `esbuild@^0.25.0` vs `vite@8.4.1` (peer `^0.27||^0.28`)
- **แก้ไข:** อัปเดต/ลบ direct `esbuild` dependency ให้ตรงกับ vite หรือใช้ `overrides`; commit lockfile ที่ตรงกับ package manager ที่ใช้จริง

#### P1-07 · TEST · Test suite และ typecheck ล้มบน clean install
- **หลักฐาน ❌:** `npm test` → `Cannot find module '@testing-library/dom'`; `tsc --noEmit` → `fireEvent`/`screen` ไม่ถูก export
- **ผลกระทบ:** gate ใน CI/เครื่องใหม่ใช้ไม่ได้ และ spec อ้างว่ามีเทสต์ครบ
- **แก้ไข:** เพิ่ม `@testing-library/dom` ใน devDependencies (หรือ pin `@testing-library/react` ให้สอดคล้อง), รันเทสต์ซ้ำใน CI

---

### 7.2 P2 — Medium

#### P2-01 · SEC · เพดาน 10 กระดานถูกข้ามได้
- **หลักฐาน 🕵:** `firestore.rules` L664-678: create ตรวจเพียง `getAfter(...).activeBoardCount <= 10` แต่ไม่บังคับว่าค่าเพิ่มขึ้น 1
- **ผลกระทบ:** lead/admin สร้างกระดานใหม่โดยไม่เพิ่ม counter ได้เรื่อย ๆ (หรือ client ที่ถูกแก้) → เกิน 10
- **แก้ไข:** บังคับ `getAfter.activeBoardCount == get.activeBoardCount + 1` (และตรวจใน board update/archive เช่นเดิม)

#### P2-02 · SEC · Invite expiry ไม่ถูกบังคับใน Rules และ invite ไม่มีวันหมดอายุโดยปริยาย
- **หลักฐาน 🕵:** `firestore.rules` L529-548 ตรวจ `isActive` แต่ไม่ตรวจ `expiresAt`; `HubProjectsView.tsx` L126-140 สร้าง invite โดยไม่มี `expiresAt`; code เป็น `inv_<orgId 10 ตัว>_<random 6 ตัว>` (~31 บิต) และไม่มี rate limit การเดา
- **แก้ไข:** ตรวจ `expiresAt > request.time` ใน Rules; กำหนดอายุ 1/7/30 วันตาม spec; เพิ่มปุ่มปิดใช้งาน; พิจารณา UUID/token ยาวขึ้น

#### P2-03 · SEC · Rate limit อยู่แค่ในหน่วยความจำ instance เดียว และ board limit บังคับฝั่ง client
- **หลักฐาน 🕵:** `server.ts` L35-36, `serverCrypto.ts` L82-121 (Map in-memory); `CmsBoardsView.tsx` L468-481 เรียก API ก่อนส่ง แต่ Rules ไม่มีการจำกัดอัตรา → เขียน SDK ตรงได้ไม่จำกัด
- **แก้ไข:** ใช้ shared store (Redis/Firestore) หรือ App Check/Cloud Armor; สำหรับ board ทำ server-side enforcement ถ้าต้องการจริง

#### P2-04 · SEC · ไม่มี Security Headers
- **หลักฐาน ❌ (production):** ไม่มี `Content-Security-Policy`, `Strict-Transport-Security`, `X-Frame-Options`/`frame-ancestors`, `X-Content-Type-Options`, `Referrer-Policy`; มี `x-powered-by: Express`
- **ผลกระทบ:** เสี่ยง clickjacking หน้า login/Vault, XSS escalation, MIME sniffing
- **แก้ไข:** เพิ่ม helmet หรือตั้ง header เองใน Express (และปิด `x-powered-by`), เพิ่ม CSP ที่รองรับ Firebase/Google Fonts

#### P2-05 · SEC · การเปิดเผยข้อมูล/PII กว้างเกินจำเป็น
- **หลักฐาน 🕵/❌:** `organizations` get = ทุกคนที่ล็อกอิน (rules L500-502); `org_tags` อ่านได้ทุกคน (L645-647); `org_roles` list/`users_public` list = team staff global (L472-474, L577-579); `/api/health` คืน `adminEmail`, `projectId`, `databaseId` (server.ts L72-82; เห็นจริงบน production)
- **แก้ไข:** จำกัด get/list ตามความจำเป็นของ UI; ลบ adminEmail ออกจาก health; พิจารณา mask project metadata

#### P2-06 · DATA · ยอดผู้เข้าร่วมอีเวนต์ไม่ถูก reconcile และ seed เป็นค่าสมมติ
- **หลักฐาน 🕵/❌ (production):** `seedData.ts` L73-153 ใส่ `activeCount: 18/12/24` เป็นค่าสมมติ; production แสดง "เหลือ 32/50" ซึ่งตรงกับ 50−18 ของ seed และไม่พบกลไก reconcile `activeCount` จาก registrations จริง; admin ลบ registration ได้ (rules L908) โดยไม่ลด `activeCount`
- **ผลกระทบ:** ที่นั่งเหลือผิด, รับเกิน/รับไม่ได้, ตัวเลขบนหน้า public ไม่จริง
- **แก้ไข:** คำนวณจาก registrations (transaction/callable), เพิ่ม reconcile ตอนเปิดหน้า, ลบ seed counts, บังคับ delete registration ให้ปรับ count ใน transaction

#### P2-07 · DATA · Seed data ล้มเงียบและขัด Rules ปัจจุบัน
- **หลักฐาน 🕵:** `seedData.ts` L350 เขียน event ด้วย `activeCount != 0` แต่ Rules create บังคับ `activeCount == 0` (L787) → ถูกปฏิเสธ; ทุก write มี `.catch(() => undefined)` (L342,350,358,366,384,405,436) → ไม่มีสัญญาณเตือน
- **แก้ไข:** ตั้ง seed events เป็น `activeCount: 0`, log error แทนกลืน, ทำ idempotent seed ที่ตรวจ rules

#### P2-08 · FUNC · `/hub/projects` เปิดแท็บกระดานแทนโปรเจกต์
- **หลักฐาน 🕵:** `App.tsx` L202-222: path ใด ๆ ใต้ `/hub/` ที่ไม่มี `?tab` → `boards`; `CmsBoardsView` L1054 เรียก `onNavigateToProjects()` → `navigateToPath('/hub/projects')`
- **ผลกระทบ:** ลิงก์ "เปิดดูในหน้าโครงการ" หลังส่งข้อความเข้า Project ไปผิดแท็บ
- **แก้ไข:** รองรับ `/hub/projects` (และ `/hub/team`, `/hub/posts`) ใน `parseLocation` หรือเปลี่ยนไปใช้ `?tab=projects`

#### P2-09 · FUNC · Fallback ให้ทุกคนเป็นสมาชิก org หลักจำลอง + activeOrg ค้าง
- **หลักฐาน 🕵:** `App.tsx` L610-642: ถ้า `globalRole !== 'web_member'` และยังไม่มี membership ของ `DEFAULT_ORG_ID` จะ unshift entry พร้อม role = globalRole; L653-657: `setActiveOrgId(prev)` ไม่รีเซ็ตเมื่อ prev ยังอยู่ใน entry → ผู้สร้าง org ของตัวเองอาจถูกพาเข้า org หลัก
- **ผลกระทบ:** UI แสดง workspace องค์กรที่ไม่มีสิทธิ์จริง (การอ่านเขียนถูก Rules บล็อก) และสลับ org ผิด; เป็นการหลอกสิทธิ์ระดับ UI
- **แก้ไข:** จำกัด fallback เฉพาะ platform admin (หรือลบ), เลือก active org จาก primaryOrgId เป็นค่าเริ่มต้น

#### P2-10 · FUNC · member เปิดแก้ไขอีเวนต์ที่เผยแพร่ได้ แต่บันทึกถูก Rules ปฏิเสธ
- **หลักฐาน 🕵:** `MiceWorkspace.tsx` L1525-1533 แสดงปุ่มแก้ไขเมื่อ `createdByUid == currentUid`; L548-550 บังคับ `targetStage = 'draft'` ให้ member; `firestore.rules` L801-806 อนุญาต member แก้เฉพาะ existing `draft`
- **ผลกระทบ:** ผู้ใช้แก้ข้อมูลแล้วกดบันทึกซ้ำ ๆ ไม่สำเร็จ (งานหาย)
- **แก้ไข:** ซ่อน/ปิดปุ่มเมื่อไม่ใช่ draft หรือให้สิทธิ์สอดคล้องกัน; แสดงข้อความชัดเจน

#### P2-11 · FUNC · กล้องสแกน QR ใช้ roster เก่า (stale closure)
- **หลักฐาน 🕵:** `MiceWorkspace.tsx` L231-280: effect deps `[cameraActive, targetManageEvent?.id]` แต่ `handleProcessQrCheckIn`/`roster` ถูกจับตอนเปิดกล้อง; ถ้า roster โหลดช้าจะขึ้น "ไม่พบบัตรลงทะเบียนนี้"
- **แก้ไข:** ใช้ `useRef` เก็บ roster/handler ล่าสุด หรือเพิ่ม roster ใน deps อย่างระวัง (ไม่ให้กล้องรีสตาร์ท)

#### P2-12 · FUNC · เธรดแสดงคำตอบไม่ครบเมื่อเกิน 50 ข้อความ
- **หลักฐาน 🕵:** `CmsBoardsView.tsx` L84, L220-237 โหลดแค่ 50 ข้อความล่าสุด; L321-329 กรอง replies จาก messages ที่โหลดเท่านั้น
- **ผลกระทบ:** เปิด thread แล้วไม่เห็นคำตอบเก่า ทั้งที่ตัวนับบน root สูงกว่า
- **แก้ไข:** subscribe replies ของ root แยก (query `parentId == rootId`) หรือโหลดต่อจนครบ

#### P2-13 · FUNC · HubProjectsView ขาดฟิลด์/ความสามารถหลักของ ProjectTask และไม่ตรวจช่วงวันที่
- **หลักฐาน 🕵:** `HubProjectsView.tsx` L88-113 สร้างได้แค่ title/priority/status/วันที่; ไม่มี description, assignee 0..N, capacity checkbox, location, meetingLink, pricing, edit modal, delete, board/list view; และไม่ตรวจ `endDate >= startDate` (Rules L391-407 ก็ไม่ตรวจ)
- **อ้างอิง:** spec_requirement 4.1 และ chat-log (คำขอ capacity/assignee 0..N)
- **แก้ไข:** ทำฟอร์ม/โมดัลครบหรือยืนยันลด scope; เพิ่ม validation ทั้ง client และ Rules

#### P2-14 · SPEC · MICE ขาดฟีเจอร์ตาม spec รุ่น 3 เว็บ
- **หลักฐาน 🕵:** ไม่มี walk-in, undo check-in, ค้นหาด้วย email/LINE/ticket, คอลัมน์ CSV (email/phone/LINE/source/ticket), PDPA consent, บังคับกรอกชื่อ-นามสกุล/LINE ID, ดาวน์โหลด QR เป็น PNG, รหัสตั๋ว `CH-XXXXXX` (`grep` ไม่พบทั้งหมด)
- **หมายเหตุ:** บางรายการ (walk-in/undo/PDPA/รหัส CH) ไม่ได้อยู่ใน SRS 4 ระบบ → ต้องให้ product ตัดสินว่าจะเอากลับหรือตัดจาก spec
- **แก้ไข:** อัปเดต spec ให้ตรง version หรือทำฟีเจอร์คืน; minimum ที่ควรมีคือ CSV ตามข้อกำหนดจริงและ PDPA ถ้าเก็บ PII

#### P2-15 · SPEC · Vault ขาดฟีเจอร์ตาม spec รุ่น 3 เว็บ
- **หลักฐาน 🕵:** ไม่มี KeePass import/export (`.kdbx`/`.xml`), TOTP 2FA, password generator/strength meter, per-item permission (มีแค่ folder-level `use/edit`), admin เห็นทุกโฟลเดอร์
- **แก้ไข:** ยืนยัน scope กับ product; ถ้าไม่ทำ ให้แก้ spec และ metadata ให้ตรง

#### P2-16 · SPEC · หน้าจัดการทีมขาดฟีเจอร์
- **หลักฐาน 🕵:** `HubProjectsView.tsx` L154-269: invite ไม่มีอายุ/ปิดใช้งาน/ลบ, ไม่มีจัดการ global role (`org_roles`), ไม่มีตั้ง `googleCalendarId`, ไม่มีปุ่มลบสมาชิก (มีแค่เปลี่ยน role)
- **อ้างอิง:** spec 4.6

#### P2-17 · SPEC · ไม่มี PDPA consent flow
- **หลักฐาน 🕵:** `grep pdpa` พบแค่ `types.ts` และข้อความใน seed post; ไม่มี UI/การบันทึก `pdpaAccepted` ก่อนสมัคร
- **อ้างอิง:** spec 3.3 และ chat-log (ผู้ใช้ยืนยันต้องการหน้าจอ PDPA ก่อนสมัครครั้งแรก)
- **แก้ไข:** เพิ่ม bottom sheet ยอมรับ/ปฏิเสธก่อนลงทะเบียนครั้งแรก และบันทึก version/เวลา; ถ้าตัด scope ต้องแจ้งผู้ใช้

#### P2-18 · SPEC · ความขัดแย้งระหว่างเอกสาร (ต้องตัดสิน)
- ยกเลิกได้ถึงเวลาเริ่ม (SRS D, โค้ดจริง) vs **24 ชม. ก่อนเริ่ม** (spec A/B, chat-log)
- **editor** เข้า Vault ได้ (spec A) vs **ถูกปฏิเสธ** (SRS D, OD-02, โค้ดจริง)
- Google Drive/Calendar workspace (spec A) vs MVP ใช้แค่ลิงก์/`.ics` (SRS D OD-06, โค้ดจริง)
- ระบบชำระเงิน/สลิป/Webhook (chat-log รุ่นก่อน) vs ไม่มี in-scope (SRS D)
- **แก้ไข:** เลือกฉบับเดียวเป็น source of truth แล้วอัปเดตเอกสารอื่น (โดยเฉพาะ `spec_requirement.md` ที่ระบุว่า "Current")

#### P2-19 · PERF · ขนาด bundle/การโหลด/การ query
- **หลักฐาน ❌/🕵:** production ไม่บีบอัด (JS 1.28 MB) และไม่ cache hashed asset; ไม่มี code splitting (chunk > 500 kB เตือน); `App.tsx` subscribe posts/events/projects/tasks/members ทั้งชุดไม่มี limit; รูปหน้าปกเก็บ base64 ในเอกสาร post (ถึง ~160 KB/โพสต์) → ทุกผู้ชมโหลดทุกโพสต์
- **ผลกระทบ:** NFR-04 LCP ≤ 2.5s บน 4G เสี่ยงสูง และค่า Firestore สูงตามจำนวนโพสต์
- **แก้ไข:** เปิด compression + `Cache-Control: public, max-age=31536000, immutable` สำหรับ asset, ใช้ Firebase Storage แทน base64, ใส่ limit/pagination, dynamic import Vault/MICE/CMS

#### P2-20 · API · Unknown API route คืน 200 HTML
- **หลักฐาน ❌ (production):** `/api/does-not-exist` → `200 text/html`; `/api/vault/decrypt` (endpoint รุ่นเก่า) ก็คืน HTML
- **ผลกระทบ:** client/monitoring เข้าใจผิดว่าสำเร็จ; endpoint ที่ถูกลบไม่ส่งสัญญาณ 404
- **แก้ไข:** เพิ่ม `app.use('/api', (req,res)=>res.status(404).json({error:'Not found'}))` ก่อน SPA catch-all

#### P2-21 · REL · Async handlers จำนวนมากไม่มี try/catch
- **หลักฐาน 🕵:** เช่น `CmsBoardsView` L569-619 (edit/delete), `CmsPostsView` L619-631, L633-716 (restore/tag), `VaultWorkspace` L878-982 (share/unshare/restore/move), `HubProjectsView` L67-152 (project/task/invite/role), `MiceWorkspace` L592-606 (cancel event)
- **ผลกระทบ:** เมื่อ Rules ปฏิเสธ/เน็ตหลุด → unhandled rejection, ไม่มีข้อความบอกผู้ใช้, UI ค้าง
- **แก้ไข:** ครอบ try/catch + แจ้ง error (หรือย้ายเป็น helper กลาง)

#### P2-22 · DOC · เอกสารอ้างผลทดสอบไม่ตรงความจริง
- **หลักฐาน 🕵:** `spec_requirement.md` §9 อ้าง **7 ไฟล์ / 47 เคส**; จริงคือ **4 ไฟล์ / 37 เคส** (หลังแก้ dependency) และไม่มี rules/API/E2E test
- **แก้ไข:** อัปเดตเอกสารหรือเพิ่มเทสต์ให้ครบตามที่อ้าง

#### P2-23 · TEST · ช่องว่างการทดสอบระดับ security
- **หลักฐาน 🕵:** ไม่มี `@firebase/rules-unit-testing`, ไม่มีเทสต์ `server.ts` endpoints (เฉพาะ serverCrypto), ไม่มี E2E, ไม่มี test ตาม TC-X-05 (permission sweep)
- **ผลกระทบ:** ช่องโหว่ใน rules (P1-01, P1-02, P2-01) ตรวจไม่เจอโดยอัตโนมัติ
- **แก้ไข:** เพิ่ม rules tests ผ่าน emulator ครอบ Dirty Dozen, supertest สำหรับ Vault API, Playwright E2E อย่างน้อย critical flow

#### P2-24 · DEPLOY · `npm start` ไม่ตั้ง NODE_ENV และไม่มี engines
- **หลักฐาน 🕵:** `package.json`: `start: node server.ts`; `server.ts` L238 ใช้ Vite dev middleware เมื่อ `NODE_ENV !== 'production'` → ถ้า Cloud Run ไม่ได้ inject NODE_ENV จะรันโหมด dev; ไม่มี `engines` (พึ่ง Node 22 type stripping)
- **แก้ไข:** `start: NODE_ENV=production node server.ts` หรือใช้ `cross-env`; ระบุ engines ≥ 22.18

#### P2-25 · DATA/UX · Production แสดง STARTER content ปลอมเมื่อ Firestore ว่าง
- **หลักฐาน ❌/🕵:** query Firestore REST แบบ guest (08/12/2026) พบ `posts` ที่ `flowStage == public` = **0 รายการ** และ `events` public = **0 รายการ**; แต่หน้าเว็บแสดงโพสต์/อีเวนต์ที่เหมือนจริง เพราะ `App.tsx` L969-979 คืน `STARTER_POSTS`/`STARTER_EVENTS` เมื่อ query สำเร็จแต่ว่าง
- **ผลกระทบ:** ผู้ชมเข้าใจว่ามีเนื้อหาจริง กดเข้าไปแล้วเป็นข้อมูล demo ที่ไม่มีในฐานข้อมูล (เช่น ลงทะเบียนอีเวนต์ demo จะล้มเหลว) และทำให้ปัญหาข้อมูลจริงว่างถูกกลบ
- **แก้ไข:** ปิด fallback ใน production หรือติดป้าย “ตัวอย่าง” ชัดเจน; แสดง empty state จริง

#### P2-26 · FUNC · `members_portal` URL ตอน guest ได้ 404 แทนการพาไปล็อกอิน
- **หลักฐาน 🕵:** `postUtils.ts` L212-237 มี `requires_login` แต่สำหรับ guest `App.tsx` subscribe เฉพาะ `flowStage == public` (L732-733) และ Rules ไม่อนุญาตอ่าน `members_portal` โดยไม่ล็อกอิน → `activeArticle` เป็น undefined และจบที่ `not_found` (404) เสมอ; เส้นทาง login-redirect ใน `NewsWeb.tsx` L104-109 จึงเป็น dead path ในทางปฏิบัติ (อีเวนต์ `members_portal` ก็เช่นกัน)
- **คาดหวัง (FR-NEWS-06):** guest เปิด URL ของ `members_portal` → ไปหน้าล็อกอินแล้วกลับมา
- **แก้ไข:** ตรวจสิทธิ์จาก slug/id ผ่าน callable/server หรือแสดงหน้า “ต้องล็อกอิน” เมื่อ path เป็น `/news/{slug}` และยังไม่ล็อกอิน ก่อนตัดสิน 404; หลีกเลี่ยงการเปิดเผยว่ามีโพสต์อยู่หรือไม่สำหรับ `org_members`/`draft`

#### P2-27 · DOC · Artifact ค้างจากรุ่นก่อน
- **หลักฐาน 🕵:** `metadata.json` บรรยาย 3 แอป + campaigns + KeePass; `supabase/schema.sql` 737 บรรทัดและ `@supabase/supabase-js` ใน package.json ทั้งที่ไม่มีโค้ดใช้; `.env.example` มี Supabase/LINE/BANK ที่ server ไม่ใช้; มี spec หลายรุ่นขัดกัน
- **แก้ไข:** ลบ/ย้ายไฟล์ที่เลิกใช้, ทำ `.env.example` ให้ตรง, เก็บ spec รุ่นเก่าไว้ใน archive

---

### 7.3 P3 — Low

| ID | ด้าน | ปัญหา | หลักฐาน | ข้อเสนอ |
| :-- | :-- | :-- | :-- | :-- |
| P3-01 | UX | ปิด Auth modal บนบทความ members-only แล้วค้าง spinner ไม่มีปุ่มใด ๆ | `NewsWeb.tsx` L104-109, L254-263 | แสดงปุ่ม "เข้าสู่ระบบ" ซ้ำ หรือหยุด spinner |
| P3-02 | UX | พิมพ์ค้นหา 1 ครั้ง = push history 1 รายการ (back ยาว) | `NewsWeb.tsx` L229-233 + `App.tsx` L377-388 | ใช้ `replaceState` สำหรับ search |
| P3-03 | SEC/UX | Idle lock ใช้จริงไม่ได้: signOut ทำให้ currentUid เป็น null ก่อน จึงไม่เห็นหน้า lock; กดยืนยันแล้วยกเลิก reauth ก็ปลด lock | `VaultWorkspace.tsx` L190-215, L497-517 | แยก "lock" ออกจาก signOut; คง lock จน reauth สำเร็จ |
| P3-04 | LOG | Audit log บันทึก `reveal` success ก่อนตรวจ reauth/rate limit → log ไม่ตรงความจริง; copy log เป็น best-effort | `vaultClient.ts` L242-257, `VaultWorkspace.tsx` L798-817 | ย้ายการเขียน log ไป server หลังตรวจผ่าน (เชื่อมกับ P1-03) |
| P3-05 | DATA | บันทึก/ย้าย item ไม่ atomic (secret กับ meta แยกกันเขียน) | `VaultWorkspace.tsx` L669-763, L953-982 | ใช้ writeBatch/transaction |
| P3-06 | UX | Admin เห็นเฉพาะโฟลเดอร์ตัวเอง/ที่แชร์ ไม่ครบทุกทีม; Audit tab แสดงเฉพาะ org-admin | `VaultWorkspace.tsx` L290-323, L997-1010; rules L103-108 | กำหนด policy ชัดเจน (admin ดูได้ทุกโฟลเดอร์หรือไม่) |
| P3-07 | UX | รายการอีเวนต์เรียงเก่า→ใหม่รวมอีเวนต์ที่จบแล้วขึ้นก่อน | `MiceWorkspace.tsx` L1037-1039 | เรียง upcoming ก่อน หรือเพิ่มตัวกรอง |
| P3-08 | DATA | 30 วันของถังขยะไม่ถูกบังคับจริง (โพสต์) และไม่มี purge job | `CmsPostsView.tsx` L619-631; `VaultWorkspace` `isItemRestorable` แค่ซ่อน | เพิ่ม scheduled cleanup หรือบังคับตอนกู้คืน |
| P3-09 | DATA | ลบกระดานถาวรทิ้งข้อความลูกไว้ (orphan) | `CmsBoardsView.tsx` L453-466 | ลบ subcollection หรือเก็บ archived แทน |
| P3-10 | UX | "คัดลอกแชท" ขึ้นสำเร็จแม้ clipboard ใช้ไม่ได้ | `CmsBoardsView.tsx` L756-772 | ตรวจ capability/ผลลัพธ์ก่อนแจ้ง |
| P3-11 | UX | Dark mode ไม่จำค่าและไม่ตาม prefers-color-scheme | `App.tsx` L298, L355-357 | เก็บ localStorage / ใช้ media query |
| P3-12 | ROBUST | ฟีดข่าวพังถ้า post ไม่มี `tags` (ข้อมูลเก่า) | `NewsWeb.tsx` L159-170, L634 | ใช้ `post.tags ?? []` |
| P3-13 | SEO | Meta description/og:image/robots ไม่ถูกล้างเมื่อเปลี่ยนบทความ | `NewsWeb.tsx` L111-150 | cleanup คืนค่าเดิมครบ |
| P3-14 | DATA | รูปแทรกที่ marker ถูกลบจากข้อความจะหายเงียบ ๆ | `postContentParser.ts` L139-153 | เตือนก่อนบันทึกเมื่อมี attachment ที่ไม่ถูกวาง |
| P3-15 | DATA | เอกสาร post ใกล้ขีดจำกัด 1 MiB (cover 160K + 10 รูป × 70K + ข้อความ) | `sanitize.ts` L163, `postUtils.ts` L18, rules L230-233 | จำกัด byte รวมหรือย้ายรูปไป Storage |
| P3-16 | A11Y | Modal ไม่มี `role="dialog"`, focus trap, Escape (axe ไม่จับ) | `AuthModal`, `VaultWorkspace`, `CmsPostsView` ฯลฯ | เพิ่ม dialog semantics + focus management |
| P3-17 | UX | AuthModal เก็บ error เก่าเมื่อเปิดใหม่ | `AuthModal.tsx` L62 | reset error ตอนเปิด |
| P3-18 | BUILD | Vite เตือน `__dirname` กับ native config loader; ไม่มี CI config | `vite.config.ts` L22 | ใช้ `import.meta.dirname`; เพิ่ม CI |
| P3-19 | SEC | Soft-deleted public post ยังอ่านได้ผ่าน API จนกว่าจะ purge | rules L605-617 ไม่ตรวจ `deletedAt` | เพิ่มเงื่อนไข `deletedAt == null` สำหรับ non-editor |
| P3-20 | SEC | `staffUids`, `assigneeIds`, `tags`, `links`, `sharedWithUids` ตรวจแค่ขนาด list ไม่ตรวจชนิด/สมาชิกภาพ/ความสอดคล้อง | rules L233-234, L290, L333, L400-401, L416-418 | เพิ่ม validation ระดับ element และ `sharePermissions` ⊆ `sharedWithUids` |

---

## 8. สรุปจำนวน Defects

| ระดับ | จำนวน |
| :-- | :--: |
| P1 | 7 |
| P2 | 27 |
| P3 | 20 |
| **รวม** | **54** |

---

## 9. แผนแก้ไขที่แนะนำ

**Sprint 0 — Release blockers (P1):**
1. Rules: invite/PII scoping (P1-01), event activeCount (P1-02)
2. Server: Vault reveal authorization + server-side audit (P1-03); master key fail-closed (P1-04)
3. Vault folder deletion guard (P1-05)
4. Dependency/lockfile + `@testing-library/dom` ให้ `npm install && npm test && npm run lint` ผ่านบนเครื่องใหม่ (P1-06/07)

**Sprint 1 — Data integrity & correctness (P2):**
5. Board cap exact increment (P2-01), invite expiry (P2-02), rate limit/หัวข้อความปลอดภัย (P2-03/04)
6. Event count reconcile + seed fix (P2-06/07)
7. Routing `/hub/projects`, org fallback, member-edit event, camera stale closure, thread window (P2-08..12)
8. Unknown API 404, compression/cache/code splitting (P2-19/20)

**Sprint 2 — Spec alignment & quality:**
9. ตัดสินใจ spec เดียว (P2-18) แล้วทำ/ตัดฟีเจอร์ที่ขาด (P2-13..17)
10. เพิ่ม rules tests + API tests + E2E (P2-23), แก้เอกสาร (P2-22/25)
11. เก็บ P3 ตามตาราง

---

## 10. ชุดทดสอบที่ควรทำต่อด้วยบัญชีจริง

ยังไม่ได้ทดสอบ เพราะไม่มี test account/credential ในสภาพแวดล้อมนี้:

1. Google / Email / LINE login และ authorized domain ของ production
2. Multi-org: สร้าง primary org, เปิด invite link, สลับ org, ตารางสิทธิ์ USR-01..08 ตาม SRS ข้อ 10.1
3. Posts: draft → reviewRequested → editor publish/unpublish, org_members visibility ข้าม org
4. Boards: thread 1 ชั้น, เพดาน 10, archive/restore/permanent delete, rate limit 21 ข้อความ
5. MICE: ที่นั่งสุดท้ายแบบ concurrent 2 เครื่อง, ยกเลิก, QR check-in ซ้ำ/ผิดอีเวนต์, นอกเวลา, walk-in/undo (ถ้าทำ)
6. Vault: reveal + reauth 5 นาที + rate limit 11 ครั้ง, share/unshare, use vs edit, editor ถูกปฏิเสธ, audit log append-only, clipboard 30 วินาที
7. Rules sweep ด้วย SDK ตรง (TC-X-05) ตาม Dirty Dozen ใน `security_spec.md`
8. Google Calendar/.ics, PDPA, LINE, และ (ถ้าเปิดอีกครั้ง) payment/webhook/slip

---

## 11. ข้อจำกัด

- ไม่มีบัญชีทดสอบ จึงตรวจได้เฉพาะหน้า public และการวิเคราะห์โค้ด/Rules แบบ static
- ไม่ได้ตรวจว่า `firestore.rules` ที่ deploy บน production ตรงกับ repo หรือไม่ (ต้องมี Firebase access)
- ไม่ได้ตรวจ secrets/env ของ Cloud Run (โดยเฉพาะ `VAULT_ENCRYPTION_KEY`) — P1-04 เป็นความเสี่ยงแบบมีเงื่อนไข
- ไม่ได้ทดสอบ Google OAuth/LINE OAuth, Google Calendar/Drive จริง, การส่งอีเมล (ระบบไม่มี), และ performance แบบ lab (Lighthouse)
- การทดสอบ axe ครอบเฉพาะหน้า guest; หน้าใน Vault/Hub ที่ต้องล็อกอินยังไม่ได้ตรวจ a11y
- ระดับที่นั่ง/ยอดผู้สมัครบน production เป็นข้อมูล seed ไม่ใช่ข้อมูลจริงจากผู้ใช้

---

## 12. ภาคผนวก: คำสั่งที่ใช้

```bash
npm install                            # ❌ ERESOLVE
npm install --legacy-peer-deps          # ✅ workaround
npm test                               # ❌ missing @testing-library/dom
npm install -D @testing-library/dom --no-save --legacy-peer-deps
npm test                               # ✅ 37 passed
npm run lint                           # ❌ → ✅ หลังติดตั้ง dependency
npm run build                          # ✅
npx eslint firestore.rules              # ✅
NODE_ENV=production PORT=3199 node server.ts   # ✅
curl -sI https://change-makers.ai.studio        # ตรวจ headers/cache
curl -s  https://change-makers.ai.studio/api/health
```

Live checks ใช้ Playwright MCP: navigate 5 routes ที่ 360px, วัด `scrollWidth/clientWidth`, รัน axe-core, กดปุ่มแชร์, ตรวจ href ของ Google Calendar, เปิด `/events/{id}/pass` และ `/join/{code}` แบบ guest

---

## 13. กรณีตรวจสอบเฉพาะ: "อัปโหลดรูปภาพแล้วไม่เห็นภาพจริง"

**URL ที่แจ้ง:** `https://change-makers.ai.studio/news/คู่มือ-การตั้งค่าและแก้ไขสัญญาณกันขโมยเครือข่ายสมาชิกพรรคประชาชน-_rxbau`
(slug ถอดรหัส: `คู่มือ-การตั้งค่าและแก้ไขสัญญาณกันขโมยเครือข่ายสมาชิกพรรคประชาชน-_rxbau`; suffix `-_rxbau` ตรงกับรูปแบบ `generatePostSlug(title, postId.slice(-6))` ของ CMS รุ่นปัจจุบัน)

### 13.1 สิ่งที่ตรวจพบ

| # | การตรวจ | ผล | หลักฐาน |
| :-: | :-- | :-- | :-- |
| 1 | เปิด URL ด้วย guest (Playwright 1280px) | ❌ **404 "ไม่พบเนื้อหา"** ไม่มี `<img>` บนหน้าเลย | snapshot ของหน้า |
| 2 | Query Firestore REST แบบ guest: `posts` ที่ `flowStage == public` | **0 รายการ** | `documents:runQuery` คืนเฉพาะ `readTime` |
| 3 | Query Firestore REST แบบ guest: `events` ที่ `flowStage == public` | **0 รายการ** | เช่นกัน |
| 4 | หน้าแรก guest แสดงโพสต์/อีเวนต์ | แสดงจริง แต่เป็น `STARTER_POSTS`/`STARTER_EVENTS` จากโค้ด | `App.tsx` L969-979 |
| 5 | Pipeline รูป (parse → sanitize → render) ด้วยรูป data URL | ✅ ทำงานถูกต้องเมื่อมี marker | `parseArticleTextToBlocks('...[[รูปที่ 1]]...')` → `["paragraph","image","paragraph"]`, sanitize คง `data:image/jpeg;base64,...`, round-trip ได้ 1 รูป |
| 6 | Pipeline เมื่อ marker หายจากข้อความ | ❌ รูปถูกทิ้งเงียบ ๆ | `parseArticleTextToBlocks(... ไม่มี marker ..., [img])` → `["paragraph","paragraph"]` (ไม่มี image block, ไม่มี error) |

### 13.2 ข้อสรุปและสาเหตุที่เป็นไปได้

- **สาเหตุที่ยืนยันได้:** โพสต์นี้ยังไม่ถูกมองเห็นจากสาธารณะ (ไม่ใช่ `public`) หรือยังเป็น `draft`/`members_portal`/`org_members`; guest จึงได้ 404 และไม่มีรูปให้เห็น. Production ปัจจุบันไม่มีโพสต์/อีเวนต์ `public` เลย จึงมั่นใจได้ว่าไม่ใช่ปัญหา slug ซ้ำ.
- **ถ้าผู้ใช้ที่ล็อกอิน (admin) ยังไม่เห็นรูปในหน้าโพสต์:** เรียงตามความน่าจะเป็น
  1. รูปแทรกถูกอัปโหลดแล้ว แต่ marker `[[รูปที่ N]]` ถูกตัดออกจากกล่องข้อความ → รูปหายเงียบตอนบันทึก (พิสูจน์แล้วในข้อ 6)
  2. ยังไม่ได้กดบันทึก/อัปเดตสถานะ (autosave ทำงานเฉพาะ `draft` และไม่มีการแก้ที่ยังไม่บันทึก)
  3. ฟอร์มไม่ให้บันทึกเพราะรูปแทรกยังไม่มี alt text และไม่ได้ติ๊ก “ภาพตกแต่ง” (`postUtils.ts` L148-157)
  4. เอกสาร post ใหญ่เกิน 1 MiB (cover ~160 KB + รูปแทรกสูงสุด 10 × ~70 KB + ข้อความ) ทำให้ write ล้มทั้งก้อน
  5. รูปใหญ่เกิน 5 MiB หรือเป็นชนิดที่ไม่รองรับ → ถูกปฏิเสธตั้งแต่ `validateImageFileMetadata`

### 13.3 สิ่งที่ควรทำต่อ (ต้องใช้บัญชี admin)

1. เปิดโพสต์ใน CMS `/hub?tab=posts` ตรวจ **Flow Stage** (ต้องเป็น `public` ถ้าต้องการให้คนนอกเห็น) และตรวจว่ากดบันทึกสำเร็จ.
2. ในกล่องเนื้อหา ตรวจว่ามี marker `[[รูปที่ N]]` ตรงกับรูปในรายการ “รูปแทรกในบทความ”.
3. เปิด DevTools → Console/Network แล้วดูว่ามี error ตอน save หรือรูป `data:image/...` ถูกโหลดหรือไม่.
4. ถ้าต้องการให้ guest เห็น: เผยแพร่เป็น `public` แล้วเปิด URL ซ้ำ; หากยัง 404 ให้ตรวจว่า slug ใน URL ตรงกับ `slug` ในเอกสาร (`-_rxbau`).
5. พิจารณาย้ายรูปไป Firebase Storage และเพิ่ม validation “มีรูปที่ยังไม่ถูกวางในข้อความ” ก่อนบันทึก (แก้ P3-14/P3-15).

---

## 14. Re-audit หลัง commit `32f148a` (08/12/2026)

### 14.1 บริบท

- Commit ล่าสุดที่ตรวจ: `32f148a chore: update dependencies and refine security logic` (แก้ rules/server/App/deps จำนวนมาก) และมี commit `d515184` ที่เก็บรายงาน QA ฉบับนี้
- **Production ยังรันบิลด์เก่า:** HTML production ยังชี้ `assets/index-RD7oqZc5.js` ขณะที่ build ในเครื่อง HEAD คือ `assets/index-BgvHq8Wc.js` → การแก้ไขทั้งหมดใน §14 นี้ **ยังไม่ขึ้น production** จนกว่าจะ deploy ใหม่
- ไฟล์ spec ใน `.aistudio/artifacts/brain/...` ถูกนำออกจาก repo ใน commit นี้แล้ว; เอกสารสเปกที่เหลือใน repo คือ SRS 4 ระบบ (`public/assets/aistudio/`) + `security_spec.md`

### 14.2 Quality Gates ณ HEAD

| Gate | ผล | หลักฐาน |
| :-- | :-: | :-- |
| `npm install` | ✅ | ไม่มี ERESOLVE แล้ว (`esbuild ^0.28`, `@testing-library/dom` ถูกเพิ่ม) |
| `npm test` | ✅ | **5 ไฟล์ / 45 เคสผ่าน** (เพิ่ม `serverApi.test.ts` และ regression tests) |
| `npm run lint` (`tsc --noEmit`) | ✅ | ไม่มี error |
| `npx eslint firestore.rules` | ✅ | ไม่มี error |
| `npm run build` | ✅ | มี code splitting: main 319 kB, firebase vendor 585 kB, แยก Vault/MICE/CMS/Boards เป็น chunk |

### 14.3 สถานะรายการจากรายงานเดิม

| ID เดิม | สถานะ ณ HEAD | หมายเหตุ |
| :-- | :-- | :-- |
| P1-01 invite enumeration / PII list | ✅ **แก้แล้ว** | `org_invites` list = lead/admin ของ org นั้น; `org_roles`/`users_public` list = platform admin |
| P1-02 event `activeCount` tamper | ✅ **แก้แล้ว (มีข้อสังเกต)** | ผูกกับการสร้าง/ยกเลิก registration ผ่าน `getAfter`; แต่ยังมี branch ให้ org admin ตั้งค่าเองได้ (ดู N-03) |
| P1-03 Vault reveal API ไม่ตรวจสิทธิ์ | ✅ **แก้แล้ว** | server ตรวจ membership, item, folder ACL, เขียน audit ฝั่ง server แบบ fail-closed, อ่าน ciphertext จาก Firestore เอง |
| P1-04 master key hardcode | ✅ **แก้แล้ว** | production throw ถ้าไม่มี `VAULT_ENCRYPTION_KEY`; dev ใช้ ephemeral key |
| P1-05 ลบโฟลเดอร์ Vault แล้วข้อมูลหาย | ⚠️ **บางส่วน** | UI ปิดปุ่มลบเมื่อยังมี item ที่โหลดได้ แต่ Rules ยังอนุญาตให้ลบโฟลเดอร์ที่มี item (ดู N-04) |
| P1-06 `npm install` ล้ม | ✅ **แก้แล้ว** | |
| P1-07 test/typecheck ล้ม | ✅ **แก้แล้ว** | |
| P2-01 board 10-cap bypass | ✅ แก้แล้ว | create บังคับ `getAfter == get + 1` |
| P2-02 invite expiry / entropy | ✅ แก้แล้ว | Rules ตรวจ `expiresAtMs`; UI ตั้งอายุ 1/7/30 วัน, เปิด-ปิด, ลบได้; code ใช้ UUID 16 hex |
| P2-03 rate limit in-memory | ⚠️ บางส่วน | ยังเป็น Map ต่อ instance; board limit ยังบังคับฝั่ง client |
| P2-04 security headers | ✅ แก้ในโค้ด | CSP/HSTS/nosniff/Referrer-Policy/ปิด x-powered-by (ยังไม่ deploy) |
| P2-05 metadata/PII exposure | ⚠️ บางส่วน | health endpoint เหลือแค่ ok/backend/configured; org get ถูกจำกัด; `org_tags` ยังอ่านสาธารณะ |
| P2-06 event counts | ⚠️ บางส่วน | seed เป็น `activeCount: 0` แล้ว, tamper ถูกปิด; ยังไม่มี reconcile และ admin ยังตั้ง count เองได้ |
| P2-07 seed ล้มเงียบ | ⚠️ บางส่วน | seed event ใช้ count 0 และ log warning แล้ว แต่ยังมี `.catch` กลืน error หลายจุด |
| P2-08 `/hub/projects` ไปผิดแท็บ | ✅ แก้แล้ว | รองรับ path segment ใน `parseLocation` |
| P2-09 DEFAULT_ORG fallback ปลอม | ✅ แก้แล้ว | fallback เฉพาะ global role `admin`; active org เลือกจาก `primaryOrgId` |
| P2-10 member แก้ event ที่ publish | ✅ แก้แล้ว | ปุ่มแก้ไขฝั่ง creator แสดงเฉพาะ `flowStage === 'draft'` |
| P2-11 camera stale closure | ❌ **ยังเหลือ** | effect deps ยังเป็น `[cameraActive, targetManageEvent?.id]` |
| P2-12 thread ไม่ครบ 50 ข้อความ | ✅ แก้แล้ว | เพิ่ม subscription เธรดแยก (`threadRepliesRemote`) |
| P2-13 ProjectTask ขาดฟิลด์ | ⚠️ บางส่วน | เพิ่ม assignee 0..N, edit/delete, validation วันสิ้นสุด ≥ วันเริ่ม; ยังไม่มี capacityMode/meetingLink/location/pricingType |
| P2-14 MICE gaps | ⚠️ บางส่วน | เพิ่ม PDPA consent แล้ว; ยังไม่มี walk-in, undo check-in, ค้น email/LINE, คอลัมน์ CSV เพิ่ม, QR PNG, รหัส CH-XXXXXX |
| P2-15 Vault gaps | ❌ ยังเหลือ | ไม่มี TOTP, KeePass import/export, password generator, per-item permission |
| P2-16 Team gaps | ⚠️ บางส่วน | เพิ่ม expiry/ปิด-เปิด/ลบ invite, ลบสมาชิก; ยังไม่มีจัดการ global role |
| P2-17 PDPA | ✅ แก้แล้ว (MICE) | ถามความยินยอมก่อนลงทะเบียนครั้งแรก, บันทึก `pdpaAccepted/pdpaVersion/pdpaAcceptedAt` ลง `users_private` |
| P2-18 spec conflicts | ➖ N/A | ไฟล์ spec รุ่นเก่าถูกนำออกแล้ว; ผู้ใช้เปลี่ยนนโยบาย Vault ให้รวม `editor` (ตรงข้าม OD-02 ของ SRS D) ตาม decision ล่าสุด |
| P2-19 performance | ⚠️ บางส่วน | เพิ่ม compression, immutable asset cache, code splitting, query limits; รูป base64 ใน Firestore และ Vault items ยังไม่มี pagination |
| P2-20 unknown API 200 HTML | ✅ แก้แล้ว | `app.use('/api', ...)` คืน 404 JSON |
| P2-21 missing try/catch | ⚠️ บางส่วน | CmsPosts/Vault หลายจุดเพิ่มแล้ว; ยังมีจุดอื่น |
| P2-22 test claims ไม่จริง | ➖ N/A | เอกสารที่อ้างถูกนำออกแล้ว; ปัจจุบันมี 45 เคสจริง |
| P2-23 ไม่มี rules/API/E2E tests | ⚠️ บางส่วน | มี API contract tests (`serverApi.test.ts`) และ UI regression เพิ่ม; **ยังไม่มี Firestore Rules unit tests / E2E** |
| P2-24 `npm start` ไม่ตั้ง NODE_ENV | ❌ ยังเหลือ | `start: node server.ts` เหมือนเดิม (เพิ่ม `engines` แล้ว) |
| P2-25 artifact ค้าง | ⚠️ บางส่วน | ลบ `supabase/schema.sql`, `.env.example` สะอาดขึ้น; `metadata.json` ยังเป็นข้อมูล 3 แอป + KeePass |
| P2-26 STARTER content ปลอมบน production | ❌ ยังเหลือ | ยังคืน `STARTER_POSTS`/`STARTER_EVENTS` เมื่อ query ว่าง |
| P2-27 `members_portal` URL ตอน guest = 404 | ❌ ยังเหลือ | ยังไม่มีทางโหลดโพสต์นั้นก่อนตัดสิน 404 |

### 14.4 Findings ใหม่จากการ re-audit Rules

#### N-01 · P1 · `lead` สามารถสร้างสมาชิกบทบาท `admin` ได้ และ `admin` เปลี่ยนบทบาทเจ้าขององค์กรได้
- **หลักฐาน 🕵:** `firestore.rules` L541-565: สาขาแรกของ create คือ `isOrgLeadOrAdmin(orgId)` โดย `isValidOrgMember` ยอมรับ `role in ['member','editor','lead','admin']` → lead สร้างเอกสารสมาชิกบทบาท admin ให้ใครก็ได้
- `firestore.rules` L566-572: update ใช้เพียง `isOrgAdmin(orgId)` ไม่มี owner protection (ต่างจาก delete ที่เช็ก `ownerUid != uid`)
- **ผลกระทบ:** ยกระดับสิทธิ์ (lead↦mint admin) และ admin คนอื่นอาจลดบทบาทเจ้าขององค์กรจนถูกล็อกเอาต์จากสิทธิ์ admin (ไม่ใช่แค่ PII)
- **แก้ไข:** create: `incoming().role != 'admin'` เว้นแต่ `isOrgAdmin`; update: ห้ามเปลี่ยน role ของ `ownerUid` เว้นแต่ owner เอง/platform admin

#### N-02 · P2 · ช่วงเวลาสำคัญบังคับใช้เฉพาะเมื่อมีฟิลด์ `*Ms` (ซึ่ง optional)
- **หลักฐาน 🕵:** `isValidCivicEvent` ไม่ได้บังคับ `startAtMs/endAtMs/registrationOpenAtMs/registrationCloseAtMs`; rules การลงทะเบียน (L841-848), เช็กอิน (L891-905) และ self-cancel (L859-868) ตรวจเวลาก็ต่อเมื่อฟิลด์นั้นมีอยู่
- **ผลกระทบ:** editor (หรือ client ที่ถูกแก้) สร้างอีเวนต์โดยไม่ใส่ `*Ms` → ลงทะเบียนนอกช่วงเวลา / เช็กอินนอกเวลา / ยกเลิกหลังเริ่มได้
- **แก้ไข:** บังคับ `hasAll([...Ms])` ใน `isValidCivicEvent` หรือเลิกใช้เงื่อนไขแบบ optional

#### N-03 · P2 · org admin ยังตั้ง `activeCount` ของอีเวนต์ได้เอง
- **หลักฐาน 🕵:** `firestore.rules` L833-839 (branch `isOrgAdmin(existing().orgId)` + diff `activeCount, updatedAt` + 0..capacity)
- **ผลกระทบ:** ยอดที่นั่งอาจไม่ตรงกับ registrations จริง (เช่น ตั้ง 0 ขณะมีผู้ลงทะเบียน → รับเกิน)
- **แก้ไข:** จำกัดเฉพาะ server-side reconciliation ที่นับจาก registrations ไม่ใช่ admin ตั้งเลขดิบ

#### N-04 · P2 · Rules อนุญาตให้ admin ลบโฟลเดอร์ Vault ที่ยังมี item/secret
- **หลักฐาน 🕵:** `firestore.rules` L982 (`allow delete: if ... isOrgAdmin(existing().orgId)`) ไม่ตรวจ item; UI guard §P1-05 ตรวจเฉพาะ item ที่โหลดได้ และ admin โหลดได้เฉพาะโฟลเดอร์ที่ตนเป็นเจ้าของ/ถูกแชร์
- **ผลกระทบ:** admin ลบโฟลเดอร์ personal ของผู้อื่นผ่าน SDK → รหัสผ่านทั้งหมดของผู้ใช้สูญหายถาวร
- **แก้ไข:** ห้าม delete ที่ Rules หรือทำ cascade/soft-delete ผ่าน server

#### N-05 · P3 · `replyCount` ของข้อความหลักถูกแก้ได้โดยสมาชิกทุกคนแบบไม่ผูกกับ reply จริง
- **หลักฐาน 🕵:** `firestore.rules` L744-747 อนุญาต update ที่ diff มีเพียง `replyCount, lastReplyAt`

#### N-06 · P3 · `authorRole` ในข้อความบอร์ดเป็นค่าที่ client ส่งมา (ปลอม role ได้)
- **หลักฐาน 🕵:** `isValidBoardMessage` ตรวจแค่ว่า `authorRole in [...]`; ไม่เทียบกับ `orgRole(incoming().orgId)`

### 14.5 Assessment ตามเช็กลิสต์ rules auditor

```json
{
  "score": 2,
  "summary": "Rules ถูกยกระดับมาก (default-deny, org isolation, quota coupling, invite expiry, vault ACL) แต่ยังมีช่อง role escalation ของ lead→admin, owner lockout, admin แก้ activeCount ได้ และ time-window bypass เมื่อไม่มีฟิลด์ *Ms",
  "findings": [
    {
      "check": "Authority Source / Update Bypass",
      "severity": "critical",
      "issue": "lead สร้างสมาชิก role admin ได้ (N-01) และ admin อัปเดต role ของ owner ได้โดยไม่มี owner protection",
      "recommendation": "ห้าม create admin ยกเว้น isOrgAdmin/isPlatformAdmin และล็อก role ของ ownerUid"
    },
    {
      "check": "Business Logic vs Rules",
      "severity": "major",
      "issue": "ช่วงเวลาเปิดรับ/เช็กอิน/ยกเลิกถูกบังคับเฉพาะเมื่อมีฟิลด์ *Ms ซึ่ง optional (N-02)",
      "recommendation": "บังคับฟิลด์ *Ms ทั้งหมดใน isValidCivicEvent"
    },
    {
      "check": "Business Logic vs Rules",
      "severity": "major",
      "issue": "admin ตั้ง activeCount อีเวนต์เองได้ ทำให้ยอดที่นั่งไม่ตรง (N-03) และ admin ลบโฟลเดอร์ Vault ที่มี secret ได้ (N-04)",
      "recommendation": "ย้ายการ reconcile ไป server และห้ามลบโฟลเดอร์ที่มี item"
    },
    {
      "check": "Type Safety / Storage Abuse",
      "severity": "minor",
      "issue": "ยังไม่ validate element ของ staffUids/assigneeIds/tags/links/sharedWithUids และความยาวเนื้อหา post block",
      "recommendation": "เพิ่ม validation ระดับ element และเพดาน byte รวม"
    }
  ]
}
```

### 14.6 Firebase Console checklist (ต้องมีสิทธิ์ใน Console จึงตรวจจากที่นี่ไม่ได้)

1. **Deploy `firestore.rules` ชุดใหม่** หลัง commit (rules ใน repo ใหม่กว่าที่ deploy อยู่แน่นอน ถ้ายังไม่ได้ deploy)
2. **Deploy web app ใหม่** — production ยังเป็นบิลด์ `index-RD7oqZc5.js`
3. ตั้ง `NODE_ENV=production` และ `VAULT_ENCRYPTION_KEY` ใน Cloud Run
4. ตรวจ **Indexes**: collection group `members` บน `uid`, collection group `tasks` บน `orgId`, และ composite index ของ `vault_items` (`orgId` + `folderId in`) / `posts` (`orgId` + `flowStage` + `authorUid`) หาก Console แจ้ง FAILED_PRECONDITION
5. ตรวจ Auth providers: Google, Email/Password, และ OIDC provider `oidc.line`; Authorized domains ต้องมี `change-makers.ai.studio`
6. ตรวจว่า error callback ของ `onSnapshot` ใน `App.tsx` ไม่กลืน error เงียบ ๆ (currently `() => undefined`) เพื่อให้เห็นปัญหา index/rules ทันที

### 14.7 กรณีรูปภาพ: สรุปหลังตรวจ code + Firebase รอบล่าสุด

- โค้ด image pipeline ใน `CmsPostsView`/`postContentParser`/`PostBodyRenderer` **ไม่เปลี่ยน** ใน commit ใหม่: ยังทำงานถูกเมื่อมี marker `[[รูปที่ N]]` และยังทิ้งรูปเงียบ ๆ ถ้า marker หาย
- Firebase (public REST): `posts` public = 0, `events` public = 0 → URL ที่ผู้ใช้ส่งมา (`...-_rxbau`) ยัง 404 สำหรับ guest; หน้านั้นไม่ใช่ `public`
- หน้าแรกที่ดูเหมือนมีเนื้อหาเป็น `STARTER_*` fallback (P2-26) ไม่ใช่ข้อมูลจริง
- ดังนั้นสาเหตุที่รูปไม่แสดงบน URL สาธารณะคือ **โพสต์ยังไม่ถูกเผยแพร่/ไม่ใช่ public** (หรือยังไม่ deploy บิลด์) ไม่ใช่ตัว renderer รูป

### 14.8 การตรวจสอบ Node 22.14.0+ (ตามคำขอ)

`package.json` ประกาศ `"engines": { "node": ">=22.14.0" }` และ `@types/node ^22.14.0` อยู่แล้ว ผมจึงดาวน์โหลด **Node v22.14.0 จริง** มาทดสอบ:

| การทดสอบบน Node v22.14.0 | ผลก่อนแก้ | ผลหลังแก้ |
| :-- | :-: | :-: |
| `node server.ts` | ❌ `ERR_UNKNOWN_FILE_EXTENSION: Unknown file extension ".ts"` (type stripping ยังไม่เปิดโดยค่าเริ่มต้นก่อน 22.18) | ✅ หลังเปลี่ยน `start` เป็น `node --experimental-strip-types server.ts` |
| `npm start` (NODE_ENV=production) | ❌ | ✅ เริ่มเซิร์ฟเวอร์สำเร็จ (ทดสอบทั้ง 22.14.0 และ 22.23.2) |
| `npm run build` | ✅ | ✅ |
| `npm test` | ⚠️ 3 ไฟล์ / 13 เคสผ่าน, 2 suites error | ⚠️ เหมือนเดิม — `jsdom@31` ต้องการ `^22.22.2 \|\| ^24.15.0 \|\| >=26` และมีปัญหา `undici` |

**ข้อสรุป:** runtime (server + build) รองรับ 22.14.0+ ได้หลังแก้ start script; แต่ **ชุดเทสต์ต้องใช้ Node ≥ 22.22.2** (หรือ downgrade `jsdom`) หากต้องการให้ทุกอย่างทำงานบน 22.14.0 ตรง ๆ

### 14.9 Firebase Storage bucket ที่ตั้งค่าไว้

- **Bucket:** `gs://able-text-b4cnq.firebasestorage.app` ตรงกับ `storageBucket` ใน `firebase-applet-config.json` ✅
- **Rules ที่ตั้งไว้:**
  ```
  rules_version = '2';
  service firebase.storage {
    match /b/{bucket}/o {
      match /{allPaths=**} { allow read, write: if false; }
    }
  }
  ```
  เป็น **deny-all** ซึ่งถูกต้องและปลอดภัยในฐานะค่าเริ่มต้น และไม่กระทบแอปปัจจุบันเพราะ **โค้ดยังไม่มีการใช้ Firebase Storage เลย** (`grep` ไม่พบ import `firebase/storage` หรือ `uploadBytes`) รูปทั้งหมดยังถูกเก็บเป็น base64 ใน Firestore
- **ข้อควรทราบ:**
  1. ถ้าเก็บ deny-all ไว้ การอัปโหลดจากเบราว์เซอร์จะทำไม่ได้ทั้งหมด ต้องเปลี่ยน Rules ก่อน
  2. Storage Rules **อ่าน Firestore ไม่ได้** จึงตรวจ role ระดับองค์กร (`member/editor/lead/admin`) ใน Rules โดยตรงไม่ได้ ต้องเลือกสถาปัตยกรรม:
     - **A. Server-mediated upload (แนะนำ):** อัปโหลดผ่าน Express ที่ตรวจ Firebase ID token + สมาชิกภาพองค์กร (มีโค้ดตรวจแบบเดียวกับ Vault อยู่แล้ว) แล้วเขียนไฟล์ด้วย Admin SDK; Storage Rules คง deny write แต่เปิด `read` เฉพาะ path สื่อสาธารณะ เช่น `match /media/{allPaths=**} { allow read: if true; allow write: if false; }`
     - **B. Client upload ต่อผู้ใช้:** `match /users/{uid}/uploads/{file} { allow read: if true; allow write: if request.auth.uid == uid && request.resource.size < 5*1024*1024 && request.resource.contentType.matches('image/(jpeg|png|webp)'); }` ง่ายกว่าแต่ผูกกับ uid ไม่ใช่องค์กร และต้องระวัง quota abuse
  3. ~~ยังไม่มี `storage.rules` หรือ `firebase.json` ใน repo~~ → **เพิ่มแล้ว** (ดู §14.10) พร้อม Rules แบบ read-only สำหรับ `/media/**`

### 14.10 Implemented: Server-mediated image upload (แบบ A)

**สถาปัตยกรรม:** เบราว์เซอร์บีบอัด/ตรวจรูป (16:9 cover หรือ ≤800px inline, ตัด EXIF) → ส่ง data URL ไป `POST /api/media/upload` → Express ตรวจ ID token, orgId, ชนิดรูปจาก magic bytes, ขนาด, rate limit และสมาชิกภาพองค์กร → อัปโหลดด้วย Admin SDK ไป `media/{orgId}/{yyyy}/{uuid}.{ext}` → คืน public download URL

| ไฟล์ | การเปลี่ยนแปลง |
| :-- | :-- |
| `serverMedia.ts` (ใหม่) | `parseImageDataUrl` (JPEG/PNG/WebP + magic bytes + เพดาน 1.5 MB), `buildMediaObjectPath`, `buildMediaPublicUrl`, `uploadMediaObject` (bucket-agnostic สำหรับเทสต์) |
| `server.ts` | เปลี่ยน `checkVaultEligibility` → `checkOrgStaffEligibility`, เพิ่ม rate limiter 20/นาที, endpoint `/api/media/upload`, dependency injection สำหรับเทสต์ (`isOrgStaffOverride`, `mediaUploadOverride`), storage bucket จาก config |
| `src/lib/mediaClient.ts` (ใหม่) | `uploadMediaImage()` เรียก endpoint ข้างต้นและคืน URL |
| `src/components/CmsPostsView.tsx` | รูปหน้าปกและรูปแทรกอัปโหลดผ่าน Storage URL แทนการฝัง base64 ลง Firestore |
| `storage.rules` + `firebase.json` (ใหม่) | `media/**`: read public, write false; ที่เหลือ deny-all |
| `serverMedia.test.ts`, `serverApi.test.ts`, `src/lib/mediaClient.test.ts`, `PlatformFlows.test.tsx` | เทสต์ parsing/magic bytes/path/URL/upload, endpoint 401/400/403/200, **อัปโหลดแล้วอ่านภาพกลับผ่าน URL เทียบ byte ต่อ byte**, client helper (token/error/non-JSON), และ CmsPostsView อัปโหลด cover/inline แล้วแสดง URL ที่ได้ |

**ผลการทดสอบ:** `npm test` ผ่าน **7 ไฟล์ / 60 เคส**, `tsc --noEmit` ผ่าน, `npm run build` ผ่าน, `npm start` ผ่านทั้ง Node 22.14.0 และ 22.23.2

**สิ่งที่ต้องทำต่อใน Console:** deploy `storage.rules` (`firebase deploy --only storage`) และ deploy แอปเวอร์ชันใหม่; ตรวจว่า Cloud Run service account มีสิทธิ์เขียน Firebase Storage

### 14.11 Legacy base64 `<img src="data:image/...">` และการย้ายรูปเก่าเข้า Storage

**อาการ:** พบ `img src="data:image/jpeg;base64,/9j/4A..."` บนโพสต์

**สาเหตุ (ยืนยันจาก code + Firebase):**
1. Production ยังรันบิลด์เก่า `index-RD7oqZc5.js` (ตรวจจาก HTML ล่าสุด) ซึ่งเก็บรูปเป็น base64 ใน Firestore
2. โพสต์ที่สร้างก่อนเปลี่ยนมาใช้ Storage ยังมี `coverImage`/`body[].imageUrl` เป็น data URL แม้เปิดในบิลด์ใหม่
3. การแก้ไขโพสต์เดิมแล้วบันทึก จะเขียน base64 กลับไปทั้งก้อน (ก่อนแก้)

**การแก้ไข:**
- `src/lib/mediaClient.ts`: เพิ่ม `isDataImageUrl()` และ `uploadMediaDataUrl()` (อัปโหลด data URL เดิมผ่าน endpoint เดียวกัน)
- `CmsPostsView.persistPost()`: ก่อนบันทึก จะย้ายรูป base64 ของ cover และรูปแทรกขึ้น Storage แล้วบันทึกเป็น URL (ทำครั้งเดียวต่อโพสต์; สำเร็จแล้ว state อัปเดตเป็น URL)
- `scripts/migrate-post-images.ts` (+ `npm run migrate:media`): สคริปต์ย้ายรูปเก่าทั้ง collection แบบ **dry-run เป็นค่าเริ่มต้น**, ใช้ `--apply` เพื่อเขียนจริง (ต้องมี Firebase Admin credentials)
- เทสต์: `mediaClient.test.ts` (isDataImageUrl, upload data URL, ปฏิเสธ non-image) และ `PlatformFlows.test.tsx` (แก้โพสต์เก่า → รูป cover/inline ถูกย้ายเป็น URL ก่อน `setDoc`)

**ผลรัน:** `npm test` ผ่าน **7 ไฟล์ / 64 เคส**, `tsc` ผ่าน, `npm run build` ผ่าน

**ต้องทำต่อ:** deploy บิลด์ใหม่ (เพื่อให้การอัปโหลดใหม่ใช้ Storage) และรัน `npm run migrate:media` (dry-run) → `npm run migrate:media -- --apply` หลังล็อกอิน Google Cloud เพื่อย้ายรูปเก่า

### 14.12 Deploy จริงและ migration รูปของโพสต์ production (08/12/2026)

> ส่วนนี้ทำให้ข้อความใน §14.1 ที่ว่า "production ยังรันบิลด์เก่า" ล้าสมัยแล้ว

**สิ่งที่ดำเนินการจริงด้วย credential ของผู้ใช้ (Firebase CLI + gcloud ล็อกอินอยู่):**

1. **Storage Rules:** `firebase deploy --only storage --project able-text-b4cnq` → สำเร็จ (`storage.rules` released)
2. **IAM:** เพิ่ม `roles/storage.objectAdmin` ให้ runtime SA `245004216899-compute@developer.gserviceaccount.com` บน bucket `able-text-b4cnq.firebasestorage.app` (ก่อนหน้านี้ SA ไม่มีสิทธิ์เขียน Storage → media upload จะล้ม)
3. **Deploy แอป:** `gcloud run deploy change-make --region asia-east1`
   - การ deploy จาก source ด้วย Buildpacks ล้ม (ไม่มี log ที่อ่านได้) และ Dockerfile build บน Cloud Build ก็ล้มเช่นกัน
   - แก้โดย **build Docker image ในเครื่อง** (`docker build`) → push ไป `asia-east1-docker.pkg.dev/able-text-b4cnq/cloud-run-source-deploy/change-make:qa-20261208` → `gcloud run deploy --image ...`
   - ผล: **revision `change-make-00017-gfb` ให้บริการ 100% traffic** ที่ https://change-makers.ai.studio
4. **ตรวจ production หลัง deploy:**
   - `/api/health` = `{"ok":true,"backend":"firebase","configured":true}` (ไม่เปิดเผย adminEmail/metadata แล้ว)
   - HTML ชี้ bundle ใหม่ `assets/index-girHH-zg.js`
   - มี CSP/HSTS/nosniff/Referrer-Policy, ไม่มี `x-powered-by`
   - `/api/does-not-exist` → `404 application/json`
   - asset cache `max-age=31536000, immutable`; gzip 319,167 → 91,458 ไบต์
   - 5 routes ที่ 360px เรนเดอร์ปกติ ไม่มี console error และไม่มีแนวนอนล้น
5. **Migration รูปของโพสต์จริง:** พบโพสต์เดียวใน collection `posts` คือ `post_1796671274527_rxbau` (`flowStage: members_portal`, title "คู่มือ การตั้งค่า และแก้ไข สังกัดเครือข่าย สมาชิกพรรคประชาชน")
   - รูปทั้ง 8 จุด (cover + 7 รูปแทรก) เป็น JPEG data URL ที่สมบูรณ์ (magic `ffd8ffe0`, ลงท้าย `ffd9`) ไม่ได้เสียหาย
   - อัปโหลดขึ้น Storage เป็น `media/org_changemakers_main/2026/<sha256>.jpg` แล้ว **ตรวจอ่านกลับผ่าน URL เทียบ byte ต่อ byte ก่อนบันทึก**
   - อัปเดตเอกสาร Firestore เฉพาะ `coverImage`, `body[].imageUrl`, `updatedAt` → ตอนนี้ทุก `<img src>` ของโพสต์นี้เป็น `https://firebasestorage.googleapis.com/...`
   - Backup เอกสารเดิม: `/tmp/qa-changemakers/post_post_1796671274527_rxbau_backup.json`
6. **หมายเหตุ:** โพสต์นี้ยังเป็น `members_portal` (guest เปิด URL ได้ 404 ตามนโยบาย visibility) และยังไม่ได้เปลี่ยนเป็น `public` ตามที่ผู้ใช้ไม่ได้สั่ง

**ข้อสังเกตที่ยังเปิดอยู่:**
- การ deploy จาก source ผ่าน Cloud Build ยังล้ม; วิธีที่ใช้ได้ในตอนนี้คือ local Docker build + push
- Cloud Run env vars เก็บ secret แบบ plaintext (Supabase keys, LINE secret, bank webhook secret, Gemini key) → ควรย้ายไป Secret Manager และพิจารณา rotate
- Rate limiter ยังเป็น in-memory ต่อ instance
