# Software Requirements Specification (Spec Requirement — Current Implementation)

**ชื่อแพลตฟอร์ม:** Change makers (`CivicHub Unified Platform`)  
**รูปแบบระบบ:** Unified Mobile-First Web Application (`360px–430px` รองรับถึง Desktop `1440px`)  
**กลุ่มเป้าหมาย:** อาสาสมัคร นักกิจกรรม ประชาชน และเครือข่ายองค์กรขนาด 1–50+ คน  
**สถาปัตยกรรมหลัก:** React 19 + Vite + Tailwind CSS v4 + Firebase Auth + Cloud Firestore + Express Server (`server.ts`) + Google Calendar / Drive API  

---

## 1. ภาพรวมระบบและสถาปัตยกรรม (System Overview & Architecture)

แพลตฟอร์มรวม 3 เว็บแอปพลิเคชันเข้าไว้ด้วยกันภายใต้บัญชีผู้ใช้เดียว (Unified Identity) และรองรับการทำงานข้ามหลายองค์กร (**Multi-Org Membership**):

| เว็บแอปพลิเคชัน | เส้นทาง / Subdomain | บทบาทหลัก |
| :--- | :--- | :--- |
| **1. เว็บข่าว (Portal)** | `/` (หรือ subdomain `portal.*`) | หน้าสาธารณะสำหรับประชาชนและอาสาสมัคร ดูข่าวสารและกิจกรรม ติดตามยอดผู้สมัคร/ผู้เข้าร่วมตามจริง สมัครกิจกรรมฟรี ยอมรับ PDPA รับบัตร QR Code ยกเลิกสิทธิ์ล่วงหน้า 24 ชม. และเพิ่ม/จัดการนัดหมาย Google Calendar |
| **2. เว็บบริหารกลุ่ม (Org)** | `/hub` (หรือ subdomain `hub.*`) | พื้นที่ทำงานทีมงานแยกตามองค์กร (`activeOrgId`) บริหารโครงการและ `ProjectTask` (กิจกรรม/อีเว้นท์) กระทู้พูดคุย ส่งตรวจและอนุมัติข่าว/กิจกรรม (CMS) ซิงก์ Google Calendar, Google Drive, เช็กอินหน้างาน 3 โหมด + Export CSV และจัดการทีม/ลิงก์เชิญ/RBAC |
| **3. เว็บจัดเก็บแอคเคาท์ (Vault)** | `/vault` (หรือ subdomain `vault.*`) | คลังเก็บรหัสผ่านและ 2FA (TOTP) ขององค์กร (`personal` / `team`) เข้ารหัส AES-256-GCM ฝั่งเซิร์ฟเวอร์ แชร์สิทธิ์ระดับโฟลเดอร์แบบ Passbolt นำเข้า/ส่งออก KeePass (`.kdbx` / `.xml`) ล้างคลิปบอร์ดอัตโนมัติใน 30 วินาที และบันทึก Audit Log แบบแก้ไขไม่ได้ |

### 1.1 เส้นทางและการนำทาง (Routing & Navigation)
- **URL Routing:** รองรับ `/`, `/hub`, `/hub?tab=registrations` (ทางลัดสู่จุดเช็กอินหน้างาน), `/vault`, และ `/join/{inviteCode}` (Auto-Invite Landing) รวมถึง Subdomain Mapping (`portal.*`, `hub.*`, `vault.*`)
- **Top Sticky Bar (`48px` มือถือ / `56px` Desktop):** แสดงแบรนด์ **Change makers**, **Org Switcher Dropdown** (เมื่อมีองค์กรในเครือข่าย), ลิงก์นำทางระหว่าง 3 เว็บ (และแท็บเช็กอิน), ปุ่มสลับ Light/Dark Theme, และเมนูโปรไฟล์ผู้ใช้
- **Mobile Bottom Navigation (`56px`):** 4 แท็บหลัก (`เว็บข่าว`, `บริหารกลุ่ม`, `เช็กอิน`, `แอคเคาท์`) โดยจำกัดความสูงรวม Sticky Top + Bottom Nav ให้เหมาะสมกับ Viewport มือถือ และใช้ `overflow-x: clip` ป้องกันการเลื่อนล้นแนวนอน
- **Bootstrap & Seed Data:** เมื่อผู้ดูแลหลัก (`suntisuk.changemaker@gmail.com` ที่ยืนยันอีเมลแล้ว) เข้าสู่ระบบ ระบบจะ Bootstrap องค์กรเริ่มต้น (`org_civichub_main`), โครงการตัวอย่าง (`STARTER_PROJECTS`), กิจกรรมตัวอย่าง (`STARTER_TASKS`), แคมเปญตัวอย่าง (`STARTER_CAMPAIGNS` โดยเริ่มต้น `confirmedCount: 0`, `checkedInCount: 0`), และรันการปรับยอดผู้สมัคร/ผู้เข้าร่วมจริง (`reconcileStarterCampaignCounts`)

---

## 2. การยืนยันตัวตน, Multi-Org และระบบสิทธิ์ (Auth, Multi-Org & RBAC)

### 2.1 การยืนยันตัวตน (Authentication)
- รองรับ 3 ช่องทางผ่าน Firebase Auth:
  1. **Google Sign-In**
  2. **Email / Password** (สมัครสมาชิกหรือเข้าสู่ระบบได้ทันที)
  3. **LINE OIDC (`oidc.line`)**
- แยกจัดเก็บข้อมูลผู้ใช้เป็น 2 คอลเลกชันเพื่อความปลอดภัยด้าน PII:
  - `users_public/{uid}`: ข้อมูลสาธารณะ (`uid`, `displayName`, `photoURL`, `department`, `primaryOrgId`, `authProvider`, `updatedAt`)
  - `users_private/{uid}`: ข้อมูลส่วนบุคคลแยกสิทธิ์เฉพาะเจ้าของและ Admin (`email`, `phone`, `lineUserId`, `pdpaAccepted`, `pdpaVersion`, `pdpaAcceptedAt`)

### 2.2 กติกา Multi-Org (1 คน 1 Primary Org + ไม่จำกัดเครือข่าย)
- ผู้ใช้ที่ยังไม่มีองค์กรหลัก (`primaryOrgId == null`) สามารถสร้างองค์กรหลักได้ **1 แห่งเท่านั้น** ผ่าน Firestore Transaction (`users_public/{uid}.primaryOrgId` และ `organizations/{orgId}` + `organizations/{orgId}/members/{uid}` ในบทบาท `admin`, `joinedVia: 'owner'`)
- หากมี `primaryOrgId` แล้ว ระบบจะบล็อกการสร้างองค์กรหลักแห่งที่ 2 ทั้งใน UI และ Firestore Security Rules
- ผู้ใช้สามารถเข้าร่วมองค์กรอื่นเพิ่มเติมได้ไม่จำกัดผ่านลิงก์เชิญอัตโนมัติ `/join/{inviteCode}` (`org_invites/{inviteCode}`) โดยระบบจะเพิ่มเป็น `member` (`joinedVia: 'invite_link'`) ในองค์กรนั้น **และยังคง `primaryOrgId` เดิมไว้**
- ผู้ใช้ที่อยู่ในองค์กรมากกว่า 1 แห่งสามารถสลับพื้นที่ทำงานผ่าน **Org Switcher Dropdown** ซึ่งจะเปลี่ยนขอบเขตข้อมูลใน **เว็บบริหารกลุ่ม (Org)** และ **เว็บจัดเก็บแอคเคาท์ (Vault)** ตาม `activeOrgId` ทันที

### 2.3 ตารางสิทธิ์การใช้งานตามบทบาท (RBAC Matrix)
บทบาทเรียงลำดับตามสิทธิ์จากล่างขึ้นบน: `public` < `member` < `editor` < `lead` < `admin` (ตรวจสอบทั้งระดับ Global `org_roles/{uid}` และระดับองค์กร `organizations/{orgId}/members/{uid}`):

| ความสามารถ / โมดูล | `public` | `member` | `editor` | `lead` | `admin` |
| :--- | :---: | :---: | :---: | :---: | :---: |
| อ่านข่าว/กิจกรรมบน **เว็บข่าว (Portal)** | ✅ | ✅ | ✅ | ✅ | ✅ |
| สมัครกิจกรรมฟรี + รับ QR Pass + ยกเลิกก่อน 24 ชม. | ✅ | ✅ | ✅ | ✅ | ✅ |
| ปฏิทิน **เว็บข่าว (Portal)** (Template URL / `.ics` / OAuth Read-Edit-Write) | ✅ | ✅ | ✅ | ✅ | ✅ |
| ดูรายชื่อผู้สมัคร/ผู้เข้าร่วมสดบน **เว็บข่าว (Portal)** (Roster Modal) | ❌ | ✅ | ✅ | ✅ | ✅ |
| สร้าง/แก้ไข `Project` และ `ProjectTask` (กิจกรรม/อีเว้นท์) + กระทู้พูดคุย | ❌ | ✅ | ✅ | ✅ | ✅ |
| สร้างข่าว/แคมเปญใน CMS (`draft`, `pending_review`) | ❌ | ✅ | ✅ | ✅ | ✅ |
| แก้ไข/อนุมัติเผยแพร่ข่าว & แคมเปญ (`published`) + ซิงก์ Calendar อัตโนมัติ | ❌ | ❌ | ✅ | ✅ | ✅ |
| เช็กอินหน้างาน (QR/Ticket/Search/Walk-in/Undo) + Export CSV | ❌ | ✅ | ✅ | ✅ | ✅ |
| Google Drive & Google Calendar Workspace (รวมปุ่มลบ Event ใน Org) | ❌ | ✅ | ✅ | ✅ | ✅ |
| เข้าใช้ **เว็บจัดเก็บแอคเคาท์ (Vault)** ตามสิทธิ์โฟลเดอร์ | ❌ | ✅ | ✅ | ✅ | ✅ |
| สร้าง/เปิด-ปิดลิงก์เชิญอัตโนมัติ (`/join/{code}`) | ❌ | ❌ | ❌ | ✅ | ✅ |
| ปรับบทบาทสมาชิกในองค์กร & บทบาทกลาง (`org_roles`) | ❌ | ❌ | ❌ | ❌ | ✅ |
| ตั้งค่า `googleCalendarId` ขององค์กร, ลบ Project/Campaign/Article/Org, เข้าถึง Vault ทุกโฟลเดอร์ในระบบ | ❌ | ❌ | ❌ | ❌ | ✅ |

---

## 3. ข้อกำหนดเว็บข่าว (`PortalApp` — `/`)

### 3.1 ฟีดข่าวและกิจกรรมสาธารณะ
- รวมโพสต์ประเภท **กิจกรรมเปิดรับสมัคร (`Campaign` ที่ `status === 'published'`)** และ **ข่าวสาร/สรุปผล (`Article` ที่ `published === true` หรือ `status === 'published'`)** เรียงตามเวลาล่าสุด
- รองรับ **ค้นหาข้อความ (Search)** และ **กรองตามหมวดหมู่ (Category Filter)** พร้อมแสดงรายการ Highlight ในแถบด้านข้าง
- รองรับการเปิดอ่านบทความ/รายละเอียดกิจกรรมฉบับเต็มใน Modal

### 3.2 การแสดงยอดผู้สมัคร (`ผู้สมัคร`) และผู้เข้าร่วม (`ผู้เข้าร่วม`) ตามจริง
- **คำนิยามจากเอกสาร `registrations` จริง:**
  - `ผู้สมัคร` (`applicantCount`): จำนวนรายการที่มีสถานะ `confirmed` หรือ `checked_in` (รวมทั้งสมัครล่วงหน้าและ Walk-in หน้างาน ไม่นับ `cancelled` / `expired`)
  - `ผู้เข้าร่วม` (`checkedInCount`): จำนวนรายการที่มีสถานะ `checked_in` จริงเท่านั้น
- **การแสดงผลบนทุกโพสต์เว็บข่าว (Portal):**
  - **แบบไม่จำกัดที่นั่ง (`unlimited`):** แสดง `ผู้สมัคร X คน · ผู้เข้าร่วม Y คน`
  - **แบบจำกัดที่นั่ง (`limited`):** แสดง `ผู้สมัคร X/M คน (เหลือ R ที่นั่ง) · ผู้เข้าร่วม Y คน` (คำนวณ `R = max(0, M - X)`)
  - อัปเดตแบบ Real-time ทั้งในหน้าฟีด, แถบด้านข้าง, และหน้าต่างสมัคร
- **Staff Roster Modal (เฉพาะ Staff: `member | editor | lead | admin`):**
  - แสดงปุ่ม `"รายชื่อผู้สมัคร/ผู้เข้าร่วม (X)"` บนการ์ดแคมเปญในฟีดเว็บข่าว
  - เมื่อเปิด Modal จะ Subscribe `campaigns/{id}/registrations` แบบสด แสดงตารางรายชื่อ แยก Filter 3 กลุ่ม (`ทั้งหมด`, `ผู้สมัคร (รอเช็กอิน)`, `ผู้เข้าร่วมแล้ว`) พร้อมข้อมูลรหัสตั๋ว (`CH-XXXXXX`), แหล่งที่มา (`self` / `walk_in`), LINE ID, เบอร์/อีเมล, และเวลาเช็กอิน
  - **Auto-Reconciliation:** หากตัวเลข `confirmedCount` หรือ `checkedInCount` ที่แคชไว้บน `campaigns/{id}` ไม่ตรงกับรายการจริงใน `registrations` ระบบจะซิงก์ตัวเลขให้ตรงกับความจริงอัตโนมัติ

### 3.3 การสมัครกิจกรรมฟรี, PDPA, QR Pass และการยกเลิกสิทธิ์ 24 ชม.
- **เงื่อนไขการสมัคร:** เปิดเฉพาะแคมเปญ `status === 'published'` และยังมีที่นั่งว่าง (`capacityMode === 'unlimited'` หรือ `confirmedCount < maxParticipants`)
- **PDPA Consent:** หากผู้ใช้ยังไม่เคยยอมรับ (`!userPrivate?.pdpaAccepted`) ระบบแสดง Bottom Sheet / Modal ให้ยอมรับ PDPA (บันทึก `pdpaAccepted: true`, `pdpaVersion: 'v1.0-civic'`, `pdpaAcceptedAt` ลง `users_private/{uid}`) ก่อนสมัครครั้งแรก
- **Atomic Registration Transaction:**
  - ตรวจสอบสิทธิ์/โควตาภายใน `runTransaction` ป้องกันการสมัครเกินจำนวนพร้อมกัน
  - สร้าง `participantCode` รูปแบบ `CH-XXXXXX` และ `checkInToken` พร้อม Payload `CIVICHUB:{campaignId}:{regId}:{participantCode}:{checkInToken}`
  - เพิ่ม `confirmedCount + 1` ทันที
  - **นโยบายการแจ้งเตือน:** ไม่ส่งอีเมลยืนยันและไม่ส่งข้อความยืนยันทาง LINE ในทุกกรณี (แสดง QR Code และตั๋วบนเว็บทันทีหลังสมัคร)
- **แท็บ "กิจกรรมของฉัน" & Digital QR Pass:**
  - แสดงบัตร QR Code แบบเต็มหน้าจอ (Fullscreen Scan Mode) และรองรับดาวน์โหลดภาพบัตรเป็นไฟล์ **PNG**
- **Self-Cancellation (ยกเลิกสิทธิ์ด้วยตนเอง):**
  - อนุญาตเฉพาะสถานะ `confirmed` ที่ยังไม่เช็กอิน **และเวลาปัจจุบันต้องล่วงหน้าอย่างน้อย 24 ชั่วโมงก่อน `eventStartAtMs` (`now <= startMs - 24h`)**
  - เมื่อยกเลิก ระบบเปลี่ยนสถานะเป็น `cancelled`, บันทึก `cancelledAt`, และลด `confirmedCount - 1` แบบ Atomic

### 3.4 ปฏิทินในเว็บข่าว (`CalendarWorkspace` โหมด `portal`)
เพื่อรองรับผู้ใช้ทั่วไปที่อาจติด **Google OAuth App Verification (`403: access_denied` / `Access blocked: able-text-b4cnq.firebaseapp.com has not completed the Google verification process`)** ในโหมด Testing:
1. **ปุ่มเพิ่มลง Google Calendar ทันที (Template URL) & ดาวน์โหลด `.ics` (RFC 5545):** แสดงให้ผู้ใช้ทุกคนในแท็บปฏิทินและบนการ์ดกิจกรรม **ใช้งานได้ทันทีสำหรับทุกบัญชี Gmail/Google โดยไม่ต้องผ่าน OAuth Popup** และไม่ติด 403
2. **การเชื่อมต่อ Google Calendar API แบบ Optional สำหรับทีมงาน / Test users:**
   - ขอเฉพาะ Scopes ขั้นต่ำของ Portal: `calendar.calendarlist.readonly` และ `calendar.events` (ไม่ขอสิทธิ์ Google Drive)
   - รองรับเฉพาะ **Read / Edit / Write** เท่านั้น มีหน้าจอยืนยันก่อนสร้าง/แก้ไข **ไม่มีปุ่มลบและไม่มีฟังก์ชันลบ Event ในโหมด Portal**
   - หากเกิด error 403 / popup closed / popup blocked / unauthorized domain จะแสดงข้อความภาษาไทยอธิบายวิธีใช้งานปุ่ม Template URL / `.ics` ทดแทน และแนวทางเพิ่ม Test users บนโปรเจกต์ `able-text-b4cnq`

---

## 4. ข้อกำหนดเว็บบริหารกลุ่ม (`HubApp` — `/hub`)

เว็บบริหารกลุ่มจัดโครงสร้างเป็น 7 แท็บหลัก (ปรับการมองเห็นตามสิทธิ์ RBAC) แยกข้อมูลตาม `activeOrgId`:

### 4.1 โครงการและกิจกรรม/อีเว้นท์ (`tasks` Tab — `Project` & `ProjectTask`)
- **Project:** สร้างและสลับโครงการในองค์กร พร้อมตัวกรองค้นหาชื่อโครงการ
- **`ProjectTask` (แสดงใน UI เป็น "กิจกรรม/อีเว้นท์"):** รองรับมุมมอง **Board (`todo | in_progress | review | done`)** และ **List**, การย้ายสถานะ, แก้ไขรายละเอียดครบทุกฟิลด์ผ่าน Edit Modal, และลบรายการ
- **ฟิลด์และข้อกำหนดของ `ProjectTask` (อัปเดตล่าสุด):**
  1. **หัวข้อและรายละเอียด:** `title` (บังคับ), `description` (ไม่บังคับ), `priority` (`low | medium | high | urgent`), `status`
  2. **ผู้รับผิดชอบ (`0..N` คน เฉพาะสมาชิกในองค์กร):**
     - Dropdown/Checklist ดึงรายชื่อเฉพาะจาก `organizations/{activeOrgId}/members`
     - รองรับเลือกได้ตั้งแต่ **0 คน (ไม่ระบุ), 1 คน, จนถึง N คน** พร้อมปุ่มล้างผู้รับผิดชอบและป้องกันการบันทึก UID นอกองค์กร (คง Backward Compatibility กับ `assigneeId`/`assigneeName` เดิม)
  3. **จำนวนผู้เข้าร่วม (`capacityMode` & `maxParticipants`):**
     - Checkbox **`"ไม่จำกัดผู้เข้าร่วม"`** (ค่าเริ่มต้น: checked → `capacityMode: 'unlimited'`, `maxParticipants: 0`)
     - เมื่อเอาติ๊กถูกออก: ช่องกรอกจำนวนเต็มตั้งแต่ **1 ถึง N โดยไม่มีเพดานสูงสุด (No upper ceiling lock)** (`capacityMode: 'limited'`)
  4. **วันเริ่ม และ วันสิ้นสุด (`startDate` / `endDate`):**
     - รองรับกำหนดวันเดียว, หลายวัน, ด้านเดียว, หรือไม่ระบุ โดยระบบตรวจบังคับว่า **`endDate` ต้องไม่มาก่อน `startDate`**
     - แสดงผลใน Board/List/Calendar เป็นรูปแบบ `dd/mm/yyyy` (เช่น `10/12/2026 – 12/12/2026`)
  5. **สถานที่จัดกิจกรรม (`location`) — ไม่บังคับกรอก:** Text input สูงสุด 200 ตัวอักษร (ถ้าเว้นว่างจะไม่บังคับและตัด whitespace)
  6. **ลิงก์ประชุมออนไลน์ (`meetingLink`) — ไม่บังคับกรอก:** URL input สูงสุด 500 ตัวอักษร รองรับเติม `https://` อัตโนมัติเมื่อกรอกโดเมนเปล่า และบล็อกโปรโตคอลอันตราย (อนุญาตเฉพาะ `http:`/`https:`)
  7. **รูปแบบค่าใช้จ่าย (`pricingType` & `feeAmount`):**
     - Radio Box เลือกระหว่าง **`เข้าร่วมฟรี`** (`pricingType: 'free'`) และ **`มีค่าใช้จ่าย`** (`pricingType: 'paid'`)
     - เมื่อเลือก `มีค่าใช้จ่าย` จะแสดงช่องกรอกจำนวนเงิน `บาท` (ไม่บังคับระบุตัวเลข, ช่วง `0–100,000` บาท; หากสลับกลับ `เข้าร่วมฟรี` ระบบล้างค่าใช้จ่ายออกอัตโนมัติ)

### 4.2 กระทู้พูดคุย (`threads` Tab)
- สร้างหัวข้อพูดคุยระดับองค์กร/โครงการ (`DiscussionThread`) สามารถเชื่อมโยงกับ `linkedTaskId`, ปักหมุด, และตอบคอมเมนต์ (`ThreadComment`) พร้อมอัปเดต `replyCount`

### 4.3 ระบบจัดการเนื้อหาและการอนุมัติ (`cms` Tab — Web 1 CMS)
- **โหมดจัดการ 2 ประเภท:**
  1. **แคมเปญ / กิจกรรม (`Campaign`):** ชื่อเรื่อง, สรุป, เนื้อหา, หมวดหมู่, วันเวลาเริ่ม–สิ้นสุด (`startAt`, `endAt`), สถานที่, โควตาที่นั่ง, รูปภาพหน้าปก
  2. **ข่าว / สรุปผลโครงการ (`Article`):** ประเภท (`news`, `campaign_promo`, `project_recap`), หัวข้อ, คำโปรย, เนื้อหา, หมวดหมู่, รูปภาพหน้าปก
- **Workflow & RBAC:**
  - `member` บันทึกได้เฉพาะสถานะ `draft` หรือ `pending_review` และหากเลือกส่งตรวจ `pending_review` สำหรับกิจกรรม ต้องกรอกวันเวลาเริ่ม–สิ้นสุดครบถ้วน
  - `editor` / `lead` / `admin` สามารถแก้ไขโพสต์ และกด **อนุมัติและเผยแพร่ (`published`)** หรือส่งกลับเป็น `draft`
- **Auto Google Calendar Sync (เมื่อ Publish / Edit / Unpublish):**
  - เรียก `POST /api/calendar/sync` ไปยัง `organizations/{orgId}.googleCalendarId` (ค่าเริ่มต้น `'primary'`)
  - ยังไม่มี Event ID → `POST` สร้าง Event ใหม่และเก็บ `googleCalendarEventId`
  - มี Event ID แล้ว → `PATCH` อัปเดต Event เดิม (ป้องกันรายการซ้ำ)
  - ยกเลิกเผยแพร่ (`Unpublish`) → `DELETE` Event ออกจาก Calendar ขององค์กร
  - กรณี Token หมดอายุหรือ API ขัดข้อง → ตั้ง `calendarSyncStatus: 'failed'` แสดงป้าย `"รอซิงก์ปฏิทิน"` พร้อมปุ่มกดซิงก์ซ้ำได้โดยไม่ Rollback สถานะ `published`

### 4.4 จุดเช็กอินหน้างานและส่งออกข้อมูล (`registrations` Tab)
- **เลือกแคมเปญ** และดูสถิติสด: `ผู้สมัคร (confirmed + checked_in)`, `ผู้เข้าร่วมจริง (checked_in)`, `รอเช็กอิน`, `ที่นั่งคงเหลือ` (พร้อม Auto-Reconciliation ถ้าตัวเลขแคชคลาดเคลื่อน)
- **เช็กอิน 3 โหมดบนมือถือ:**
  1. **กล้องสแกน QR Code (`jsQR`):** อ่าน Payload `CIVICHUB:...` / JSON / รหัสตั๋ว และป้องกันการสแกนซ้ำ (แจ้งเตือนเวลาที่เช็กอินไปแล้ว)
  2. **กรอกรหัสตั๋ว (`CH-XXXXXX`):** กดตรวจสอบและเช็กอินทันที
  3. **ค้นหาจากรายชื่อ:** ค้นด้วยชื่อ, รหัสตั๋ว, LINE ID, อีเมล หรือเบอร์โทร
- **Walk-in & Undo Check-in (รันภายใต้ `runTransaction`):**
  - **เช็กอิน (`handleCheckInByReg`):** เปลี่ยนสถานะ `confirmed` → `checked_in` และเพิ่ม `checkedInCount + 1`
  - **Undo เช็กอิน (`handleUndoCheckIn`):** คืนสถานะ `checked_in` → `confirmed` และลด `checkedInCount - 1`
  - **Walk-in (`handleCreateWalkIn`):** สร้างใบสมัครใหม่ (`registrationSource: 'walk_in'`, `status: 'checked_in'`) พร้อมเพิ่มทั้ง `confirmedCount + 1` และ `checkedInCount + 1` (ตรวจสอบโควตาก่อนบันทึกกรณีจำกัดที่นั่ง)
- **Export CSV:** ดาวน์โหลดไฟล์ UTF-8 with BOM (รองรับ Excel ภาษาไทย) ประกอบด้วย `รหัสตั๋ว, ชื่อ-นามสกุล, อีเมล, เบอร์โทร, LINE ID, แหล่งที่มา, สถานะ, เวลาเช็กอิน`

### 4.5 Google Drive & Google Calendar Workspaces (`drive`, `calendar` Tabs)
- **Google Drive Workspace (`DriveWorkspace`):** เชื่อมต่อผ่าน `WORKSPACE_SCOPES` (in-memory OAuth token ไม่เก็บใน localStorage), ท่องโฟลเดอร์พร้อม Breadcrumbs, ค้นหาไฟล์, สร้างโฟลเดอร์, อัปโหลดไฟล์, เปลี่ยนชื่อ, และลบไฟล์ (มี Confirmation Modal ก่อนเปลี่ยนชื่อ/ลบ)
- **Google Calendar Workspace (`CalendarWorkspace` โหมด `hub`):** เลือกปฏิทิน, ค้นหานัดหมาย, ดึง Campaign หรือ `ProjectTask` ที่มีกำหนดการ (รวม Location, Meeting Link, Assignees, Capacity, Pricing) มาสร้างนัดหมายด่วน, สร้าง/แก้ไข/ลบ Event (ทุก action มี Confirmation Modal) รวมถึงลิงก์ Template URL สำรองกรณีไม่เชื่อม OAuth

### 4.6 จัดการทีม, ลิงก์เชิญอัตโนมัติ และ RBAC (`roles` Tab — `lead` / `admin`)
- **Auto-Invite Links (`lead` / `admin`):** สร้างโค้ดเชิญ `/join/{inviteCode}` พร้อมอายุการใช้งาน (`1`, `7`, `30` วัน), คัดลอกลิงก์, และเปิด/ปิดใช้งานลิงก์ (`isActive`)
- **ตั้งค่า Org Google Calendar ID (`admin`):** กำหนด `googleCalendarId` ระดับองค์กร
- **จัดการบทบาทสมาชิกองค์กร & บทบาทกลาง (`admin`):** ปรับสิทธิ์สมาชิกใน `organizations/{orgId}/members` (`member | editor | lead | admin`) และปรับสิทธิ์ผู้ใช้ทั้งระบบใน `org_roles` (`public | member | editor | lead | admin`)

---

## 5. ข้อกำหนดเว็บจัดเก็บแอคเคาท์ (`VaultApp` — `/vault`)

- **การเข้าถึง:** สงวนสิทธิ์เฉพาะ Staff (`member | editor | lead | admin`) ภายในองค์กร (`activeOrgId`) เท่านั้น ผู้ใช้ `public` และสมาชิกต่างองค์กรที่ไม่มีสิทธิ์ถูกปฏิเสธทั้ง UI และ Firestore Rules
- **โครงสร้างโฟลเดอร์ & Passbolt-Style Permissions:**
  - แยกโฟลเดอร์ `team` (แชร์ภายในองค์กร) และ `personal` (ส่วนตัว)
  - เจ้าของโฟลเดอร์ / `owner` permission / `admin` สามารถแชร์โฟลเดอร์ให้สมาชิกในองค์กรที่เลือก พร้อมกำหนดสิทธิ์ `read` (ดูและคัดลอกเท่านั้น), `update` (เพิ่ม/แก้ไขรหัสได้), หรือ `owner` (จัดการสิทธิ์แชร์ได้)
- **การเข้ารหัส & ความปลอดภัยรหัสผ่าน:**
  - เข้ารหัสและถอดรหัสผ่านฝั่ง Express Server ด้วย **AES-256-GCM** (`POST /api/vault/encrypt`, `POST /api/vault/decrypt`, `POST /api/vault/items/:id/access`)
  - ประเมินระดับความแข็งแรงของรหัสผ่าน (`weak | fair | strong`) และปุ่มสุ่มรหัสผ่าน (`generateStrongPassword(18)`)
  - รองรับ **2FA TOTP** แสดงรหัส 6 หลักอัปเดตทุกวินาทีพร้อมเวลานับถอยหลัง
  - **Clipboard Auto-Clear 30 วินาที:** เมื่อคัดลอก Username, Password หรือ TOTP ระบบจะแสดงตัวนับถอยหลังและล้างคลิปบอร์ดอัตโนมัติเมื่อครบ 30 วินาที
- **KeePass Import / Export:** รองรับอ่านและส่งออกไฟล์ฐานข้อมูล KeePass มาตรฐาน **`.kdbx` (v3/v4)** และ **`.xml`** โดยแปลง Group เป็นโฟลเดอร์และเข้ารหัสรหัสผ่านทั้งหมดก่อนจัดเก็บลง Firestore
- **Immutable Audit Log (`vault_audit_logs`):** บันทึกทุกเหตุการณ์ (`read`, `copy`, `create`, `update`, `delete`, `share`, `import_kdbx`, `export_kdbx`) แบบ Append-only (Firestore Rules ห้ามแก้ไขและห้ามลบ)

---

## 6. มาตรฐานรูปแบบวันที่และเวลา (`dd/mm/yyyy` Standard)

- **มาตรฐานสากลทั้ง UI (`src/lib/dateFormat.ts`):**
  - แสดงวันที่ทุกจุดใน Portal, Hub, Drive, Calendar และ Vault Audit Log เป็นรูปแบบ **`dd/mm/yyyy`** (ค.ศ. 4 หลัก, โซนเวลา `Asia/Bangkok` / UTC+7)
  - แสดงเวลาเป็นรูปแบบ 24 ชั่วโมง **`HH:mm`** (หรือ `dd/mm/yyyy HH:mm` เมื่อแสดงร่วมกัน)
  - แปลงวันที่แคมเปญจากหลากหลายรูปแบบ (ISO, `YYYY-MM-DD`, ข้อความเดิม) ให้แสดงผลเป็น `dd/mm/yyyy` อย่างสม่ำเสมอผ่าน `formatCampaignDateDisplay`, `formatDateDDMMYYYY`, `formatTimeHHMM`, `formatDateTimeDDMMYYYY`, และ `formatTaskDateRangeLabel`

---

## 7. โครงสร้างฐานข้อมูล Firestore & Security Rules

### 7.1 คอลเลกชันหลัก (`/firebase-blueprint.json`)
- `users_public/{uid}`, `users_private/{uid}`
- `organizations/{orgId}`, `organizations/{orgId}/members/{uid}`, `org_invites/{inviteCode}`, `org_roles/{uid}`
- `projects/{projectId}`, `projects/{projectId}/members/{uid}`, `projects/{projectId}/tasks/{taskId}`
- `threads/{threadId}`, `threads/{threadId}/comments/{commentId}`
- `campaigns/{campaignId}`, `campaigns/{campaignId}/registrations/{uid}`
- `articles/{articleId}`
- `vault_folders/{folderId}`, `vault_folders/{folderId}/permissions/{uid}`, `vault_items/{itemId}`, `vault_audit_logs/{logId}`

### 7.2 หลักการ Firestore Security Rules (`/firestore.rules`)
- **Default-Deny Safety Net:** บล็อกการอ่าน/เขียนทุก Path ที่ไม่ได้กำหนดสิทธิ์
- **Field Allowlisting (`hasOnly`) & Bounds Validation:** ตรวจขนาดข้อความและชนิดข้อมูลของทุก Entity ป้องกัน Mass Assignment
- **PII Protection:** `users_private` อ่าน/เขียนได้เฉพาะเจ้าของและ Admin; `registrations` อ่านได้เฉพาะเจ้าของเอกสารหรือ Staff ขององค์กร
- **Org Isolation & Role Enforcement:** ตรวจสิทธิ์สมาชิกองค์กร (`isOrgTeamStaff`, `isOrgEditorOrAbove`, `isOrgLeadOrAdmin`, `isOrgAdmin`) ก่อนอนุญาตให้สร้าง/แก้ไขโครงการ งาน แคมเปญ และข้อมูล Vault
- **Immutable Audit Logs:** `vault_audit_logs` อนุญาตให้ Staff `create` เท่านั้น ห้าม `update` และ `delete`

---

## 8. Backend Express Server Endpoints (`/server.ts`)

รันพอร์ต `3000` (Dev ใช้ Vite middlewares โดยปิด HMR, Production เสิร์ฟ `dist/index.html`) พร้อมตรวจ `Authorization: Bearer <Firebase ID Token>` ทุก Protected Route:

| Method & Path | Authentication | หน้าที่ |
| :--- | :---: | :--- |
| `GET /api/health` | Public | ตรวจสอบสถานะเซิร์ฟเวอร์, Project ID และ Firestore Database ID |
| `POST /api/calendar/sync` | Firebase Bearer + Header `x-google-access-token` | ซิงก์แคมเปญที่ Publish/Edit/Unpublish กับ Google Calendar API (`POST` / `PATCH` / `DELETE`) |
| `POST /api/vault/encrypt` | Firebase Bearer | เข้ารหัส Plaintext ด้วย AES-256-GCM คืนค่า `v1:...` |
| `POST /api/vault/decrypt` | Firebase Bearer | ถอดรหัส Ciphertext `v1:...` |
| `POST /api/vault/items/:id/access` | Firebase Bearer | ถอดรหัส Ciphertext ตาม Item ID |

---

## 9. ความครอบคลุมการทดสอบอัตโนมัติ (Automated Test Coverage)

ชุดทดสอบทำงานผ่าน **Vitest + `@testing-library/react` + `jsdom`** (รวม **7 ไฟล์ / 47 Test Cases**) ควบคู่กับ `eslint firestore.rules`, `tsc --noEmit`, และ `vite build`:

| ไฟล์ทดสอบ | จำนวน Cases | ขอบเขตที่ทดสอบ |
| :--- | :---: | :--- |
| `src/lib/dateFormat.test.ts` | 4 | แปลงวันที่เป็น `dd/mm/yyyy` และ `HH:mm` ในโซนเวลา `Asia/Bangkok` รวมถึงการแปลงช่วงวันที่แคมเปญ |
| `src/lib/googleCalendar.test.ts` | 9 | สร้าง Google Calendar Template URL (Time/All-day/UTC conversion), สร้างไฟล์ `.ics` ตาม RFC 5545, และข้อความแจ้งเตือน OAuth Error (403 `access_denied` / `able-text-b4cnq` / popup blocked) |
| `src/lib/registrationUtils.test.ts` | 4 | สร้าง `CH-XXXXXX` & token, เข้ารหัส/ถอดรหัส QR Payload (`CIVICHUB:...`, JSON, fallback), และเงื่อนไขยกเลิกสิทธิ์ล่วงหน้า 24 ชม. |
| `src/lib/campaignStats.test.ts` | 5 | คำนวณ `applicantCount` / `checkedInCount` ตามจริง, ตัด `cancelled`/`expired`, แสดงผลทั้ง `ผู้สมัคร` และ `ผู้เข้าร่วม`, และตรวจจับ/ซ่อมแซมยอดแคชที่คลาดเคลื่อน |
| `src/lib/projectEvents.test.ts` | 21 | Validation & Payload ของ `ProjectTask`: ไม่จำกัด vs จำกัด `1..N` ไม่มีเพดาน, ผู้รับผิดชอบ `0..N` เฉพาะคนใน Org, วันเริ่ม/วันสิ้นสุด, `location`/`meetingLink` (optional + protocol safety), และ Radio `free`/`paid` (+ optional fee) |
| `src/components/HubTaskForm.test.tsx` | 2 | UI Component Test ฟอร์มสร้าง/แสดงผล `ProjectTask`: ช่อง `location`/`meetingLink` ไม่บังคับกรอก, Radio `เข้าร่วมฟรี`/`มีค่าใช้จ่าย`, ล้างค่า fee เมื่อสลับกลับ, และแสดงผลบน Board Card |
| `src/components/PortalApp.test.tsx` | 2 | UI Component Test หน้าเว็บข่าว (`PortalApp`): แสดงยอด `ผู้สมัคร` และ `ผู้เข้าร่วม` ตามจริงและอัปเดตสด, ซ่อนปุ่ม Roster สำหรับ `public`, และเปิด Staff Roster Modal พร้อม Auto-Reconcile ยอด |
