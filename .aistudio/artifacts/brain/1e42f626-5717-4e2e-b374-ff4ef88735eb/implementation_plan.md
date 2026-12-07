# สถาปัตยกรรมแพลตฟอร์ม 3 เว็บไซต์เชื่อมโยงบัญชีกลาง (Nuxt 4 + Firebase)

แผนวิเคราะห์และออกแบบระบบสำหรับองค์กรนักกิจกรรมและทีมขับเคลื่อนประชาสัมพันธ์ ประกอบด้วยเว็บแอปพลิเคชัน 3 ระบบแบบ Mobile-First Responsive ที่ใช้ฐานข้อมูลผู้ใช้และระบบยืนยันตัวตนกลางร่วมกันบน Firebase ภายใต้โครงสร้าง Nuxt 4 Monorepo โดยเชื่อมโยงวงจรการทำงานระหว่างเว็บทีมงานภายใน (Back Office) และเว็บข่าวสารสาธารณะแบบครบวงจร

---

### User Review & Critical Decisions

> [!IMPORTANT]
> สรุปข้อกำหนดล่าสุดที่ปรับปรุงเข้าสู่สถาปัตยกรรมทั้งหมดแล้ว

- **Confirmed Revision 1 (10-Min QR Payment + Bank Email Webhook)**: กิจกรรมที่มีค่าใช้จ่ายใช้ระบบ **QR Code ที่มีเวลาจำกัด 10 นาที** เชื่อมต่อ **Webhook ยืนยันยอดอัตโนมัติจากอีเมลแจ้งเตือนของธนาคาร** (ในกรณีปกติระบบยืนยันสิทธิ์ให้อัตโนมัติทันทีโดยไม่ต้องมีคนอนุมัติ)
- **Confirmed Revision 2 (Post-Upload Slip & Exception Approvals on Web 1 & Web 2)**:
  - ผู้เข้าร่วมสามารถ **อัปโหลดสลิปหลักฐานการโอนย้อนหลังได้ทั้งบน Web 1 และ Web 2** เพื่อเก็บเป็นหลักฐานประกอบ (โดยกรณีจ่าย QR ปกติไม่บล็อกสิทธิ์รอคนอนุมัติ)
  - กรณีพิเศษที่ต้องให้ทีมงานกดอนุมัติ ได้แก่ **ชำระเงินสดกับทีมงาน**, **ฝากคนอื่นโอนชำระแทน**, หรือ **โอนนอกรอบเวลา 10 นาที** โดยอัปโหลดหลักฐานได้ทั้งจากฝั่ง Web 1 และ Web 2
- **Confirmed Revision 3 (Flexible Capacity Control)**: ใน Web 2 ทีมงานกำหนดได้ว่ากิจกรรมแต่ละรายการ **จำกัดจำนวนผู้เข้าร่วม** (เช่น รับ 50 คน พร้อมระบบกันที่นั่งชั่วคราว 10 นาทีระหว่างรอโอน) หรือ **ไม่จำกัดจำนวนผู้เข้าร่วม**
- **Confirmed Revision 4 (Web 3: Passbolt Core + KeePass Import/Export)**: ยกระดับ Web 3 ตามฟีเจอร์หลักของ **Passbolt** (สิทธิ์ระดับโฟลเดอร์และระดับรายการ Read / Update / Owner, แชร์ให้บุคคลหรือกลุ่มทีมงาน, Password Generator, TOTP/2FA, Audit Log) พร้อมรองรับ **Import / Export ไฟล์ฐานข้อมูล KeePass (`.kdbx` และ KeePass XML)** โดยแปลงกลุ่มใน KeePass เป็นโฟลเดอร์ใน Web 3 ได้อัตโนมัติ
- **Confirmed Core Constraints**: คงโครงสร้าง **Nuxt 4 Monorepo + Firebase**, ล็อกอินรวมศูนย์ด้วย **Email / Google / LINE Login (Custom Token)**, ไม่มีฟีเจอร์ Voice/Video Call ใน Web 2 และ Web 2 ทำหน้าที่เป็น Back Office ของ Web 1 ครบวงจร

---

### 1. Overview & Core Concept

#### What It Does
แพลตฟอร์มเดียวที่รวม 3 เว็บแอปพลิเคชันแบบ Mobile-First Responsive ซึ่งเชื่อมโยงตัวตนผู้ใช้ (`uid` กลาง) และบทบาทข้ามระบบบน Firebase:

1. **Web 1 — Public Portal (เว็บข่าวสารและสมัครกิจกรรม)**: สำหรับบุคคลทั่วไป อ่านข่าวประชาสัมพันธ์ ข่าวสรุปผลโครงการ และกิจกรรมที่เปิดรับสมัคร ล็อกอินด้วย Email / Google / LINE สมัครเข้าร่วมกิจกรรม (ทั้งแบบฟรีและแบบชำระเงินผ่าน QR Code นับถอยหลัง 10 นาที) อัปโหลดสลิปหลักฐานย้อนหลังได้ และดูสถานะบัตรเข้าร่วมของตนเอง
2. **Web 2 — Activist & Campaign Hub & Back Office (เว็บบริหารโครงการ กระทู้ และ Back Office ของเว็บ 1)**: ศูนย์ทำงานของทีมงานภายใน ประกอบด้วย:
   - **Asana-style Project Management**: จัดการโครงการ งานย่อย ผู้รับผิดชอบ และกำหนดส่ง (Board / List / My Tasks)
   - **Discussion Boards**: กระดานกระทู้พูดคุยแยกตามโครงการหรือประเด็นงาน
   - **Web 1 CMS & Capacity Manager**: เขียนคอนเทนต์ประชาสัมพันธ์โครงการ ตั้งค่าฟรี/มีค่าใช้จ่าย ตั้งค่าจำกัดหรือไม่จำกัดจำนวนผู้รับ และเมื่อจบโครงการสามารถเขียนข่าวสรุปผลส่งกลับไปแสดงบน Web 1 ได้ทันที
   - **Registration & Exception Approval Desk**: ดูยอดผู้สมัครแบบเรียลไทม์, อัปโหลดสลิปแทนผู้เข้าร่วม, บันทึกการรับเงินสด, และอนุมัติรายการเฉพาะเคสพิเศษ (เงินสด / ฝากโอน / นอกรอบ 10 นาที)
3. **Web 3 — Org Credential Vault (Passbolt-inspired Team Vault + KeePass Sync)**: คลังจัดเก็บรหัสผ่านสำหรับทีมงานและส่วนตัว รองรับการแชร์ระดับโฟลเดอร์และระดับรายการ (Read / Update / Owner), ตัวสร้างรหัสผ่าน, TOTP, Audit Log และ Import/Export ไฟล์ `.kdbx` ของ KeePass

#### Target Audience & Persona
- **บุคคลทั่วไป / ผู้สนับสนุน (Public Member)**: ใช้งาน Web 1 ผ่านมือถือเป็นหลัก สมัครกิจกรรม ชำระ QR ภายใน 10 นาที หรือแนบหลักฐานย้อนหลัง
- **ทีมงาน / นักกิจกรรม / ฝ่ายประชาสัมพันธ์ (Staff & Activist)**: ใช้ Web 2 วางแผนงานในบอร์ด เผยแพร่กิจกรรมขึ้น Web 1 รับยอดและช่วยอัปโหลดหลักฐานให้ผู้ร่วมงานหน้างาน รวมถึงใช้ Web 3 จัดการรหัสผ่านทีม
- **ผู้ดูแลองค์กร / เหรัญญิก (Org Admin & Finance Lead)**: อนุมัติเคสชำระเงินสด/ฝากโอน ตรวจความถูกต้องของ Webhook ธนาคาร และดูแลสิทธิ์/Audit Log ใน Web 3

#### Key Value
- **Zero-Friction Payment Automation**: กรณีปกติคนโอน QR ภายใน 10 นาที ระบบจับคู่กับอีเมลธนาคารผ่าน Webhook แล้วยืนยันสิทธิ์ทันที ลดภาระทีมงานไม่ต้องมานั่งตรวจสลิปทุกคน แต่ยังรองรับความยืดหยุ่นแบบภาคสนาม (เงินสด/ฝากโอน/แนบสลิปทีหลัง)
- **Passbolt Workflow + KeePass Portability**: ย้ายข้อมูลจาก/ไปยัง KeePass (`.kdbx`) ได้ทันที ไม่เกิด Vendor Lock-in และแบ่งสิทธิ์การใช้บัญชีองค์กรได้ละเอียด

---

### 2. User Experience & Visual Design

#### Key User Flows: Campaign, 10-Min QR Webhook & Slip Upload

```
[Web 2: สร้างกิจกรรม]
  • กำหนดความจุ: [จำกัดจำนวน (เช่น 50 ที่นั่ง)] หรือ [ไม่จำกัด]
  • กำหนดค่าใช้จ่าย: [ฟรี] หรือ [มีค่าดำเนินการ (บาท)] ──► Publish ขึ้น Web 1
                                                                   │
[Web 1: ผู้ใช้กดสมัคร] ◄───────────────────────────────────────────┘
  │
  ├─► (1) กิจกรรมฟรี: จองสิทธิ์สำเร็จทันที (confirmed)
  │
  └─► (2) กิจกรรมมีค่าดำเนินการ:
        ├─► [ปกติ: QR Code 10 นาที + Bank Email Webhook]
        │     • ระบบสร้าง QR (ยอดเงิน/อ้างอิงเฉพาะ) + ล็อกที่นั่งชั่วคราว 10 นาที
        │     • อีเมลแจ้งเงินเข้าธนาคาร -> Email Parser ยิง Webhook เข้าระบบ
        │     • ยืนยันสิทธิ์อัตโนมัติ (verified_auto) โดยไม่ต้องรอคนกดอนุมัติ
        │     • ผู้ใช้สามารถอัปโหลดสลิปย้อนหลังบน Web 1 (หรือทีมงานอัปโหลดให้บน Web 2) ได้ตลอดเวลา
        │
        └─► [กรณีพิเศษ: ชำระเงินสดกับทีมงาน / ฝากคนอื่นโอน / เกินเวลา 10 นาที]
              • เลือกช่องทางพิเศษ -> อัปโหลดสลิป/ใบรับเงินได้ทั้งทาง Web 1 หรือ Web 2
              • สถานะเป็น pending_staff_approval -> ทีมงานใน Web 2 กดอนุมัติ (verified_manual)
```

1. **Web 1 — Registration, Countdown & Later Slip Upload**:
   - หน้ากิจกรรมแสดงสถานะที่นั่งแบบชัดเจน (เช่น `เหลือ 12 / 50 ที่นั่ง` หรือ `เปิดรับไม่จำกัดจำนวน`)
   - เมื่อเลือกชำระด้วย QR Code ระบบจะเปิดหน้าจอ **10:00 Countdown** พร้อมยอดเงินที่ระบุทศนิยม/รหัสอ้างอิงเฉพาะ (เพื่อให้จับคู่กับอีเมลธนาคารได้แม่นยำ) และแสดงสถานะรอรับการยืนยันแบบ Real-time
   - เมื่อ Webhook ยืนยันแล้ว หน้าจอจะเปลี่ยนเป็น **"ยืนยันสิทธิ์อัตโนมัติแล้ว"** ทันที และยังคงมีปุ่ม **"อัปโหลดสลิปเก็บเป็นหลักฐานเพิ่มเติม"** ให้แนบภายหลังได้
   - หากผู้ใช้เลือก **"ชำระเงินสดหน้างาน / ฝากผู้อื่นโอน"** ระบบจะเปิดช่องแนบสลิปหรือหมายเหตุ เพื่อส่งเข้าคิวอนุมัติของทีมงานใน Web 2

2. **Web 2 — Back Office, Slip Desk & Asana Workspace**:
   - แท็บ **Registrations & Payments** แยกตัวกรองชัดเจน: `ยืนยันอัตโนมัติ (Webhook)` · `รออนุมัติ (เงินสด/ฝากโอน)` · `รอชำระ (10 นาที)` · `แนบสลิปแล้ว / ยังไม่แนบสลิป`
   - ทีมงานสามารถ **อัปโหลดสลิปให้ผู้สมัครรายคนได้จาก Web 2** (เช่น กรณีผู้เข้าร่วมส่งสลิปมาทาง LINE แชทให้แอดมินช่วยบันทึก) รวมถึงกดอนุมัติเคสเงินสด/ฝากโอน
   - แท็บ **Web 1 CMS**: ใช้สร้างหน้ากิจกรรม ตั้งค่า `จำกัด / ไม่จำกัดจำนวน` และเขียนข่าวสรุปผลหลังจบโครงการเพื่อส่งกลับไปแสดงที่ Web 1

3. **Web 3 — Passbolt-style Vault & KeePass Import/Export**:
   - **Resource & Folder Workspace**: ด้านซ้ายเป็นรายการ Folders (ส่วนตัว / ทีมงาน / คอลเลกชัน) ด้านขวาเป็นตารางรายการบัญชี พร้อมปุ่ม Quick Copy Username, Quick Copy Password, Copy 2FA TOTP, และปุ่ม **Share** เพื่อกำหนดสิทธิ์รายบุคคล/รายกลุ่ม (`Read` / `Update` / `Owner`)
   - **KeePass Import / Export Modal**: อัปโหลดไฟล์ `.kdbx` หรือ `.xml` -> กรอกรหัสผ่านของไฟล์ KeePass เพื่อถอดโครงสร้างในหน้าจอ Preview -> เลือกว่าจะนำเข้าเป็นโฟลเดอร์ใหม่หรือผสานเข้าคอลเลกชันที่มีอยู่ และสามารถกด Export โฟลเดอร์ที่ตนมีสิทธิ์ออกมาเป็น `.kdbx` เพื่อสำรองข้อมูลออฟไลน์ได้

#### Visual Identity & Theme
- **Aesthetic Direction**: *Civic Editorial & Tactical Workspace* — Web 1 เน้นความโปร่ง อ่านข่าวและบทความสรุปโครงการได้สบายตาบนมือถือ, Web 2 & 3 เน้นความชัดเจนของข้อมูล ตาราง และสถานะการทำงาน
- **Color Palette (60-30-10 Rule)**:
  - **60% Neutral Canvas**: Light Mode (`#F8FAFC` / `#FFFFFF`), Dark Mode สำหรับ Web 2 & 3 (`#0B1120`)
  - **30% Structural Surfaces**: กรอบ Hairline (`1px solid #E2E8F0`) แยกสัดส่วนชัดเจน ไม่ซ้อนการ์ดในการ์ด
  - **10% Accent Budget**: **Civic Indigo (`#2563EB`)** เป็นสีหลักของการกระทำสำคัญ คู่กับสีสถานะพร้อมข้อความกำกับเสมอ (`#0D9488` ยืนยันอัตโนมัติ/อนุมัติแล้ว, `#D97706` นับถอยหลัง 10 นาที/รออนุมัติ, `#DC2626` หมดเวลา/ถูกปฏิเสธ)
- **Typography & Hierarchy (2+1 Rule)**:
  - **Display & Headings**: `Plus Jakarta Sans` + `Noto Sans Thai`
  - **Body Prose**: `Sarabun` / `Noto Sans Thai`
  - **Countdown, Currency, Credentials & Audit Logs**: `JetBrains Mono` พร้อม `tabular-nums` (ตัวเลขเวลานับถอยหลัง `09:59` และยอดเงินไม่กระโดด)
- **Mobile-First & Responsive Discipline**:
  - **Thumb-Zone Bottom Navigation**: บนมือถือใช้ Fixed Bottom Tab Bar สูง $\le 64\text{px}$ (Sticky Surface รวม $\le 15\%$ ของหน้าจอ) ปุ่มกดทุกจุดมีขนาดสัมผัสขั้นต่ำ `44x44px`
  - **Desktop Expansion**: ขยายเป็น Sidebar + Multi-column Kanban/Vault View เต็มพื้นที่บนหน้าจอขนาดใหญ่
  - **Zero-Pill Metadata**: เมตาดาต้าแสดงด้วยข้อความคั่น `·` ลดความรกของป้ายสี

#### Interactive Feedback & Motion
- **Live Payment Countdown & Webhook Listener**: ตัวนับถอยหลัง 10 นาทีทำงานสอดคล้องกับเวลา Server (`expiresAt`) และเปลี่ยนหน้าจออัตโนมัติทันทีที่ Firestore ได้รับอัปเดตจาก Webhook
- **KeePass Import Validation**: แสดง Progress และสรุปจำนวน Folders/Entries ที่จะนำเข้าก่อนกดยืนยันจริง

---

### 3. Key Product Decisions & Trade-Offs

- **Decision 1: Nuxt 4 Monorepo + Shared Layer สำหรับ 3 แอป**
  - *Chosen Approach*: ใช้ **pnpm Workspace + Nuxt 4 Layers** แชร์ Auth, RBAC, Design Tokens, VueFire แต่แยก deploy เป็น 3 Nuxt Apps (`portal`, `hub`, `vault`) บน Firebase Project เดียวกัน
  - *Why*: แยกขนาดแอปและ Security Boundary ชัดเจน ขณะที่เชื่อม Session และ `uid` ร่วมกันได้สมบูรณ์

- **Decision 2: Bank Email-to-Webhook + 10-Min Payment Hold & Capacity Lock**
  - *Chosen Approach*:
    - เมื่อผู้ใช้เริ่มจ่ายเงิน QR ระบบสร้าง `payment_intents` ที่มีอายุ **10 นาที** พร้อมกำหนดยอดเงินแบบ Unique Sub-unit (เช่น `150.07` บาท หรือรหัสอ้างอิงท้ายยอด) หรือรหัสอ้างอิงใน PromptPay/Bill Payment เพื่อลดความคลาดเคลื่อนเวลาจับคู่กับอีเมลธนาคาร
    - ใช้บริการรับอีเมลอัตโนมัติ (เช่น **Gmail API Push / Google Apps Script / Cloudflare Email Worker**) ส่งต่อเนื้อหาอีเมลแจ้งเตือนเงินเข้าจากธนาคารมายัง Webhook Endpoint ที่ลงนามด้วย Secret HMAC (`X-Webhook-Signature`)
    - Webhook แกะยอดเงิน + เวลา -> ค้นหา `payment_intents` ที่ยังไม่หมดอายุ -> อัปเดตสถานะเป็น `verified_auto` แบบ Atomic Transaction
    - สำหรับกิจกรรมแบบ **จำกัดจำนวน (`limited`)** ระบบใช้ Firestore Transaction นับจำนวน `confirmed + active_10min_holds < maxParticipants` เพื่อกันที่นั่งซ้อนกัน และปลดล็อกที่นั่งทันทีเมื่อครบ 10 นาทีโดยไม่มียอดเข้า
  - *Why*: ตอบโจทย์การยืนยันอัตโนมัติจากอีเมลธนาคารได้จริงโดยไม่ต้องเสียค่าธรรมเนียม Payment Gateway และป้องกันปัญหาคนแย่งกดสมัครเกินโควตา
  - *Alternatives Considered*: ใช้ Slips-OCR API บังคับทุกคน (มีค่าใช้จ่ายต่อสลิปและต้องให้คนอัปโหลดทุกครั้ง) หรือเปิดโอนแบบไม่จับเวลา (จับคู่ยอดเงินกับคนที่โอนซ้ำกันยากและกั๊กที่นั่งค้างไว้นาน)

- **Decision 3: Dual-Track Slip Upload (Evidence vs. Exception Approval) บนทั้ง Web 1 และ Web 2**
  - *Chosen Approach*: แยกความหมายของ "การอัปโหลดสลิป" ออกจาก "การรออนุมัติ":
    - Track A (`normal_qr_webhook`): ยืนยันสิทธิ์ด้วย Webhook แล้ว การอัปโหลดสลิปบน Web 1 หรือ Web 2 เป็นเพียงการแนบหลักฐานเพิ่มเติม (`evidenceSlipPath`) ไม่กระทบสิทธิ์ที่ยืนยันแล้ว
    - Track B (`cash` / `proxy_transfer` / `expired_manual`): ต้องให้ทีมงานใน Web 2 ตรวจสอบและกดอนุมัติ (`pending_staff_approval` -> `verified_manual`) โดยอัปโหลดสลิป/ใบเสร็จได้ทั้งจากฝั่ง Web 1 และ Web 2
  - *Why*: ทำให้ Workflow ปกติไหลลื่นแบบ Zero-Admin-Bottleneck แต่ยังรองรับความจริงของการทำงานภาคสนามที่มีคนจ่ายเงินสดหรือฝากเพื่อนโอน

- **Decision 4: Web 3 ใช้โมเดล Passbolt Core + KeePass `.kdbx` Portability**
  - *Chosen Approach*: ออกแบบระบบสิทธิ์ของ Web 3 ตามแบบ Passbolt (มีทั้ง **Group/Team Sharing** และ **Individual Resource Sharing** ด้วย 3 ระดับสิทธิ์: `Read`, `Update`, `Owner`, มี Password Generator, TOTP, และ Activity Audit Log) พร้อมโมดูล **KeePass `.kdbx` / XML Import & Export** (ใช้ไลบรารี `kdbxweb` แปลงไฟล์ `.kdbx` ใน Memory โดยถามรหัสผ่านของไฟล์ KeePass เฉพาะตอน Import/Export เท่านั้น)
  - *Why*: ทีมงานยังคงใช้งาน Web 3 ประจำวันได้คล่องตัวผ่าน SSO (Email / Google / LINE) ตาม RBAC โดยไม่ต้องจำ Master Password ประจำวันเพิ่ม แต่ได้ความสามารถระดับ Passbolt และย้ายฐานข้อมูลเข้า-ออกจาก KeePass ได้ตลอดเวลา
  - *Trade-off Note*: ใช้ Server-mediated Envelope Encryption (AES-256-GCM) เพื่อความสะดวกบนมือถือและรองรับ SSO ข้าม 3 เว็บ หากในอนาคตองค์กรต้องการขยับไปเป็น End-to-End OpenPGP แบบ Passbolt เต็มตัว สามารถเพิ่มชั้น Key-pair Wrapping บน Field `encryptedPayload` ได้โดยใช้ Schema เดิม

---

### 4. Technical Architecture & Data Strategy *(Technical Reference)*

#### System & Component Architecture

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                           Nuxt 4 Monorepo Platform                          │
│                                                                             │
│  ┌─────────────────────┐  ┌──────────────────────┐  ┌────────────────────┐  │
│  │   Web 1: Portal     │  │ Web 2: Hub & BackOff │  │  Web 3: Vault      │  │
│  │ • ฟีดข่าว & สรุปผล  │  │ • Asana Task Board   │  │ • Passbolt-style   │  │
│  │ • กิจกรรม (จำกัด/   │  │ • Discussion Threads │  │   Folders & Shares │  │
│  │   ไม่จำกัดที่นั่ง)  │  │ • Web 1 CMS Publisher│  │ • Password Gen/2FA │  │
│  │ • QR 10 นาที + แนบ  │  │ • ตรวจเคสเงินสด/    │  │ • KeePass (.kdbx)  │  │
│  │   สลิปย้อนหลังได้   │  │   ฝากโอน + แนบสลิป  │  │   Import & Export  │  │
│  └──────────┬──────────┘  └──────────┬───────────┘  └─────────┬──────────┘  │
│             │                        │                        │             │
│             └────────────────────────┼────────────────────────┘             │
│                                      ▼                                      │
│  ┌───────────────────────────────────────────────────────────────────────┐  │
│  │     Shared Nuxt 4 Core Layer (Auth, RBAC, Design System, VueFire)     │  │
│  └──────────────────────────┬──────────────────────────┬─────────────────┘  │
└─────────────────────────────┼──────────────────────────┼────────────────────┘
                              │                          │
              Client SDK (HTTPS / onSnapshot)    Nitro Server / Cloud Functions
                              │                          │
                              ▼                          ▼
┌─────────────────────────────────────────┐  ┌────────────────────────────────┐
│            Firebase Platform            │  │   Serverless & External Hooks  │
│                                         │  │                                │
│  • Firebase Auth (Unified UID + Claims) │◄─┤ • LINE OAuth -> Custom Token   │
│  • Cloud Firestore (Unified DB & Rules) │  │ • Bank Email Parser -> Signed  │
│  • Firebase Storage (ภาพข่าว/สลิปโอน)  │  │   Webhook (10-Min Intent Match)│
│  • Hosting (3 Subdomains)               │  │ • Capacity Lock & Expiry Job   │
└─────────────────────────────────────────┘  │ • Vault AES-GCM + .kdbx Engine │
                                             └────────────────────────────────┘
```

#### 10-Minute QR Payment Webhook & Exception Flow

```
[1] User กดสมัคร (Web 1)
       │
       ▼ (Firestore Transaction: ตรวจ capacityMode limited/unlimited)
[2] สร้าง payment_intent (status: awaiting_payment, expiresAt: now + 10m, matchAmount)
       │
       ├──► [ปกติ] ธนาคารส่งอีเมลเงินเข้า ──► [Email Worker / Apps Script]
       │                                              │ (Signed Webhook POST)
       │                                              ▼
       │                                     [Backend Webhook Handler]
       │                                     • ตรวจ Signature + เช็คเวลายังไม่เกิน 10 นาที
       │                                     • จับคู่ matchAmount/ref -> อัปเดต verified_auto
       │                                     • (เลือกอัปโหลดสลิปภายหลังได้ทั้ง Web 1 & Web 2)
       │
       └──► [กรณีพิเศษ: เงินสด / ฝากโอน / เกิน 10 นาที]
             • ผู้ใช้ (Web 1) หรือ ทีมงาน (Web 2) อัปโหลดสลิป/หลักฐาน
             • สถานะเป็น pending_staff_approval ──► ทีมงานกดอนุมัติใน Web 2 (verified_manual)
```

#### Unified Data Model & Firestore Security Strategy

ออกแบบตามหลัก **PII Isolation**, **Master Gate Subcollections**, **Server-Authoritative Payment & Capacity State**, และ **Strict Security Rules**:

| กลุ่มข้อมูล | โครงสร้าง Collection หลัก | ความสัมพันธ์และแนวทาง Security Rules |
| :--- | :--- | :--- |
| **1. Unified Users & Roles** | `users_public/{uid}`, `users_private/{uid}`, `org_roles/{uid}` (`public` \| `member` \| `lead` \| `admin`) | **PII Isolation**: `users_private` อ่าน/เขียนได้เฉพาะเจ้าของหรือ Admin; `org_roles` เขียนได้เฉพาะ Admin/Server |
| **2. Web 2 Core: Projects & Threads** | `projects/{projectId}`, `projects/{projectId}/members/{uid}`, `projects/{projectId}/tasks/{taskId}`, `threads/{threadId}` & `.../comments/{commentId}` | **Master Gate**: เข้าถึง Task/Thread ได้ต่อเมื่อมีสิทธิ์ใน `projects/{projectId}/members/{uid}` |
| **3. Web 1 <-> Web 2: Campaigns, Capacity & Payments** | `campaigns/{campaignId}` (`sourceProjectId`, `pricingType`: `free` \| `paid`, `feeAmount`, `capacityMode`: `unlimited` \| `limited`, `maxParticipants`, `confirmedCount`, `activeHoldCount`) <br> `campaigns/{campaignId}/registrations/{uid}` (`paymentChannel`: `qr_webhook` \| `cash` \| `proxy_transfer`, `paymentStatus`: `not_required` \| `awaiting_qr` \| `verified_auto` \| `pending_staff_approval` \| `verified_manual` \| `expired` \| `rejected`, `slipStoragePath`, `slipUploadedBy`, `slipUploadedAt`) <br> `payment_intents/{intentId}` (`campaignId`, `uid`, `matchAmount`, `expiresAt`, `matchedEmailTxId`) <br> `articles/{articleId}` (`sourceProjectId`, `articleType`: `news` \| `project_recap`) | **Capacity & Payment Guard**: <br> • `confirmedCount` และ `activeHoldCount` อัปเดตผ่าน Server Transaction เท่านั้น เพื่อป้องกันการสมัครเกิน `maxParticipants` <br> • ผู้ใช้ทั่วไปบน Web 1 อัปโหลด `slipStoragePath` บนเอกสารของตัวเองได้ แต่ **ห้าม** แก้ `paymentStatus` เป็น `verified_auto` หรือ `verified_manual` เอง <br> • `verified_auto` เขียนได้เฉพาะ Webhook Endpoint ที่ผ่าน HMAC verification; `verified_manual` เขียนได้เฉพาะ Staff บน Web 2 |
| **4. Web 3: Passbolt Vault & KeePass** | `vault_groups/{groupId}` & `.../members/{uid}` <br> `vault_folders/{folderId}` & `.../permissions/{principalId}` (`role`: `read` \| `update` \| `owner`) <br> `vault_items/{itemId}` (`folderId`, `encryptedPayload`, `totpEncrypted`, `passwordUpdatedAt`) <br> `vault_items/{itemId}/permissions/{principalId}` (สิทธิ์ระดับรายการแบบ Passbolt) <br> `vault_audit_logs/{logId}` (`action`: `read` \| `copy` \| `create` \| `update` \| `share` \| `import_kdbx` \| `export_kdbx`) | **Granular RBAC & Audit**: ตรวจสิทธิ์ทั้งระดับ Folder และ Resource Item ก่อนถอดรหัสผ่าน Server API และบันทึก Log แบบ Immutable (ห้ามแก้ไข/ลบ) รวมถึงบันทึก Event เมื่อมีการ Import/Export `.kdbx` |

#### Interactive Component & State Mapping

- **Web 1 (Public Portal)**:
  - *Campaign Card & Seat Indicator*: แสดงป้ายจำนวนที่นั่ง (`ไม่จำกัด` หรือ `เหลือ X ที่นั่ง` แบบ `tabular-nums`) และค่าดำเนินการ (`ฟรี` หรือ `QR Code X บาท`)
  - *10-Min QR Checkout & Countdown Panel*: เริ่มต้น 10-Min Payment Intent, แสดง QR, นับถอยหลังเทียบ `expiresAt`, ฟังผลยืนยันอัตโนมัติผ่าน `onSnapshot`, มีปุ่มเปลี่ยนไปช่องทาง `ฝากคนอื่นโอน / เงินสด` และปุ่ม `อัปโหลดสลิปย้อนหลัง` แม้สถานะจะยืนยันแล้ว
- **Web 2 (Hub & Back Office)**:
  - *Project Workspace Tabs*: **Asana Board/List** · **Discussion Threads** · **Web 1 CMS** (ตั้งค่า `capacityMode`, `maxParticipants`, ราคา, ร่างข่าวประชาสัมพันธ์และข่าวสรุปโครงการ) · **Registrations & Payments** (ดูยอดรวม, อัปโหลดสลิปแทนผู้สมัคร, บันทึกเคสเงินสด/ฝากโอน และกดอนุมัติ)
- **Web 3 (Passbolt-inspired Vault)**:
  - *Folder Tree & Resource Table*: กรองตาม Folder/Group, แสดงระดับสิทธิ์ (`Read` / `Update` / `Owner`), ปุ่ม Share Modal (ตั้งสิทธิ์รายคน/รายกลุ่ม), Password Generator + TOTP Live Timer
  - *KeePass `.kdbx` Import/Export Wizard*: อ่าน/สร้างไฟล์ `.kdbx` (หรือ KeePass XML) พร้อม Preview Mapping ระหว่าง KeePass Group <-> Web 3 Folder ก่อนบันทึก
