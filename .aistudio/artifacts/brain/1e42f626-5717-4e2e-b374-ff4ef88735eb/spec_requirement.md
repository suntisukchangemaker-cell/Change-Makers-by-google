# Software Requirements Specification (Spec Requirement — MVP v1 Blueprint)
**ชื่อระบบ:** Change markers MVP v1 — Unified Mobile-First Platform  
**กลุ่มเป้าหมาย:** อาสาสมัคร นักกิจกรรม เครือข่ายทางการเมืองขนาด 1–50 คน  
**รูปแบบหลัก:** Mobile-First Web Application (`360px–430px`)  
**สถาปัตยกรรม:** Firebase Authentication + Cloud Firestore + Express Server + Google Calendar API  

---

## 0. กติกา Mobile-First UI/UX Standard & Modern Web Guidance (ใช้ร่วมกันทั้ง 3 เว็บ)

- **Viewport & Responsive Integrity:** ออกแบบ Mobile-First ที่ความกว้าง **`360px–430px`** โดยไม่เกิดการเลื่อนล้นแนวนอน (`overflow-x: clip` และ `min-w-0` ใน Grid/Flex/Modal) และขยายเป็น Multi-Column (`max-w-7xl`) บนจอ Desktop (`1440px`) อย่างสมดุล
- **Touch Target, Thumb Zone & 15% Sticky Cap:** ปุ่มกดและช่องกรอกหลักมีความสูงขั้นต่ำ **`44px`** บนมือถือ (`≥ 40px` บน Desktop) และความสูงรวมของแถบ Sticky ด้านบน (`48px`) + Bottom Nav ด้านล่าง (`56px`) บนมือถือไม่เกิน **`15%`** ของความสูงหน้าจอ
- **Zero-Pill & Single-Elevation Discipline:** ข้อมูล Metadata (หมวดหมู่, วันที่, สถานะ) แสดงเป็นข้อความสะอาดคั่นด้วย `·` (ไม่ใช้ Pill/Capsule ล้อมกรอบ และไม่ใช้สีอย่างเดียวในการสื่อสถานะ) หลีกเลี่ยง Card ซ้อน Card โดยใช้พื้นที่ว่างและเส้นแบ่ง `1px` Hairline Divider
- **Typography, Accessibility & Motion Budget:** ใช้คู่ฟอนต์ `Plus Jakarta Sans` + `Noto Sans Thai` และ `JetBrains Mono` (`tabular-nums`) สำหรับตัวเลข/เวลา, หัวข้อใช้ `text-wrap: balance`, รองรับ `:focus-visible` และ `prefers-reduced-motion`, และ Micro-interaction ตอบสนองภายใน `≤ 200ms`
- **Navigation:**
  - **Top Sticky Bar (`48px` มือถือ / `56px` Desktop):** ซ้ายแสดงชื่อแบรนด์และ **Org Switcher Dropdown** / กลางแสดงลิงก์นำทางแบบ Typographic / ขวาแสดงปุ่มสลับโหมดสีและโปรไฟล์
  - **Bottom Nav Bar (`56px` มือถือ):** แท็บหลัก 4 ปุ่ม (`เว็บข่าว`, `บริหารกลุ่ม`, `เช็กอิน`, `แอคเคาท์`)

---

## 1. ภาพรวมและขอบเขตของระบบ (System Overview & Scope)

ระบบเชื่อมต่อ 3 ส่วนงานหลักผ่านบัญชีผู้ใช้เดียว (Unified Identity) และรองรับการทำงานข้ามหลายองค์กร (**Multi-Org Membership**):
1. **เว็บข่าว (Portal) (`/`):** หน้าสาธารณะสำหรับประชาชน อาสาสมัคร และสมาชิกเครือข่าย ดูข่าวสาร/กิจกรรม สมัครกิจกรรมฟรี ยอมรับ PDPA ผ่าน Bottom Sheet รับบัตร QR Code เต็มจอ ยกเลิกสิทธิ์ล่วงหน้า 24 ชม. และเชื่อมต่อ **Google Calendar เฉพาะสิทธิ์อ่าน / เพิ่ม / แก้ไข (`Read / Edit / Write` เท่านั้น ไม่มีสิทธิ์ลบ Event)**
2. **เว็บบริหารกลุ่ม (Org) (`/hub`):** พื้นที่ทำงานภายในตาม Org ที่เลือกใน Org Switcher ใช้บริหารโครงการ/งาน (`projects`/`tasks`) สร้างและส่งตรวจข่าว/กิจกรรม (`draft` -> `pending_review`) อนุมัติเผยแพร่ (`published`) พร้อมซิงก์ **Google Calendar API** อัตโนมัติ (เพิ่ม/แก้ไข/ลบเมื่อ Unpublish) จัดการไฟล์ Google Drive เช็กอินหน้างาน 3 โหมดบนมือถือ และ Export CSV
3. **เว็บจัดเก็บแอคเคาท์ (Vault) (`/vault`):** คลังข้อมูลและรหัสผ่านทีมแยกตาม Org (`personal` / `team`) เข้ารหัส AES-256-GCM ถอดรหัสฝั่ง Server ล้างคลิปบอร์ดอัตโนมัติใน 30 วินาที และบันทึก Audit Log แบบ Append-only

---

## 2. User Stories, Acceptance Criteria (Arrange–Act–Assert) & Test Scenarios

### 2.1 Module: ระบบบัญชีและองค์กร (Auth & Multi-Org Membership)

#### US-01: สมัครและเข้าสู่ระบบบนมือถือ
- **User Story:** ในฐานะผู้ใช้งาน (อาสา/ประชาชน) ฉันต้องการล็อกอินด้วย LINE, Google หรือ Email ได้ทันทีโดยไม่ต้องรอยืนยันอีเมล เพื่อเข้าใช้งานบนมือถือได้รวดเร็ว
- **Acceptance Criteria (AAA):**
  - **Arrange:** ผู้ใช้อยู่หน้า Login บนมือถือ ยังไม่ยืนยันอีเมล และยังไม่เคยตั้งองค์กรหลัก (`primaryOrgId == null`)
  - **Act:** กดเข้าสู่ระบบด้วย LINE (`oidc.line`), Google หรือ Email/Password จากนั้นสร้างองค์กรแรกของตนเอง
  - **Assert:** เข้าสู่ระบบได้ทันทีโดยไม่ติดหน้ายืนยันอีเมล ตั้งองค์กรแรกเป็น `primaryOrgId` ได้ 1 แห่ง และระบบไม่อนุญาตให้สร้าง/ตั้ง Primary Org ซ้ำเป็นองค์กรที่ 2
- **Test Scenarios:**
  1. ล็อกอินด้วย LINE / Google / Email สำเร็จในคลิกเดียวบน Mobile Browser
  2. ผู้ใช้สร้างองค์กร A เป็น Primary Org แล้ว ระบบไม่อนุญาตให้สร้าง Primary Org ที่ 2 ซ้ำ

#### US-02: เชิญสมาชิกเข้า Organization อัตโนมัติ และเข้าร่วม Org อื่น
- **User Story:** ในฐานะ Admin/Lead ขององค์กร ฉันต้องการสร้างลิงก์เชิญหรือเพิ่มสมาชิกเข้าองค์กรได้อัตโนมัติ และในฐานะ Member ฉันต้องการกดเข้าร่วมองค์กรอื่นในเครือข่ายได้
- **Acceptance Criteria (AAA):**
  - **Arrange:** Admin/Lead อยู่ใน **เว็บบริหารกลุ่ม (Org)** หน้าจัดการทีมของ Org A และผู้ใช้มีบัญชีที่ล็อกอินอยู่แล้วพร้อม `primaryOrgId`
  - **Act:** Admin/Lead สร้างลิงก์เชิญ (Auto-Join Link `/join/{inviteCode}`) หรือเพิ่มเข้า `organizations/{orgId}/members` ของ Org A จากนั้นผู้ใช้อีกคนเปิดลิงก์เชิญของ Org B บนมือถือและกดยืนยันเข้าร่วม
  - **Assert:** ผู้ใช้ได้รับสิทธิ์ใน Org B อัตโนมัติโดยยังคง `primaryOrgId` เดิมไว้ สามารถสลับ Org ผ่าน Org Switcher ด้านบนได้ เห็นเฉพาะงาน/กิจกรรมของ Org B ที่ได้รับสิทธิ์ และยังไม่เห็นข้อมูลใน **เว็บจัดเก็บแอคเคาท์ (Vault)** จนกว่าจะถูกแชร์สิทธิ์เฉพาะ
- **Test Scenarios:**
  1. กดลิงก์เชิญบนมือถือ -> ล็อกอิน -> เข้าเป็นสมาชิก Org B ได้ทันทีโดยไม่ต้องรอแอดมินกดรับซ้ำ
  2. สลับ Org A <-> Org B บนมือถือแล้วข้อมูลโครงการและกิจกรรมเปลี่ยนตาม Org ที่เลือกทันที

---

### 2.2 Module: เว็บบริหารกลุ่ม (Org) — จัดการโครงการ อนุมัติ และซิงก์ Google Calendar (`/hub`)

#### US-03: สร้างโครงการ/กิจกรรม และส่งขออนุมัติ (Draft -> Pending Review)
- **User Story:** ในฐานะ Member ขององค์กร ฉันต้องการสร้างกิจกรรมหรือข่าวสรุปโครงการบนมือถือ และส่งให้แกนนำตรวจสอบก่อนเผยแพร่
- **Acceptance Criteria (AAA):**
  - **Arrange:** ผู้ใช้มีบทบาท `member` ใน Org ที่กำลังใช้งาน และเปิดฟอร์มสร้างกิจกรรมบนมือถือ
  - **Act:** กรอกชื่อกิจกรรม, วัน-เวลาเริ่ม (`startAt`), วัน-เวลาสิ้นสุด (`endAt`), สถานที่, และโควตาที่นั่ง (`unlimited` หรือ `limited` พร้อมจำนวน `maxParticipants`) แล้วกดบันทึกหรือส่งตรวจ
  - **Assert:** ระบบบันทึกได้เฉพาะสถานะ `draft` หรือ `pending_review` เท่านั้น ปุ่ม/สิทธิ์เผยแพร่เป็น `published` ถูกปิดกั้น หากกรอกวัน-เวลา (`startAt`, `endAt`) ไม่ครบระบบจะบล็อกไม่ให้ส่งตรวจ และบนมือถือแสดงรายการเป็นการ์ดแนวตั้งที่กรองสถานะได้ใน 1 แตะ
- **Test Scenarios:**
  1. `member` พยายามแก้ไขสถานะเป็น `published` ผ่าน UI หรือ API -> ระบบปฏิเสธ (Permission Denied)
  2. บันทึกกิจกรรมโดยไม่ระบุเวลาเริ่ม-จบ -> ระบบแจ้งเตือนและไม่ให้ส่ง `pending_review`

#### US-04: อนุมัติกิจกรรม และสร้าง Google Calendar Event อัตโนมัติ
- **User Story:** ในฐานะ Editor, Lead หรือ Admin ฉันต้องการกด Approve กิจกรรมบนมือถือ แล้วให้ระบบเผยแพร่ขึ้น **เว็บข่าว (Portal)** พร้อมสร้างลง Google Calendar ขององค์กรอัตโนมัติ
- **Acceptance Criteria (AAA):**
  - **Arrange:** กิจกรรมมีวัน-เวลา (`startAt`, `endAt`) ครบถ้วน อยู่ในสถานะ `pending_review` และผู้ใช้เป็น `editor`, `lead` หรือ `admin` ของ Org นั้น
  - **Act:** กดปุ่ม **"อนุมัติและเผยแพร่ (Approve)"** หรือแก้ไขวัน-เวลาของกิจกรรมที่เคย Approve แล้วบันทึกใหม่
  - **Assert:** สถานะเปลี่ยนเป็น `published` และแสดงบน **เว็บข่าว (Portal)** ทันที ระบบสร้าง Event ลง Google Calendar ของ Org (`organizations/{orgId}.googleCalendarId`) อัตโนมัติและเก็บ `googleCalendarEventId` ไว้ หากแก้ไขเวลาในภายหลังระบบอัปเดต Event เดิม (`events.patch`) โดยไม่สร้างซ้ำ และหาก API ขัดข้องจะตั้ง `calendarSyncStatus: 'failed'` ขึ้นป้าย **`"รอซิงก์ปฏิทิน"`** พร้อมปุ่มซิงก์ซ้ำได้โดยไม่บล็อกการเผยแพร่บน **เว็บข่าว (Portal)**
- **Test Scenarios:**
  1. กด Approve ครั้งแรก -> เกิด Event ใหม่ใน Google Calendar 1 รายการ และบันทึก `googleCalendarEventId`
  2. แก้เวลาเริ่มงานของกิจกรรมที่ Approve แล้ว -> Event ใน Google Calendar เปลี่ยนเวลาตามโดยไม่เกิดรายการซ้ำ
  3. กด Unpublish / ยกเลิกกิจกรรมใน **เว็บบริหารกลุ่ม (Org)** -> Event ใน Google Calendar ถูกลบหรืออัปเดตสถานะยกเลิก

---

### 2.3 Module: เว็บข่าว (Portal) — หน้าสาธารณะ สมัครกิจกรรม บัตร QR และ Google Calendar (`Read / Edit / Write`) (`/`)

#### US-05: สมัครกิจกรรมฟรี + PDPA + รับบัตร QR Check-in บนมือถือ
- **User Story:** ในฐานะประชาชนหรืออาสา ฉันต้องการเปิดดูข่าว/กิจกรรมบนมือถือ กดสมัครเข้าร่วม ยอมรับ PDPA และได้บัตร QR Code ไว้สแกนเข้างานทันที
- **Acceptance Criteria (AAA):**
  - **Arrange:** ผู้ใช้เปิดกิจกรรมที่ `published` บน **เว็บข่าว (Portal)** ผ่านมือถือ ที่นั่งยังไม่เต็ม และยังไม่เคยยอมรับ PDPA
  - **Act:** กดปุ่ม **"สมัครเข้าร่วม (ฟรี)"** ยอมรับ PDPA ใน **Bottom Sheet** กรอกข้อมูลสมัคร (`fullName`, `lineUserId` และข้อมูลเสริม) แล้วกดยืนยันสมัคร
  - **Assert:** ระบบบันทึกใบสมัครแบบ **Atomic Transaction** (กันคนกดพร้อมกันเกินโควตา) สร้างรหัสตั๋ว (`CH-XXXXXX`) และ QR Code (`checkInToken`) ในแท็บ **"กิจกรรมของฉัน"** ทันที **โดยไม่ส่งอีเมลยืนยันและไม่ส่งข้อความยืนยันทาง LINE ในทุกกรณี** (ครอบคลุมทั้ง LINE, Google และ Email)
- **Test Scenarios:**
  1. เหลือ 1 ที่นั่ง มี 2 เครื่องกดสมัครพร้อมกันบนมือถือ -> สำเร็จ 1 เครื่อง อีก 1 เครื่องขึ้นแจ้งเตือน `"ที่นั่งเต็มแล้ว"`
  2. สมัครเสร็จแล้วเปิดแท็บ `"กิจกรรมของฉัน"` -> แสดง QR Code เต็มจอชัดเจนพร้อมรหัสตั๋ว 6 หลัก โดยไม่มีขั้นตอนส่งอีเมลยืนยัน

#### US-05B: ปฏิทิน Google Calendar ในเว็บข่าว (Portal) — สิทธิ์ Read / Edit / Write เท่านั้น
- **User Story:** ในฐานะผู้ใช้ **เว็บข่าว (Portal)** ฉันต้องการเชื่อมต่อ Google Calendar เพื่อดูตารางนัดหมาย เพิ่มกิจกรรมจากเว็บข่าว และแก้ไขนัดหมายในปฏิทินส่วนตัวได้โดยไม่มีปุ่มลบนัดหมาย
- **Acceptance Criteria (AAA):**
  - **Arrange:** ผู้ใช้เปิดแท็บ `"ปฏิทินกิจกรรม"` หรือปุ่มเพิ่มลงปฏิทินบน **เว็บข่าว (Portal)**
  - **Act:** เชื่อมต่อบัญชี Google (ขอเฉพาะ Scopes `calendar.calendarlist.readonly` และ `calendar.events`) จากนั้นอ่านรายการนัดหมาย สร้างนัดหมายใหม่ หรือแก้ไขนัดหมายที่มีอยู่
  - **Assert:** ระบบรองรับเฉพาะการ **อ่าน (`Read`) / เพิ่ม (`Write`) / แก้ไข (`Edit`)** พร้อมหน้าจอยืนยันก่อนบันทึกทุกครั้ง และ **ซ่อน/ปิดกั้นฟังก์ชันลบนัดหมาย (`Delete`) ทั้ง UI และ Logic** บน **เว็บข่าว (Portal)** (การลบ Event ทำได้เฉพาะใน **เว็บบริหารกลุ่ม (Org)** เท่านั้น)
- **Test Scenarios:**
  1. เปิดแท็บปฏิทินบน **เว็บข่าว (Portal)** -> สามารถดู สร้าง และแก้ไขนัดหมายได้ แต่ไม่มีปุ่มลบ (Trash) และไม่มี Modal ยืนยันการลบ
  2. กดเชื่อมต่อ Google Calendar บน **เว็บข่าว (Portal)** -> ขอสิทธิ์เฉพาะ Calendar Read/Edit/Write โดยไม่ขอสิทธิ์ Google Drive

#### US-06: ยกเลิกสิทธิ์ด้วยตนเองล่วงหน้า 24 ชั่วโมง
- **User Story:** ในฐานะผู้สมัครกิจกรรม ฉันต้องการยกเลิกสิทธิ์บนมือถือได้หากติดธุระล่วงหน้า เพื่อคืนที่นั่งให้คนอื่น
- **Acceptance Criteria (AAA):**
  - **Arrange:** ผู้ใช้มีใบสมัครที่ยืนยันแล้ว (`status: 'confirmed'`) และยังไม่เช็กอิน โดยเปรียบเทียบเวลาปัจจุบันกับ `startAt`
  - **Act:** เปิดหน้าบัตรเข้าร่วมในแท็บ **"กิจกรรมของฉัน"** แล้วกดปุ่ม **"ยกเลิกการเข้าร่วม"** (เมื่อเวลาเหลือมากกว่าหรือเท่ากับ 24 ชั่วโมง)
  - **Assert:** หาก `now <= startAt - 24h` ระบบเปลี่ยนสถานะเป็น `cancelled` และคืนโควตาที่นั่ง (`confirmedCount - 1`) ทันทีแบบ Atomic แต่หากเหลือน้อยกว่า 24 ชั่วโมงหรือเช็กอินไปแล้ว ระบบจะซ่อนหรือปิดปุ่มยกเลิกสิทธิ์
- **Test Scenarios:**
  1. กดยกเลิกก่อนเริ่มงาน 25 ชม. -> ยกเลิกสำเร็จ และโควตาที่นั่งว่างเพิ่มขึ้น 1 ทันที
  2. เปิดหน้าบัตรก่อนเริ่มงาน 2 ชม. -> ปุ่มยกเลิกไม่แสดง

---

### 2.4 Module: เว็บบริหารกลุ่ม (Org) — ระบบเช็กอินหน้างานบนมือถือ & Export CSV

#### US-07: เช็กอินหน้างานด้วยกล้องมือถือ / ค้นหาชื่อ / กรอกรหัสตั๋ว
- **User Story:** ในฐานะทีมงานหน้างาน ฉันต้องการใช้มือถือสแกน QR หรือค้นหาชื่อผู้สมัครเพื่อเช็กอินเข้างานได้อย่างรวดเร็ว
- **Acceptance Criteria (AAA):**
  - **Arrange:** ทีมงานเปิดหน้า **Check-in Desk** บนมือถือใน **เว็บบริหารกลุ่ม (Org)** และมีรายชื่อผู้สมัครที่ยืนยันสิทธิ์ไว้แล้ว
  - **Act:** เช็กอินผู้สมัครผ่าน (1) กล้องสแกน QR (`checkInToken`), (2) ค้นหาด้วยชื่อ/อีเมล/เบอร์โทร/LINE ID, หรือ (3) กรอกรหัสตั๋ว (`CH-XXXXXX`) พร้อมรองรับ Undo และเพิ่ม Walk-in แล้วกดปุ่ม **"Export CSV"**
  - **Assert:** ระบบเปลี่ยนสถานะเป็น `checked_in` ทันที ป้องกันการเช็กอินตั๋วใบเดิมซ้ำ (แจ้งเตือน **`"เช็กอินไปแล้วเมื่อเวลา XX:XX"`**) และดาวน์โหลดไฟล์ CSV (UTF-8 with BOM) รายชื่อผู้สมัครพร้อมรหัสตั๋วและสถานะเช็กอินได้ทันที
- **Test Scenarios:**
  1. สแกน QR Code ที่ถูกต้องด้วยกล้องมือถือ -> ขึ้นหน้าจอสีเขียว `"เช็กอินสำเร็จ"` ภายใน 1–2 วินาที
  2. นำ QR เดิมมาสแกนซ้ำ -> ขึ้นแถบเตือนสีเหลืองว่าเช็กอินแล้ว ไม่นับยอดซ้ำ

---

### 2.5 Module: เว็บจัดเก็บแอคเคาท์ (Vault) — คลังข้อมูลและรหัสผ่านทีมแบบกระชับ (`/vault`)

#### US-08: จัดเก็บรหัสผ่านทีมและล้างคลิปบอร์ดอัตโนมัติบนมือถือ
- **User Story:** ในฐานะทีมงานองค์กร ฉันต้องการดูและคัดลอกรหัสผ่านบัญชีส่วนกลางของทีม (เช่น เพจ, LINE OA) บนมือถืออย่างปลอดภัย
- **Acceptance Criteria (AAA):**
  - **Arrange:** ผู้ใช้ล็อกอินอยู่บนมือถือ และเปิดหน้า `/vault` (**เว็บจัดเก็บแอคเคาท์ (Vault)**) เพื่อดูโฟลเดอร์ส่วนตัว (`personal`) หรือโฟลเดอร์ทีม (`team`) ของ Org ที่กำลังใช้งาน
  - **Act:** เปิดดูรายการรหัสผ่านที่ได้รับสิทธิ์และกดปุ่ม **Copy Password**
  - **Assert:** เฉพาะ `member`, `lead`, หรือ `admin` ของ Org นั้นที่ได้รับสิทธิ์แชร์ (`sharedWithUids` หรือเจ้าของโฟลเดอร์) จึงเข้าถึงรายการนั้นได้ (ผู้ใช้ `public`, `editor`, หรือสมาชิก Org อื่นที่ไม่ได้รับสิทธิ์ถูกบล็อกทั้งหน้าเว็บและ Firestore Rules) เมื่อคัดลอกสำเร็จระบบจะแสดงตัวนับถอยหลัง **30 วินาที** ล้างคลิปบอร์ดอัตโนมัติเมื่อครบเวลา และบันทึกประวัติลง `vault_audit_logs`
- **Test Scenarios:**
  1. ผู้ใช้ทั่วไป (`public`), `editor` หรือสมาชิก Org อื่นที่ไม่ได้รับสิทธิ์เปิดลิงก์ `/vault` -> ถูกปฏิเสธการเข้าถึง
  2. กดคัดลอกรหัสผ่าน -> บันทึก Log (`action: 'copy'`) พร้อมชื่อผู้ใช้และเวลาลง Audit Log ทันที

---

## 3. แผนลำดับการพัฒนา 5 Steps และโครงสร้างข้อมูล Firestore

### Step 1: โครงสร้างพื้นฐาน Auth, Multi-Org & Auto-Invite
- **Firestore Data Model:**
  - `users_public/{uid}`: `displayName`, `photoURL`, `primaryOrgId` (`string | null`), `authProvider` (`'line' | 'google' | 'password'`)
  - `users_private/{uid}`: `email`, `phone`, `lineUserId`, `pdpaAccepted`, `pdpaAcceptedAt`
  - `organizations/{orgId}`: `name`, `ownerUid`, `googleCalendarId`, `createdAt`
  - `organizations/{orgId}/members/{uid}`: `role` (`'member' | 'editor' | 'lead' | 'admin'`), `joinedVia` (`'owner' | 'invite_link' | 'direct_add'`), `joinedAt`
  - `org_invites/{inviteCode}`: `orgId`, `orgName`, `defaultRole` (`'member'`), `expiresAt`, `isActive`
- **Business Logic & Security:**
  - ใช้ Transaction ตรวจ `users_public/{uid}.primaryOrgId == null` ก่อนสร้าง Org ใหม่ เพื่อบังคับ **1 คน 1 Primary Org**
  - เมื่อเปิดลิงก์ `/join/{inviteCode}` และล็อกอินแล้ว เพิ่มสมาชิกเข้า `organizations/{orgId}/members/{uid}` อัตโนมัติโดยคง `primaryOrgId` เดิมไว้
- **Definition of Done (DoD):**
  - [x] ล็อกอินผ่านมือถือด้วย LINE / Google / Email แล้วเข้าหน้าหลักได้ทันที
  - [x] สร้าง Primary Org ได้เพียง 1 แห่ง (พยายามสร้างแห่งที่ 2 ระบบบล็อกได้)
  - [x] ส่งลิงก์เชิญให้บัญชีอื่นกดเข้า Org ได้อัตโนมัติ และสลับดูข้อมูลระหว่าง 2 Org ได้โดยข้อมูลไม่ปนกัน

### Step 2: เว็บบริหารกลุ่ม (Org) — สร้างโครงการ/กิจกรรม และระบบ Approve (`/hub`)
- **Firestore Data Model:**
  - `projects/{projectId}`: `orgId`, `title`, `description`, `status` (`'planning' | 'active' | 'completed' | 'archived'`), `ownerId`
  - `projects/{projectId}/tasks/{taskId}`: `title`, `status` (`'todo' | 'in_progress' | 'review' | 'done'`), `assigneeUid`, `dueDate`
  - `campaigns/{campaignId}`: `orgId`, `sourceProjectId`, `type` (`'event' | 'news'`), `title`, `summary`, `content`, `location`, `startAt`, `endAt`, `eventStartAt`, `eventStartAtMs`, `capacityMode` (`'unlimited' | 'limited'`), `maxParticipants`, `confirmedCount`, `status` (`'draft' | 'pending_review' | 'published' | 'closed' | 'completed'`), `googleCalendarEventId`, `calendarSyncStatus` (`'pending' | 'synced' | 'failed'`), `createdBy`, `approvedBy`
- **Business Logic & Security:**
  - `member` สร้าง/แก้ไข `campaigns` และ `articles` ได้เฉพาะเมื่อ `status in ['draft', 'pending_review']` และต้องระบุ `startAt`, `endAt` ครบก่อนส่ง `pending_review`
  - `editor` มีสิทธิ์ใน **เว็บบริหารกลุ่ม (Org)** **สำหรับแก้ไขโพสต์/กิจกรรม และอนุมัติเผยแพร่ (`published`) สู่สาธารณะบนเว็บข่าว (Portal) เท่านั้น** (ไม่สามารถจัดการทีม ลิงก์เชิญ RBAC หรือเข้าใช้ **เว็บจัดเก็บแอคเคาท์ (Vault)** ได้)
  - `lead` และ `admin` อนุมัติ `status` เป็น `'published'` หรือส่งกลับ `'draft'` และจัดการสิทธิ์ทีมได้
- **Definition of Done (DoD):**
  - [x] บัญชี `member` สร้างกิจกรรมและส่งตรวจได้ แต่กด Publish เองไม่ได้ (โดนบล็อกทั้งหน้าเว็บและ Firestore Rules)
  - [x] บัญชี `editor` แก้ไขโพสต์และกด Approve เผยแพร่ขึ้น **เว็บข่าว (Portal)** ได้ แต่ไม่เห็นเมนูจัดการทีม/RBAC และเข้า **เว็บจัดเก็บแอคเคาท์ (Vault)** ไม่ได้
  - [x] บัญชี `lead`/`admin` กด Approve บนมือถือได้ใน 1 แตะ และสถานะเปลี่ยนเป็น `published` ทันที

### Step 3: เว็บข่าว (Portal) — หน้าสาธารณะ สมัครฟรี บัตร QR และ Calendar (`Read / Edit / Write`) (`/`)
- **Firestore Data Model:**
  - `campaigns/{campaignId}/registrations/{uid}`: `uid`, `fullName`, `contactEmail`, `contactPhone`, `lineUserId`, `authProvider`, `participantCode` (เช่น `CH-8F3A12`), `checkInToken` (UUID), `status` (`'confirmed' | 'checked_in' | 'cancelled'`), `registeredAt`, `checkedInAt`, `checkedInBy`
- **Business Logic & Security:**
  - **Register Transaction:** ตรวจ `status == 'published'` และ `confirmedCount < maxParticipants` (กรณี `capacityMode == 'limited'`) บันทึกใบสมัครและเพิ่ม `confirmedCount + 1` พร้อมกัน **ไม่ส่งอีเมลยืนยันในทุกกรณี**
  - **Self-Cancel Transaction:** ตรวจ `status == 'confirmed'` และ `now <= startAt - 24h` เปลี่ยน `status = 'cancelled'` และลด `confirmedCount - 1`
  - **Portal Google Calendar (Read / Edit / Write Only):** ผู้ใช้ **เว็บข่าว (Portal)** สามารถดูรายการนัดหมาย เพิ่มนัดหมายจากแคมเปญ และแก้ไขนัดหมายลง Google Calendar ส่วนตัวได้เท่านั้น **ไม่อนุญาตให้ลบ Event จากเว็บข่าว (Portal)**
- **Definition of Done (DoD):**
  - [x] ทดสอบกดสมัครพร้อมกัน 2 เครื่องเมื่อเหลือ 1 ที่นั่ง -> สำเร็จ 1 เครื่อง อีก 1 เครื่องขึ้น `"ที่นั่งเต็มแล้ว"`
  - [x] เปิดแท็บ `"กิจกรรมของฉัน"` บนมือถือแล้วแสดง QR Code ชัดเจน สแกนอ่านค่าได้จริง
  - [x] กดยกเลิกก่อนเริ่มงาน 25 ชม. -> คืนที่นั่งสำเร็จ / เหลือเวลาน้อยกว่า 24 ชม. -> ปุ่มยกเลิกหายไป
  - [x] หน้าปฏิทินบน **เว็บข่าว (Portal)** รองรับ Read/Edit/Write และไม่มีปุ่ม/Modal ลบ Event

### Step 4: เว็บบริหารกลุ่ม (Org) — เช็กอินหน้างาน + Export CSV + Auto Google Calendar
- **Business Logic & API:**
  - **Auto Google Calendar Sync (Org):** เมื่อ `campaigns/{id}` เปลี่ยนเป็น `'published'` หรือแก้เวลาขณะ `'published'` เรียก Google Calendar API ไปยัง `organizations/{orgId}.googleCalendarId`:
    - หาก `googleCalendarEventId == null` -> เรียก `events.insert()` และบันทึก `googleCalendarEventId`
    - หาก `googleCalendarEventId != null` -> เรียก `events.patch()` อัปเดต Event เดิม (ป้องกันการสร้างซ้ำ)
    - หากยกเลิก/ถอดถอน (`Unpublish` / `Cancel`) ใน **เว็บบริหารกลุ่ม (Org)** -> ลบหรืออัปเดตสถานะ Event ใน Google Calendar เป็นยกเลิก
    - หาก API Error -> ตั้งค่า `calendarSyncStatus: 'failed'` โดยไม่ Rollback สถานะ `'published'` และมีปุ่มกดซิงก์ซ้ำได้
  - **Multi-Mode Check-in Desk:** รองรับสแกน QR (`checkInToken`), ค้นหาชื่อ/อีเมล/เบอร์โทร/LINE ID, กรอกรหัสตั๋ว (`participantCode`), Undo และเพิ่ม Walk-in พร้อมป้องกันการสแกนตั๋วซ้ำ (`"เช็กอินไปแล้วเมื่อเวลา XX:XX"`)
  - **Export CSV:** ดาวน์โหลดไฟล์ UTF-8 with BOM (`รหัสตั๋ว, ชื่อ-นามสกุล, อีเมล, เบอร์โทร, LINE ID, สถานะ, เวลาเช็กอิน`)
- **Definition of Done (DoD):**
  - [x] ใช้กล้องมือถือเปิดหน้าเว็บสแกน QR บัตรผู้สมัคร -> เปลี่ยนสถานะเป็น `checked_in` ทันที และสแกนซ้ำขึ้นแจ้งเตือน
  - [x] กด Approve กิจกรรม -> มี Event ปรากฏใน Google Calendar ขององค์กรอัตโนมัติ และเมื่อแก้เวลาเริ่มงาน Event ในปฏิทินอัปเดตตามโดยไม่สร้างซ้ำ

### Step 5: เว็บจัดเก็บแอคเคาท์ (Vault) — คลังข้อมูลและรหัสผ่านทีมแบบกระชับ (`/vault`)
- **Firestore Data Model:**
  - `vault_folders/{folderId}`: `orgId`, `type` (`'personal' | 'team'`), `name`, `ownerUid`, `sharedWithUids` (`string[]`)
  - `vault_items/{itemId}`: `folderId`, `orgId`, `title`, `username`, `encryptedPassword` (AES-256-GCM), `url`, `note`, `updatedAt`
  - `vault_audit_logs/{logId}` *(Append-only)*: `orgId`, `itemId`, `itemTitle`, `actorUid`, `actorName`, `action` (`'reveal' | 'copy' | 'create' | 'update' | 'delete' | 'share'`), `createdAt`
- **Business Logic & Security:**
  - ปฏิเสธผู้ใช้ `public`, `editor` หรือผู้ที่ไม่ได้อยู่ใน `organizations/{orgId}/members` และไม่ได้ถูกแชร์ใน `sharedWithUids`
  - ถอดรหัสผ่านฝั่ง Server และบันทึก `vault_audit_logs` ทุกครั้งที่มีการดูหรือคัดลอก พร้อมล้าง Clipboard บนมือถืออัตโนมัติใน **30 วินาที**
- **Definition of Done (DoD):**
  - [x] ผู้ใช้ `public`, `editor` หรือสมาชิก Org อื่นที่ไม่ได้รับสิทธิ์ถูกปฏิเสธการเข้าถึงทั้งหน้าเว็บและ Firestore Rules
  - [x] กดคัดลอกรหัสผ่านบนมือถือ -> นับถอยหลังล้าง Clipboard ครบ 30 วินาที และมีรายการบันทึกใน Audit Log ทันที

---

## 4. สรุปโครงสร้าง Backend API Endpoints & Data Flow

ทุก Endpoint ฝั่ง Express ตรวจสอบ Firebase ID Token ผ่าน `Authorization: Bearer <idToken>` และ Transaction หลักทำงานผ่าน Firestore Rules:

| Method & Endpoint / Flow | Step | หน้าที่หลัก |
| :--- | :---: | :--- |
| `Firestore Transaction: createPrimaryOrg` | 1 | สร้าง Primary Org (ตรวจ `primaryOrgId == null` เพื่อบังคับ 1 คน 1 Primary Org) |
| `Firestore Transaction: joinOrgByInvite` | 1 | เข้าร่วม Org อัตโนมัติผ่าน `/join/{inviteCode}` โดยคง `primaryOrgId` เดิม |
| `POST /api/calendar/sync` | 2, 4 | ซิงก์ Google Calendar (`insert`/`patch`/`delete`) เมื่อ `editor`/`lead`/`admin` กด Approve หรือแก้เวลาใน **เว็บบริหารกลุ่ม (Org)** |
| `Client Google Calendar API (Portal)` | 3 | เชื่อมต่อเฉพาะสิทธิ์ `Read / Edit / Write` ใน **เว็บข่าว (Portal)** (ไม่มีฟังก์ชัน Delete) |
| `Firestore Transaction: register / self-cancel` | 3 | สมัคร/ยกเลิกแบบ Atomic Transaction + สร้างรหัสตั๋ว/QR **ไม่ส่งอีเมลในทุกกรณี** |
| `Check-in Desk & UTF-8 BOM CSV Export` | 4 | เช็กอิน 3 โหมด + กันเช็กอินซ้ำ + Undo + Walk-in + ส่งออกรายชื่อ CSV |
| `POST /api/vault/encrypt` & `/api/vault/decrypt` | 5 | เข้ารหัส/ถอดรหัสผ่าน AES-256-GCM ฝั่ง Server + บันทึก `vault_audit_logs` + 30s Auto-Clear |

---

## 5. ข้อสรุปนโยบายที่ยืนยันแล้ว (Confirmed Policy Decisions)

1. **การตั้งชื่อ 3 เว็บอย่างเป็นทางการ:**
   - **เว็บข่าว (Portal)** (`/`) — หน้าข่าวสาร กิจกรรม สมัครฟรี บัตร QR และปฏิทินส่วนตัว
   - **เว็บบริหารกลุ่ม (Org)** (`/hub`) — หน้าบริหารโครงการ กระทู้ CMS อนุมัติโพสต์ Google Drive/Calendar ทีม เช็กอินหน้างาน และจัดการทีม/RBAC
   - **เว็บจัดเก็บแอคเคาท์ (Vault)** (`/vault`) — คลังจัดเก็บรหัสผ่านและ 2FA (TOTP) ของทีม รองรับ KeePass (`.kdbx`/`.xml`)
2. **ขอบเขต Google Calendar ในเว็บข่าว (Portal):** ใช้สิทธิ์ **เฉพาะ `Read / Edit / Write` เท่านั้น** (อ่าน ดู เพิ่ม และแก้ไขนัดหมายได้ แต่ไม่มีสิทธิ์และปุ่มลบ Event จากหน้าเว็บข่าว) ส่วนการซิงก์ลบ Event เมื่อ Unpublish กิจกรรมจะทำงานเฉพาะใน **เว็บบริหารกลุ่ม (Org)**
3. **ไม่ส่งอีเมลยืนยันในทุกกรณี (`US-05` / Step 3):** ครอบคลุมทั้งผู้ใช้ที่ล็อกอินด้วย Email, Google และ LINE โดยแสดงบัตร QR Code และรหัสตั๋ว `CH-XXXXXX` บนเว็บทันทีหลังกดสมัคร
4. **บทบาท `editor` ในเว็บบริหารกลุ่ม (Org):** ใช้สำหรับ **แก้ไขโพสต์/กิจกรรม และอนุมัติโพสต์/กิจกรรมสู่สาธารณะบนเว็บข่าว (Portal) ได้เท่านั้น** (ไม่สามารถจัดการสมาชิก, ลิงก์เชิญ, RBAC หรือเข้าใช้ **เว็บจัดเก็บแอคเคาท์ (Vault)**) ส่วนบทบาท `member`, `lead`, `admin` ยังคงใช้งานร่วมกับ **Undo Check-in / Walk-in**, **TOTP 2FA**, และ **KeePass (`.kdbx`/`.xml`)** ได้ครบถ้วน
5. **สถาปัตยกรรม Backend & Google Calendar Sync:** การทำ Transaction ของ Firestore ทำงานอย่างปลอดภัยผ่าน Firestore Security Rules (Client SDK) และ Express Server ทำหน้าที่ยืนยัน Firebase ID Token (`verifyIdToken`), เข้ารหัส/ถอดรหัส Vault AES-256-GCM, และเชื่อมต่อ Google Calendar API (`insert`/`patch`/`delete`) ผ่าน Workspace OAuth Token
