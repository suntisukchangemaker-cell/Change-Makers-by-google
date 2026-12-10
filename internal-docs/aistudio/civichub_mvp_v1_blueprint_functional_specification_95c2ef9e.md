# Change markers MVP v1 — Blueprint & Functional Specification

**กลุ่มเป้าหมาย:** อาสาสมัคร นักกิจกรรม เครือข่ายทางการเมืองขนาด 1–50 คน

**รูปแบบหลัก:** Mobile-First Web Application (`360px–430px`)

**สถาปัตยกรรม:** Firebase Authentication + Cloud Firestore + Express/Nitro Server + Google Calendar API

## 0. กติกา Mobile-First UI/UX Standard (ใช้ร่วมกันทั้ง 3 เว็บ)

* **Viewport & Layout:** ออกแบบที่ความกว้าง `360px–430px` เป็นหลัก (Single Column) ไม่มีตารางแนวนอนที่ต้องเลื่อนซ้าย-ขวา (ใช้ Card List แทน)

* **Touch Target & Thumb Zone:** ปุ่มกดทุกปุ่มและช่องกรอกข้อมูลมีความสูงขั้นต่ำ `44px` และวางปุ่ม Action หลัก (เช่น สมัครเข้าร่วม, สแกนเช็กอิน, กดอนุมัติ) ไว้ด้านล่างหน้าจอในระยะนิ้วโป้ง

* **Navigation:**

  * **Top Sticky Bar (สูง 56px):** ซ้ายแสดง Org Switcher Dropdown (สลับ Org หลัก และ Org ที่ไป Join) / ขวาแสดง Avatar โปรไฟล์

  * **Bottom Nav Bar (สูง 60px):** แท็บหลัก 3–4 ปุ่ม (`หน้าแรก`, `งานทีม`, `เช็กอิน`, `คลังทีม`)

## 1. User Stories, Acceptance Criteria (Arrange–Act–Assert) & Test Scenarios

### 1.1 Module: ระบบบัญชีและองค์กร (Auth & Multi-Org Membership)

#### US-01: สมัครและเข้าสู่ระบบบนมือถือ

* **User Story:** ในฐานะผู้ใช้งาน (อาสา/ประชาชน) ฉันต้องการล็อกอินด้วย LINE, Google หรือ Email ได้ทันทีโดยไม่ต้องรอยืนยันอีเมล เพื่อเข้าใช้งานบนมือถือได้รวดเร็ว

* **Acceptance Criteria (AAA):**

  * **Arrange:** ผู้ใช้อยู่หน้า Login บนมือถือ ยังไม่ยืนยันอีเมล และยังไม่เคยตั้งองค์กรหลัก (`primaryOrgId`)

  * **Act:** กดเข้าสู่ระบบด้วย LINE, Google หรือ Email/Password จากนั้นสร้างองค์กรแรกของตนเอง

  * **Assert:** เข้าสู่ระบบได้ทันทีโดยไม่ติดหน้ายืนยันอีเมล ตั้งองค์กรแรกเป็น `primaryOrgId` ได้ 1 แห่ง และระบบไม่อนุญาตให้ตั้ง Primary Org ซ้ำเป็นองค์กรที่ 2

* **Test Scenarios:**

  1. ล็อกอินด้วย LINE / Google / Email สำเร็จในคลิกเดียวบน Mobile Browser

  2. ผู้ใช้สร้างองค์กร A เป็น Primary Org แล้ว ระบบไม่อนุญาตให้สร้าง Primary Org ที่ 2 ซ้ำ

#### US-02: เชิญสมาชิกเข้า Organization อัตโนมัติ และเข้าร่วม Org อื่น

* **User Story:** ในฐานะ Admin/Lead ขององค์กร ฉันต้องการสร้างลิงก์เชิญหรือเพิ่มสมาชิกเข้าองค์กรได้อัตโนมัติ และในฐานะ Member ฉันต้องการกดเข้าร่วมองค์กรอื่นในเครือข่ายได้

* **Acceptance Criteria (AAA):**

  * **Arrange:** Admin/Lead อยู่ใน Web 2 หน้าจัดการทีมของ Org A และผู้ใช้มีบัญชีที่ล็อกอินอยู่แล้วพร้อม `primaryOrgId`

  * **Act:** Admin/Lead สร้างลิงก์เชิญ (Auto-Join Link) หรือเพิ่มเข้า `org_memberships` ของ Org A จากนั้นผู้ใช้อีกคนเปิดลิงก์เชิญของ Org B บนมือถือและกดยืนยันเข้าร่วม

  * **Assert:** ผู้ใช้ได้รับสิทธิ์ใน Org B อัตโนมัติโดยยังคง `primaryOrgId` เดิมไว้ สามารถสลับ Org ผ่าน Org Switcher ด้านบนได้ เห็นเฉพาะงาน/กิจกรรมของ Org B ที่ได้รับสิทธิ์ และยังไม่เห็นข้อมูลใน Web 3 Vault จนกว่าจะถูกแชร์สิทธิ์เฉพาะ

* **Test Scenarios:**

  1. กดลิงก์เชิญบนมือถือ -> ล็อกอิน -> เข้าเป็นสมาชิก Org B ได้ทันทีโดยไม่ต้องรอแอดมินกดรับซ้ำ

  2. สลับ Org A <-> Org B บนมือถือแล้วข้อมูลโครงการและกิจกรรมเปลี่ยนตาม Org ที่เลือกทันที

### 1.2 Module: Web 2 — จัดการโครงการ อนุมัติ และซิงก์ Google Calendar (`/hub`)

#### US-03: สร้างโครงการ/กิจกรรม และส่งขออนุมัติ (Draft -> Pending Review)

* **User Story:** ในฐานะ Member ขององค์กร ฉันต้องการสร้างกิจกรรมหรือข่าวสรุปโครงการบนมือถือ และส่งให้แกนนำตรวจสอบก่อนเผยแพร่

* **Acceptance Criteria (AAA):**

  * **Arrange:** ผู้ใช้มีบทบาท `member` ใน Org ที่กำลังใช้งาน และเปิดฟอร์มสร้างกิจกรรมบนมือถือ

  * **Act:** กรอกชื่อกิจกรรม, วัน-เวลาเริ่ม (`startAt`), วัน-เวลาสิ้นสุด (`endAt`), สถานที่, และโควตาที่นั่ง (`ไม่จำกัด` หรือ `ระบุจำนวน`) แล้วกดบันทึกหรือส่งตรวจ

  * **Assert:** ระบบบันทึกได้เฉพาะสถานะ `draft` หรือ `pending_review` เท่านั้น ปุ่ม/สิทธิ์เผยแพร่เป็น `published` ถูกปิดกั้น หากกรอกวัน-เวลาไม่ครบระบบจะบล็อกไม่ให้ส่งตรวจ และบนมือถือแสดงรายการเป็นการ์ดแนวตั้งที่กรองสถานะได้ใน 1 แตะ

* **Test Scenarios:**

  1. `member` พยายามแก้ไขสถานะเป็น `published` ผ่าน UI หรือ API -> ระบบปฏิเสธ (Permission Denied)

  2. บันทึกกิจกรรมโดยไม่ระบุเวลาเริ่ม-จบ -> ระบบแจ้งเตือนและไม่ให้ส่ง `pending_review`

#### US-04: อนุมัติกิจกรรม และสร้าง Google Calendar Event อัตโนมัติ

* **User Story:** ในฐานะ Lead หรือ Admin ฉันต้องการกด Approve กิจกรรมบนมือถือ แล้วให้ระบบเผยแพร่ขึ้น Web 1 พร้อมสร้างลง Google Calendar ขององค์กรอัตโนมัติ

* **Acceptance Criteria (AAA):**

  * **Arrange:** กิจกรรมมีวัน-เวลา (`startAt`, `endAt`) ครบถ้วน อยู่ในสถานะ `pending_review` และผู้ใช้เป็น `lead` หรือ `admin` ของ Org นั้น

  * **Act:** กดปุ่ม **"อนุมัติและเผยแพร่ (Approve)"** หรือแก้ไขวัน-เวลาของกิจกรรมที่เคย Approve แล้วบันทึกใหม่

  * **Assert:** สถานะเปลี่ยนเป็น `published` และแสดงบน Web 1 ทันที ระบบสร้าง Event ลง Google Calendar ของ Org อัตโนมัติและเก็บ `googleCalendarEventId` ไว้ หากแก้ไขเวลาในภายหลังระบบอัปเดต Event เดิมโดยไม่สร้างซ้ำ และหาก API ขัดข้องจะขึ้นป้าย `"รอซิงก์ปฏิทิน"` พร้อมปุ่มซิงก์ซ้ำได้โดยไม่บล็อกการเผยแพร่บน Web 1

* **Test Scenarios:**

  1. กด Approve ครั้งแรก -> เกิด Event ใหม่ใน Google Calendar 1 รายการ และบันทึก `googleCalendarEventId`

  2. แก้เวลาเริ่มงานของกิจกรรมที่ Approve แล้ว -> Event ใน Google Calendar เปลี่ยนเวลาตามโดยไม่เกิดรายการซ้ำ

  3. กด Unpublish / ยกเลิกกิจกรรม -> Event ใน Google Calendar ถูกลบหรืออัปเดตสถานะยกเลิก

### 1.3 Module: Web 1 — หน้าสาธารณะ สมัครกิจกรรม และบัตร QR (`/`)

#### US-05: สมัครกิจกรรมฟรี + PDPA + รับบัตร QR Check-in บนมือถือ

* **User Story:** ในฐานะประชาชนหรืออาสา ฉันต้องการเปิดดูข่าว/กิจกรรมบนมือถือ กดสมัครเข้าร่วม ยอมรับ PDPA และได้บัตร QR Code ไว้สแกนเข้างานทันที

* **Acceptance Criteria (AAA):**

  * **Arrange:** ผู้ใช้เปิดกิจกรรมที่ `published` บน Web 1 ผ่านมือถือ ที่นั่งยังไม่เต็ม และยังไม่เคยยอมรับ PDPA

  * **Act:** กดปุ่ม **"สมัครเข้าร่วม (ฟรี)"** ยอมรับ PDPA ใน Bottom Sheet แล้วกดยืนยันสมัคร

  * **Assert:** ระบบบันทึกใบสมัครแบบ Atomic Transaction (กันคนกดพร้อมกันเกินโควตา) สร้างรหัสตั๋ว (`CH-XXXXXX`) และ QR Code ในแท็บ **"กิจกรรมของฉัน"** ทันที และส่งอีเมลยืนยันเฉพาะกรณีที่ล็อกอินด้วย Email หรือ Google (ไม่ส่งซ้ำหากล็อกอินด้วย LINE)

* **Test Scenarios:**

  1. เหลือ 1 ที่นั่ง มี 2 เครื่องกดสมัครพร้อมกันบนมือถือ -> สำเร็จ 1 เครื่อง อีก 1 เครื่องขึ้นแจ้งเตือน "ที่นั่งเต็มแล้ว"

  2. สมัครเสร็จแล้วเปิดแท็บ "กิจกรรมของฉัน" -> แสดง QR Code เต็มจอชัดเจนพร้อมรหัสตั๋ว 6 หลัก

#### US-06: ยกเลิกสิทธิ์ด้วยตนเองล่วงหน้า 24 ชั่วโมง

* **User Story:** ในฐานะผู้สมัครกิจกรรม ฉันต้องการยกเลิกสิทธิ์บนมือถือได้หากติดธุระล่วงหน้า เพื่อคืนที่นั่งให้คนอื่น

* **Acceptance Criteria (AAA):**

  * **Arrange:** ผู้ใช้มีใบสมัครที่ยืนยันแล้วและยังไม่เช็กอิน โดยเปรียบเทียบเวลาปัจจุบันกับ `startAt`

  * **Act:** เปิดหน้าบัตรเข้าร่วมในแท็บ **"กิจกรรมของฉัน"** แล้วกดปุ่ม **"ยกเลิกการเข้าร่วม"** (เมื่อเวลาเหลือมากกว่าหรือเท่ากับ 24 ชั่วโมง)

  * **Assert:** หากเหลือเวลามากกว่าหรือเท่ากับ 24 ชั่วโมง ระบบเปลี่ยนสถานะเป็น `cancelled` และคืนโควตาที่นั่ง (`+1`) ทันทีแบบ Atomic แต่หากเหลือน้อยกว่า 24 ชั่วโมงหรือเช็กอินไปแล้ว ระบบจะซ่อนหรือปิดปุ่มยกเลิกสิทธิ์

* **Test Scenarios:**

  1. กดยกเลิกก่อนเริ่มงาน 25 ชม. -> ยกเลิกสำเร็จ และโควตาที่นั่งว่างเพิ่มขึ้น 1 ทันที

  2. เปิดหน้าบัตรก่อนเริ่มงาน 2 ชม. -> ปุ่มยกเลิกไม่แสดง

### 1.4 Module: Web 2 — ระบบเช็กอินหน้างานบนมือถือ & Export CSV

#### US-07: เช็กอินหน้างานด้วยกล้องมือถือ / ค้นหาชื่อ / กรอกรหัสตั๋ว

* **User Story:** ในฐานะทีมงานหน้างาน ฉันต้องการใช้มือถือสแกน QR หรือค้นหาชื่อผู้สมัครเพื่อเช็กอินเข้างานได้อย่างรวดเร็ว

* **Acceptance Criteria (AAA):**

  * **Arrange:** ทีมงานเปิดหน้า **Check-in Desk** บนมือถือ และมีรายชื่อผู้สมัครที่ยืนยันสิทธิ์ไว้แล้ว

  * **Act:** เช็กอินผู้สมัครผ่านกล้องสแกน QR, ค้นหาด้วยชื่อ/อีเมล/เบอร์โทร/LINE ID, หรือกรอกรหัสตั๋ว (`CH-XXXXXX`) แล้วกดปุ่ม **"Export CSV"**

  * **Assert:** ระบบเปลี่ยนสถานะเป็น `checked_in` ทันที ป้องกันการเช็กอินตั๋วใบเดิมซ้ำ (แจ้งเตือน `"เช็กอินไปแล้วเมื่อเวลา XX:XX"`) และดาวน์โหลดไฟล์ CSV รายชื่อผู้สมัครพร้อมรหัสตั๋วและสถานะเช็กอินได้ทันที

* **Test Scenarios:**

  1. สแกน QR Code ที่ถูกต้องด้วยกล้องมือถือ -> ขึ้นหน้าจอสีเขียว "เช็กอินสำเร็จ" ภายใน 1–2 วินาที

  2. นำ QR เดิมมาสแกนซ้ำ -> ขึ้นแถบเตือนสีเหลืองว่าเช็กอินแล้ว ไม่นับยอดซ้ำ

### 1.5 Module: Web 3 — คลังข้อมูลและรหัสผ่านทีมแบบกระชับ (`/vault`)

#### US-08: จัดเก็บรหัสผ่านทีมและล้างคลิปบอร์ดอัตโนมัติบนมือถือ

* **User Story:** ในฐานะทีมงานองค์กร ฉันต้องการดูและคัดลอกรหัสผ่านบัญชีส่วนกลางของทีม (เช่น เพจ, LINE OA) บนมือถืออย่างปลอดภัย

* **Acceptance Criteria (AAA):**

  * **Arrange:** ผู้ใช้ล็อกอินอยู่บนมือถือ และเปิดหน้า `/vault` เพื่อดูโฟลเดอร์ส่วนตัว (`Personal`) หรือโฟลเดอร์ทีม (`Team`)

  * **Act:** เปิดดูรายการรหัสผ่านที่ได้รับสิทธิ์และกดปุ่ม **Copy Password**

  * **Assert:** เฉพาะสมาชิกองค์กรบทบาท `member`, `editor`, `lead`, หรือ `admin` ที่เป็นเจ้าของโฟลเดอร์หรือได้รับสิทธิ์แชร์จึงเข้าถึงรายการนั้นได้ โดย `editor` ใช้ Vault ได้ตาม requirement ปัจจุบัน และสมาชิกบทบาท `member` ที่ lead/admin แชร์โฟลเดอร์ทีมแบบระบุชื่อจะอ่านรายการและเปิดดูคีย์ได้ แต่แก้ไขรายการไม่ได้แม้แชร์ระดับ edit (ระดับแก้ไขสงวนไว้ editor ขึ้นไป) (ผู้ใช้ `public`/`web_member` หรือผู้ที่ไม่ใช่สมาชิกองค์กรเดียวกัน/ผู้ที่ไม่ได้รับสิทธิ์ถูกบล็อกทั้งหน้าเว็บและ Rules) เมื่อคัดลอกสำเร็จระบบจะแสดงตัวนับถอยหลัง 30 วินาที ล้างคลิปบอร์ดอัตโนมัติเมื่อครบเวลา และบันทึกประวัติลง `vault_audit_logs`

* **Test Scenarios:**

  1. ผู้ใช้ทั่วไป (`public`) หรือสมาชิก Org อื่นที่ไม่ได้รับสิทธิ์เปิดลิงก์ `/vault` -> ถูกปฏิเสธการเข้าถึง

  2. กดคัดลอกรหัสผ่าน -> บันทึก Log (`action: copy`) พร้อมชื่อผู้ใช้และเวลาลง Audit Log ทันที

## 2. แผนลำดับการพัฒนา (5 Steps — จากง่ายไปยาก)

### Step 1: โครงสร้างพื้นฐาน Auth, Multi-Org & Auto-Invite

* **Firestore Data Model:**

  * `users_public/{uid}`: `displayName`, `photoURL`, `primaryOrgId` (string | null), `authProvider` (`'line' | 'google' | 'password'`)

  * `users_private/{uid}`: `email`, `phone`, `lineUserId`, `pdpaAccepted`, `pdpaAcceptedAt`

  * `organizations/{orgId}`: `name`, `ownerUid`, `googleCalendarId`, `createdAt`

  * `organizations/{orgId}/members/{uid}`: `role` (`'member' | 'editor' | 'lead' | 'admin'`), `joinedVia` (`'owner' | 'invite_link' | 'direct_add'`), `joinedAt`

  * `org_invites/{inviteCode}`: `orgId`, `orgName`, `defaultRole` (`'member'`), `expiresAt`, `isActive`

* **Business Logic & Security:**

  * ใช้ Transaction ตรวจ `users_public/{uid}.primaryOrgId == null` ก่อนสร้าง Org ใหม่ เพื่อบังคับ **1 คน 1 Primary Org**

  * เมื่อเปิดลิงก์ `/join/{inviteCode}` และล็อกอินแล้ว เพิ่มสมาชิกเข้า `organizations/{orgId}/members/{uid}` อัตโนมัติโดยคง `primaryOrgId` เดิมไว้

* **จุดเช็กงาน (DoD):**

  * \[ \] ล็อกอินผ่านมือถือด้วย LINE / Google / Email แล้วเข้าหน้าหลักได้ทันที

  * \[ \] สร้าง Primary Org ได้เพียง 1 แห่ง (พยายามสร้างแห่งที่ 2 ระบบบล็อกได้)

  * \[ \] ส่งลิงก์เชิญให้บัญชีอื่นกดเข้า Org ได้อัตโนมัติ และสลับดูข้อมูลระหว่าง 2 Org ได้โดยข้อมูลไม่ปนกัน

### Step 2: Web 2 — สร้างโครงการ/กิจกรรม และระบบ Approve (`/hub`)

* **Firestore Data Model:**

  * `projects/{projectId}`: `orgId`, `title`, `description`, `status` (`'active' | 'archived'`), `createdBy`

  * `projects/{projectId}/tasks/{taskId}`: `title`, `status` (`'todo' | 'in_progress' | 'done'`), `assigneeUid`, `dueDate`

  * `campaigns/{campaignId}`: `orgId`, `projectId`, `type` (`'event' | 'news'`), `title`, `summary`, `content`, `location`, `startAt`, `endAt`, `capacityMode` (`'unlimited' | 'limited'`), `maxParticipants`, `confirmedCount`, `status` (`'draft' | 'pending_review' | 'published'`), `googleCalendarEventId`, `calendarSyncStatus` (`'pending' | 'synced' | 'failed'`), `createdBy`, `approvedBy`

* **Business Logic & Security:**

  * `member` สร้าง/แก้ไข `campaigns` ได้เฉพาะเมื่อ `status in ['draft', 'pending_review']`

  * `lead` และ `admin` อัปเดต `status` เป็น `'published'` หรือส่งกลับเป็น `'draft'` ได้

* **จุดเช็กงาน (DoD):**

  * \[ \] บัญชี `member` สร้างกิจกรรมและส่งตรวจได้ แต่กด Publish เองไม่ได้ (โดนบล็อกทั้งหน้าเว็บและ Firestore Rules)

  * \[ \] บัญชี `lead`/`admin` กด Approve บนมือถือได้ใน 1 แตะ และสถานะเปลี่ยนเป็น `published` ทันที

### Step 3: Web 1 — หน้าสาธารณะ สมัครฟรี และบัตร QR (`/`)

* **Firestore Data Model:**

  * `campaigns/{campaignId}/registrations/{uid}`: `uid`, `fullName`, `contactEmail`, `phone`, `lineUserId`, `authProvider`, `participantCode` (เช่น `CH-8F3A12`), `checkInToken` (UUID), `status` (`'confirmed' | 'checked_in' | 'cancelled'`), `registeredAt`, `checkedInAt`, `checkedInBy`

* **Business Logic & Security:**

  * **Register Transaction:** ตรวจ `status == 'published'` และ `confirmedCount < maxParticipants` (กรณีจำกัดโควตา) บันทึกใบสมัครและเพิ่ม `confirmedCount + 1` พร้อมกัน ส่งอีเมลยืนยันเฉพาะ `authProvider != 'line'`

  * **Self-Cancel Transaction:** ตรวจ `status == 'confirmed'` และ `now <= startAt - 24h` เปลี่ยน `status = 'cancelled'` และลด `confirmedCount - 1`

* **จุดเช็กงาน (DoD):**

  * \[ \] ทดสอบกดสมัครพร้อมกัน 2 เครื่องเมื่อเหลือ 1 ที่นั่ง -> สำเร็จ 1 เครื่อง อีก 1 เครื่องขึ้น "ที่นั่งเต็มแล้ว"

  * \[ \] เปิดแท็บ "กิจกรรมของฉัน" บนมือถือแล้วแสดง QR Code ชัดเจน สแกนอ่านค่าได้จริง

  * \[ \] กดยกเลิกก่อนเริ่มงาน 25 ชม. -> คืนที่นั่งสำเร็จ / เหลือเวลาน้อยกว่า 24 ชม. -> ปุ่มยกเลิกหายไป

### Step 4: Web 2 — เช็กอินหน้างาน + Export CSV + Auto Google Calendar

* **Business Logic & API:**

  * **Auto Google Calendar Sync:** เมื่อ `campaigns/{id}` เปลี่ยนเป็น `'published'` หรือแก้เวลาขณะ `'published'` เรียก Google Calendar API ไปยัง `organizations/{orgId}.googleCalendarId`:

    * หาก `googleCalendarEventId == null` -> เรียก `events.insert()` และบันทึก `googleCalendarEventId`

    * หาก `googleCalendarEventId != null` -> เรียก `events.patch()` อัปเดต Event เดิม (ป้องกันการสร้างซ้ำ)

    * หาก API Error -> ตั้งค่า `calendarSyncStatus: 'failed'` โดยไม่ Rollback สถานะ `'published'` และมีปุ่มกดซิงก์ซ้ำได้

  * **Multi-Mode Check-in Desk:** รองรับสแกน QR (`checkInToken`), ค้นหาชื่อ/อีเมล/LINE ID, และกรอกรหัสตั๋ว (`participantCode`) พร้อมป้องกันการสแกนตั๋วซ้ำ

  * **Export CSV:** ดาวน์โหลดไฟล์ UTF-8 with BOM (`รหัสตั๋ว, ชื่อ-นามสกุล, อีเมล, เบอร์โทร, LINE ID, สถานะ, เวลาเช็กอิน`)

* **จุดเช็กงาน (DoD):**

  * \[ \] ใช้กล้องมือถือเปิดหน้าเว็บสแกน QR บัตรผู้สมัคร -> เปลี่ยนสถานะเป็น `checked_in` ทันที และสแกนซ้ำขึ้นแจ้งเตือน

  * \[ \] กด Approve กิจกรรม -> มี Event ปรากฏใน Google Calendar ขององค์กรอัตโนมัติ และเมื่อแก้เวลาเริ่มงาน Event ในปฏิทินอัปเดตตามโดยไม่สร้างซ้ำ

### Step 5: Web 3 — คลังข้อมูลและรหัสผ่านทีม (`/vault`)

* **Firestore Data Model:**

  * `vault_folders/{folderId}`: `orgId`, `type` (`'personal' | 'team'`), `name`, `ownerUid`, `sharedWithUids` (string\[\])

  * `vault_items/{itemId}`: `folderId`, `orgId`, `title`, `username`, `encryptedPassword` (AES-256-GCM), `url`, `note`, `updatedAt`

  * `vault_audit_logs/{logId}` *(Append-only)*: `orgId`, `itemId`, `itemTitle`, `actorUid`, `actorName`, `action` (`'reveal' | 'copy' | 'create' | 'update' | 'delete' | 'share'`), `createdAt`

* **Business Logic & Security:**

  * ปฏิเสธผู้ใช้ `public` หรือผู้ที่ไม่ได้อยู่ใน `organizations/{orgId}/members` และไม่ได้ถูกแชร์ใน `sharedWithUids`

  * ถอดรหัสผ่านฝั่ง Server และบันทึก `vault_audit_logs` ทุกครั้งที่มีการดูหรือคัดลอก พร้อมล้าง Clipboard บนมือถืออัตโนมัติใน 30 วินาที

* **จุดเช็กงาน (DoD):**

  * \[ \] ผู้ใช้ `public` หรือสมาชิก Org อื่นที่ไม่ได้รับสิทธิ์ถูกปฏิเสธการเข้าถึงทั้งหน้าเว็บและ Firestore Rules

  * \[ \] กดคัดลอกรหัสผ่านบนมือถือ -> นับถอยหลังล้าง Clipboard ครบ 30 วินาที และมีรายการบันทึกใน Audit Log ทันที

## 3. สรุปโครงสร้าง API Endpoints ทั้งหมด

| Method & Endpoint | Step | หน้าที่หลัก | 
| ----- | ----- | ----- | 
| `POST /api/orgs` | 1 | สร้าง Primary Org (ตรวจเงื่อนไข 1 คน 1 Primary Org) | 
| `POST /api/orgs/{orgId}/invites` & `POST /api/invites/{code}/join` | 1 | สร้างลิงก์เชิญและกดเข้าร่วม Org อัตโนมัติ | 
| `POST /api/campaigns/{id}/approve` | 2, 4 | เปลี่ยนสถานะเป็น `published` + ยิง Google Calendar Sync | 
| `POST /api/campaigns/{id}/register` & `POST /api/campaigns/{id}/cancel` | 3 | สมัคร/ยกเลิกแบบ Atomic Transaction + สร้าง QR + ส่งอีเมล | 
| `POST /api/campaigns/{id}/checkin` & `GET /api/campaigns/{id}/export-csv` | 4 | เช็กอิน 3 โหมด + ส่งออกรายชื่อ CSV | 
| `POST /api/vault/items/{id}/access` & `POST /api/vault/items` | 5 | เข้ารหัส/ถอดรหัสผ่าน + บันทึก Audit Log | 
