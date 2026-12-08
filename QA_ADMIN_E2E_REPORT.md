# QA Admin E2E Report — Change makers

วันที่: 2026-12-08 · ขอบเขต: ผู้ใช้ **Admin** (orgRole admin/lead/editor) ทั้งแอป

## 1. สรุปผู้บริหาร

เขียน **E2E/admin test suite ใหม่ 52 เคส** (จากเดิม 72 เคส รวมเป็น 124 เคส) ครอบคลุม App ทั้งตัว, CMS บทความ, กระดานพูดคุย, จัดการอีเวนต์/MICE, โปรเจกต์/ทีม, Vault และ AuthModal

| ผล | จำนวน |
| :-- | :-: |
| ผ่าน | 119 |
| Known bug ที่ยืนยันแล้ว (เขียวไว้ด้วย `it.fails`) | 5 |
| ตก | 0 |

`npm test` + `npm run lint` ผ่านทั้งหมด ณ วันที่นี้

**บั๊กที่ยืนยันด้วยเทสต์ (5):** กระดานเก็บถาวรยังลบข้อความได้ · แก้แค่โน้ต Vault แล้วโน้ตหายเงียบ ๆ · รายชื่อผู้ลงทะเบียนพังเมื่อข้อมูลไม่มีชื่อ · URL ผิดรูปแบบทำแอปพังทั้งตัว · ล็อกอินสำเร็จแต่ขึ้น error ถ้าดึง token ใหม่ไม่ได้

**บั๊กเพิ่มเติมจากการตรวจโค้ด (ยังไม่เขียนเทสต์):** ดูข้อ 4 พร้อมระดับความรุนแรงและแผนแก้

## 2. ไฟล์ทดสอบใหม่

| ไฟล์ | จำนวนเคส | ครอบคลุม |
| :-- | :-: | :-- |
| `src/AdminE2E.test.tsx` | 9 | แอปทั้งตัว: login admin, 5 แท็บ, deep link, CMS save, ทีม, sign out, รับ invite |
| `src/AdminManageFlows.test.tsx` | 43 | CMS Posts/Boards, Events/MICE, Projects/Team, Vault, AuthModal |
| `src/test/fakeBackend.ts` | — | In-memory Firestore + Auth fake (snapshot/write/query/collectionGroup/transaction) |

รัน: `npx vitest run src/AdminE2E.test.tsx src/AdminManageFlows.test.tsx`

เทสต์บั๊กที่รู้อยู่แล้วใช้ `it.fails` (ผ่านเพราะเคสยังพัง) เมื่อแก้บั๊กแล้วเทสต์จะกลายเป็นเขียวปกติและ `it.fails` จะเตือนให้พลิกกลับ

## 3. บั๊กที่ยืนยันด้วยเทสต์

| ID | ระดับ | เทสต์ | อาการ | สาเหตุ | แนวทางแก้ |
| :-- | :-: | :-- | :-- | :-- | :-- |
| BUG-BOARD-ARCHIVED-DELETE | P2 | BOARD-09 | กระดานที่เก็บถาวรขึ้นป้าย “อ่านอย่างเดียว” แต่ยังกดลบข้อความได้ (lead/admin หรือเจ้าของข้อความ) | `CmsBoardsView.handleDeleteMessage` ไม่เช็ก `selectedBoard.status`; ปุ่มลบยังถูก render | ซ่อน/disable ปุ่มแก้ไข+ลบเมื่อ `status !== 'active'` และ guard ใน handler |
| BUG-VAULT-NOTE-LOST | P2 | VAULT-05 | แก้เฉพาะ “บันทึกเพิ่มเติม” ของรายการ Vault แล้วกดบันทึก → ขึ้นว่า “อัปเดตแล้ว” แต่โน้ตไม่ถูกบันทึก | `VaultWorkspace.tsx:736` เข้ารหัสเฉพ���ะเมื่อ `itemPassword.length > 0` ทั้งที่คอมเมนต์บอกให้รวมกรณีโน้ตเปลี่ยน | ตรวจจับการเปลี่ยนโน้ต (เทียบค่าเดิม) หรือเข้ารหัสใหม่ทุกครั้งที่แก้; อัปเดต `vault_secrets` เมื่อโน้ตเปลี่ยน |
| BUG-MICE-ROSTER-CRASH | P2 | EVENT-08 | เปิด “รายชื่อ & เช็กอิน” แล้วพังทั้ง panel ถ้ามีเอกสารลงทะเบียนที่ไม่มี `displayName` | `MiceWorkspace.tsx:1593` เรียก `r.displayName.toLowerCase()` โดยไม่กัน undefined | `(r.displayName || r.uid || '').toLowerCase()` และตรวจข้อมูลก่อน render |
| BUG-ROUTE-DECODE-CRASH | P2 | APP-09 | เปิด URL ที่มี `%` ผิดรูปแบบ (เช่น `/news/%E0%A4%A`) แอปพังทั้งหน้า | `App.tsx:254/269/294` เรียก `decodeURIComponent` โดยไม่มี try/catch | helper `safeDecode()` ครอบ try/catch แล้วคืนค่าเดิม |
| BUG-AUTH-TOKEN-REFRESH | P3 | AUTH-05 | ล็อกอินสำเร็จแล้วแต่ถ้า `getIdToken(true)` ล้ม จะขึ้น error และ modal ไม่ปิด ทั้งที่ผู้ใช้ล็อกอินแล้ว | `AuthModal.finishSuccess` อยู่ใน try เดียวกับ sign-in | แยก try/catch รอบ token refresh; เรียก `onClose()` เสมอหลัง sign-in สำเร็จ |

## 4. บั๊กที่พบจากการตรวจโค้ด (ยังไม่เขียนเทสต์)

### 4.1 ความรุนแรงสูง (Security / Data loss)

1. **Vault: ล็อกหน้าจออัตโนมัติถูกปลดก่อนยืนยันตัวตนจริง** (`VaultWorkspace.tsx:506-509`) — กด “ยืนยันตัวตนเพื่อใช้งานต่อ” แล้ว `setIdleLocked(false)` ทำงานทันที ถ้าปิด modal reauth โดยไม่ยืนยัน Vault ก็ใช้งานต่อได้ แก้: ปลดล็อกใน `onReauthSuccess` เท่านั้น
2. **App: ข้อมูลโพสต์ข้ามองค์กรรั่วใน CMS** (`App.tsx:1676`) — `CmsPostsView` รับ `allPosts` ทั้งหมด ไม่กรอง org เหมือน boards ขณะที่ `activeOrgRole` มาจาก org ปัจจุบัน ผู้ใช้ที่อยู่หลาย org เห็น (และอาจแก้) โพสต์ของ org อื่น แก้: ส่ง `orgPosts` หรือเช็ก `post.orgId === activeOrg.id` ใน canEdit
3. **Team: admin คนหนึ่งถอด/ลดสิทธิ์ admin คนอื่นได้** (`HubProjectsView.tsx:403,554-575`) — กันแค่ตัวเองและ owner เสี่ยงเหลือศูนย์ admin แก้: กันไม่ให้แก้ role ของ admin/lead คนสุดท้าย
4. **App: invite ที่ถูกเพิกถอนระหว่างเปิดหน้า ยังใช้รับเข้าร่วมได้** (`App.tsx:1126-1174` เทียบ 961-1009) — ตรวจ `isActive`/expires เฉพาะตอนโหลด แก้: ตรวจซ้ำใน transaction ตอน redeem
5. **MICE: `activeCount` ไม่ถูกตรวจ NaN/หาย** (`eventUtils.ts:58`, `MiceWorkspace.tsx:317`) — ถ้าข้อมูลเพี้ยน ที่นั่งเต็มอาจผ่าน แก้: clamp เป็นตัวเลข ≥ 0 และ fallback จาก registrations

### 4.2 ความรุนแรงกลาง (ทำงานผิด)

6. **Events: บันทึกทับข้อมูลสด** (`MiceWorkspace.tsx:644-660`) — `handleSaveEvent` เขียนทั้งอีเวนต์จาก snapshot ที่แก้ (รวม `activeCount`/`status`) การลงทะเบียนระหว่างแก้หายได้ แก้: เขียนเฉพาะฟิลด์ที่แก้ หรือใช้ transaction
7. **Events: ตรวจ “กำหนดการเปลี่ยน” ผิดพลาด** (`MiceWorkspace.tsx:611-616`) — เทียบ ISO เดิมกับค่าฟอร์มที่แปลงแล้ว และไม่รวมช่วงลงทะเบียน อาจถามยืนยันเกินหรือไม่ถามทั้งที่เปลี่ยน แก้: เทียบค่าที่ normalize แล้ว (ms) ครบทุกฟิลด์
8. **Events: `member` สร้างอีเวนต์ได้ทั้งที่ guard ให้เฉพาะ staff** (`MiceWorkspace.tsx:1276,1297`) — guard แค่ `web_member` แก้: เช็ก role ใน `handleSaveEvent` ด้วย
9. **Events: สิทธิ์เช็กอินไม่ตรงกันสองที่** (`MiceWorkspace.tsx:1538` ใช้ `activeOrgRole` vs `445` ใช้ `orgRoleMap[event.orgId]`) — ปุ่มโผล่แต่กดแล้ว “ไม่มีสิทธิ์” แก้: ใช้แหล่งเดียว
10. **Events: เช็กอินซ้ำได้ (race)** (`MiceWorkspace.tsx:471-492`) — setDoc จาก roster เก่า ไม่มี transaction สองคนเช็กอินพร้อมกันเขียนทับได้ แก้: transaction ตรวจสถานะก่อนเขียน
11. **PDPA: ไม่เช็กเวอร์ชันความยินยอม** (`MiceWorkspace.tsx:359,385`) — เช็กแค่ boolean ผู้ใช้ที่ยินยอมเวอร์ชันเก่าไม่ถูกถามใหม่ แก้: เทียบ `pdpaVersion` ปัจจุบัน
12. **Projects: handler ไม่มี role guard** (`HubProjectsView.tsx:135,174`) — ใครที่ mount ได้สร้าง/ลบ project/task ได้ แม้ UI ซ่อนไว้ แก้: เช็ก `orgRole` ใน handler/เขียน rules ฝั่ง Firestore
13. **Projects: แก้/เปลี่ยนสถานะงานทับข้อมูลสด** (`HubProjectsView.tsx:229-243,275-291`) — setDoc ทั้ง object จาก snapshot เก่า แก้: updateDoc เฉพาะฟิลด์
14. **Projects: วันที่ตรวจแบบ string เปรียบเทียบหยาบ** (`HubProjectsView.tsx:184,266`) — ยอมให้สิ้นสุด = เริ่ม และข้ามเมื่อมีวันเดียว แก้: parse เป็น ms และบังคับทั้งคู่เมื่อจะตรวจ
15. **Boards: ลบกระดานถาวรแต่ข้อความ/board_reads ค้าง** (`CmsBoardsView.tsx:500-513`) — แก้: ลบ subcollection ก่อนหรือใช้ TTL
16. **Boards: ชื่อซ้ำกับกระดานที่เก็บถาวรสร้างไม่ได้** (`CmsBoardsView.tsx:394`) — แก้: เทียบเฉพาะกระดาน active
17. **Boards: ลิงก์ใน draft ที่ไม่ถูกต้องหายเงียบ** (`CmsBoardsView.tsx:549-554`) — ไม่แจ้งเตือน แก้: แสดง error ก่อนส่���
18. **Boards: ลบข้อความหลักโดยเชื่อ `replyCount` ที่อาจค้าง** (`CmsBoardsView.tsx:657-670`) — อาจเหลือ reply กำพร้า แก้: ตรวจจาก query จริง
19. **Boards: คัดลอกแชทรายงานสำเร็จเมื่อ clipboard ใช้ไม่ได้** (`CmsBoardsView.tsx:811-827`) — แก้: await และแจ้ง error
20. **Posts: ลบแท็กไม่ได้เช็กโพสต์ในถังขยะ** (`CmsPostsView.tsx:850-852`) — กู้โพสต์คืนแล้วแท็กหาย แก้: รวมโพสต์ที่ถูกลบ
21. **Posts: editor สร้าง org_tags ได้ผ่านการบันทึกโพสต์** (`CmsPostsView.tsx:371-392`) — ทั้งที่จัดการแท็กจำกัด lead/admin แก้: ให้ editor ใช้แท็กเดิมเท่านั้น หรือเปิดสิทธิ์ให้ชัดเจน
22. **Posts: เปลี่ยนชื่อแท็กทีละ batch อาจเกิน 500 writes** (`CmsPostsView.tsx:812-836`) — พังกับ org ใหญ่ แก้: แบ่ง batch ละ ≤ 400
23. **Vault: แก้/ลบ/กู้คืนใช้ setDoc จาก snapshot เก่า** (`VaultWorkspace.tsx:904-956`) และกู้คืนไม่เช็กอายุ 30 วัน แก้: updateDoc เฉพาะฟิลด์ + ตรวจ `isItemRestorable`
24. **Vault: ย้ายรายการแล้ว secret อัปเดตไม่สำเร็จ = ข้อมูลแยกจากกัน** (`VaultWorkspace.tsx:967-975`) — แก้: ตรวจ secret ก่อนหรือ rollback
25. **Vault: สถานะ “ถังขยะ” ค้างข้ามโฟลเดอร์/แท็บ และแสดงผิด** (`VaultWorkspace.tsx:431,1323-1329`) — แก้: reset เมื่อเปลี่ยนโฟลเดอร์/แท็บ
26. **Vault: รายการที่เลือกค้างจากโฟลเดอร์อื่น** (`VaultWorkspace.tsx:1158-1175`) — ปุ่มแก้/ลบอิงสิทธิ์โฟลเดอร์ผิด แก้: reset `selectedItemId` เมื่อเปลี่ยนแท็บ/โฟลเดอร์
27. **Vault: ยกเลิกแชร์ไม่มีการตรวจสิทธิ์** (`VaultWorkspace.tsx:877`) ต่างจาก share แก้: ใช้ `validateVaultShareTarget`/role check เดียวกัน
28. **Vault: ล้างคลิปบอร์ดอาจล้างข้อมูลอื่นของผู้ใช้** (`VaultWorkspace.tsx:235-250`) — ไม่ตรวจว่ายังเป็นรหัสที่คัดลอก แก้: อ่าน/เทียบก่อนล้างหรือแจ้งผู้ใช้
29. **Vault: Audit log พังถ้าข้อมูลไม่มี createdAt** (`VaultWorkspace.tsx:337,454`) และ query ไม่มี orderBy/limit (`328-331`) แก้: sort แบบปลอดภัย + จำกัดช่วงวันที่
30. **App: ปิด AuthModal ไม่ล้าง `pendingReturnPath`** (`App.tsx:1874-1877`) — ล็อกอ��นครั้งถัดไปเด้งไป path เก่า แก้: ล้างตอนปิด
31. **App: แสดง STARTER content ปลอมเมื่อ Firestore ว่าง** (`App.tsx:1011-1021`, P2-25 เดิม) — แก้: แสดง empty state เมื่อล็อกอินแล้ว
32. **App: `activeOrgRole` คืน `web_member` ตอนไม่มี org** (`App.tsx:710`) ทำให้ global admin เห็น badge ผิด แก้: คืน null หรือใช้ globalRole แทน

### 4.3 ความรุนแรงต่ำ (Robustness / A11y / UX)

- **A11y:** label หลายจุดไม่มี `htmlFor`/`id` (Vault item modal, AuthModal, ฟอร์มอีเวนต์, ฟอร์ม project) และ modal ไม่มี `role="dialog"`, focus trap, กด Esc ปิดไม่ได้
- **AuthModal:** state (mode/password/error) ค้างหลังปิด-เปิดใหม่ และ email อาจเก่าหลังสลับบัญชี; `auth/invalid-email` ไม่ถูก map เป็นข้อความไทย
- **Vault:** idle timer รีเซ็ตทุกครั้งที่ parent re-render (dep เป็น callback inline); ฟังก์ชัน side effect ใน state updater (clipboard/reveal countdown) ไม่ปลอดภัยกับ StrictMode
- **Projects:** ปุ่มคัดลอกลิงก์ขึ้น “คัดลอกแล้ว” ทั้งที่ไม่ await clipboard; เปิด-ปิด invite ไม่เช็กวันหมดอายุ; sort พังถ้าไม่มี `createdAt`; crypto fallback ใช้ `Math.random`
- **MICE:** CSV ส่งออกรายชื่อที่โหลดมา (รวม cancelled/จำกัดหน้าต่าง); กล้องสแกน QR มี stale closure (P2-11 เดิม)
- **Posts:** badge “รูปหน้าปกไม่เกิน 5 MB” แต่ไม่มีเช็กขนาด/ชนิดไฟล์ฝั่ง client; ปุ่ม X ลบแท็กไม่มี aria-label
- **Boards:** ปุ่ม icon หลายตัวมีแค่ `title`; unread badge ของกระดานที่เลือกอัตโนมัติไม่ถูกเคลียร์จนเปิด chat

## 5. ขอบเขตที่ครอบคลุมแล้ว

- **App:** login admin, bootstrap org/role, 5 แท็บ, deep link ทุก section หลัก, CMS save ผ่านแอปจริง, ทีม, sign out, รับ invite
- **CMS Posts:** validation, publish flow, บทบาท member, ลิงก์อันตราย, แท็ก (rename/delete), soft delete/restore, รูปหน้าปก, ป้าย “บันทึกแล้ว”
- **Boards:** สร้าง/แก้/เก็บถาวร/คืนค่า/ลบถาวร, เพดาน 10, ชื่อซ้ำ, ส่งข้อความ, ตอบเธรด, ข้อความเกิน 2,000
- **Events/MICE:** สร้าง/แก้/ยกเลิก, validation เวลา+ที่นั่ง, roster, เช็กอินด้วย QR, token ผิด, CSV, ข้อมูล roster ไม่ครบ
- **Projects/Team:** สร้าง project/task, เปลี่ยนสถานะ, ลบงาน, เปลี่ยน role สมาชิก, invite expiry, ลบสมาชิก
- **Vault:** สิทธิ์ตาม role, สร้างโฟลเดอร์/รายการ, แชร์โฟลเดอร์, audit log, แก้/ลบ/กู้คืน, copy password
- **AuthModal:** login/signup/reauth, error mapping

## 6. แผนแก้ที่แนะนำ (เรียงตามลำดับ)

1. **รอบแรก (บั๊กยืนยันแล้ว 5 รายการ):** BUG-ROUTE-DECODE-CRASH, BUG-MICE-ROSTER-CRASH, BUG-BOARD-ARCHIVED-DELETE, BUG-VAULT-NOTE-LOST, BUG-AUTH-TOKEN-REFRESH (แก้เล็ก 1-10 บรรทัดต่อจุด; เทสต์ `it.fails` จะกลายเป็นเขียวและต้องพลิกกลับเป็น `it`)
2. **รอบสอง (security/data loss):** Vault idle lock, ข้าม org ของโพสต์, admin คนสุดท้าย, invite ตอน redeem, activeCount
3. **รอบสาม:** stale writes (events/projects/vault), role guard ฝั่ง handler + Firestore rules, PDPA version
4. **รอบสี่:** a11y (label/dialog/focus trap), ปุ่ม clipboard, empty state แทน STARTER content
