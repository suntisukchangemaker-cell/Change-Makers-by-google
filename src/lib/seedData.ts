import { doc, getDoc, runTransaction, setDoc } from 'firebase/firestore';
import type {
  Board,
  BoardMessage,
  CivicEvent,
  OrgTag,
  Organization,
  Post,
  Project,
  ProjectTask,
  VaultFolder,
} from '../types';
import { db, stripUndefined } from './firebase';

export const DEFAULT_ORG_ID = 'org_changemakers_main';
export const DEFAULT_ORG_NAME = 'Change makers · เครือข่ายหลัก';
export const DEFAULT_GENERAL_BOARD_ID = 'board_org_changemakers_main_general';

export const STARTER_ORG: Organization = {
  id: DEFAULT_ORG_ID,
  name: DEFAULT_ORG_NAME,
  description: 'เครือข่ายกลาง Change makers สำหรับงานข่าวสาร กิจกรรมอาสา และการทำงานร่วมกัน',
  ownerUid: 'seed_admin',
  activeBoardCount: 1,
  vaultKeyVersion: 1,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
};

export const STARTER_ORG_TAGS: OrgTag[] = [
  {
    id: 'tag_environment',
    orgId: DEFAULT_ORG_ID,
    name: 'สิ่งแวดล้อม',
    normalized: 'สิ่งแวดล้อม',
    createdAt: '2026-12-01T01:00:00Z',
    updatedAt: '2026-12-01T01:00:00Z',
  },
  {
    id: 'tag_green_space',
    orgId: DEFAULT_ORG_ID,
    name: 'พื้นที่สีเขียว',
    normalized: 'พื้นที่สีเขียว',
    createdAt: '2026-12-01T01:00:00Z',
    updatedAt: '2026-12-01T01:00:00Z',
  },
  {
    id: 'tag_volunteer',
    orgId: DEFAULT_ORG_ID,
    name: 'อาสาสมัคร',
    normalized: 'อาสาสมัคร',
    createdAt: '2026-12-01T01:00:00Z',
    updatedAt: '2026-12-01T01:00:00Z',
  },
  {
    id: 'tag_digital_rights',
    orgId: DEFAULT_ORG_ID,
    name: 'สิทธิพลเมืองดิจิทัล',
    normalized: 'สิทธิพลเมืองดิจิทัล',
    createdAt: '2026-12-01T01:00:00Z',
    updatedAt: '2026-12-01T01:00:00Z',
  },
  {
    id: 'tag_community',
    orgId: DEFAULT_ORG_ID,
    name: 'ชุมชน',
    normalized: 'ชุมชน',
    createdAt: '2026-12-01T01:00:00Z',
    updatedAt: '2026-12-01T01:00:00Z',
  },
];

export const STARTER_EVENTS: CivicEvent[] = [
  {
    id: 'ev_urban_forest',
    orgId: DEFAULT_ORG_ID,
    title: 'เดินสำรวจพื้นที่สีเขียวกลางเมืองและเก็บข้อมูลต้นไม้ใหญ่',
    description:
      'กิจกรรมลงพื้นที่ร่วมกับอาสาสมัครและเครือข่ายชุมชนเพื่อบันทึกพิกัดต้นไม้ใหญ่ ทางเดินเท้า และจุดร่มเงาในเขตเมือง สำหรับจัดทำแผนที่พื้นที่สีเขียวสาธารณะ',
    startAt: '2026-12-20T02:00:00.000Z', // 20/12/2026 09:00 Asia/Bangkok
    endAt: '2026-12-20T05:00:00.000Z',   // 20/12/2026 12:00 Asia/Bangkok
    startAtMs: Date.parse('2026-12-20T02:00:00.000Z'),
    endAtMs: Date.parse('2026-12-20T05:00:00.000Z'),
    venueName: 'ลานกิจกรรมสวนสาธารณะกลางเมือง',
    venueAddress: 'เขตปทุมวัน กรุงเทพมหานคร',
    mapUrl: 'https://maps.google.com/?q=Bangkok',
    capacity: 50,
    activeCount: 0,
    registrationOpenAt: '2026-12-01T00:00:00.000Z',
    registrationCloseAt: '2026-12-19T16:59:00.000Z',
    registrationOpenAtMs: Date.parse('2026-12-01T00:00:00.000Z'),
    registrationCloseAtMs: Date.parse('2026-12-19T16:59:00.000Z'),
    flowStage: 'public',
    status: 'scheduled',
    coverImage: '/src/assets/images/campaign_urban_forest_1796070060783.jpg',
    staffUids: [],
    createdByUid: 'seed_admin',
    createdAt: '2026-12-01T02:00:00.000Z',
    updatedAt: '2026-12-01T02:00:00.000Z',
  },
  {
    id: 'ev_photo_workshop',
    orgId: DEFAULT_ORG_ID,
    title: 'เวิร์กชอปถ่ายภาพเล่าเรื่องข่าวชุมชนสำหรับอาสาสมัครสื่อ',
    description:
      'เรียนรู้เทคนิคการถ่ายภาพสารคดีและรายงานเหตุการณ์ภาคสนามอย่างมีจริยธรรม พร้อมช่วงฝึกปฏิบัติจริงและรับคำแนะนำจากกองบรรณาธิการ',
    startAt: '2026-12-21T03:00:00.000Z', // 21/12/2026 10:00 Asia/Bangkok
    endAt: '2026-12-21T08:00:00.000Z',   // 21/12/2026 15:00 Asia/Bangkok
    startAtMs: Date.parse('2026-12-21T03:00:00.000Z'),
    endAtMs: Date.parse('2026-12-21T08:00:00.000Z'),
    venueName: 'ห้องอบรมศูนย์ Change makers',
    venueAddress: 'อาคารเครือข่ายพลเมือง ชั้น 3',
    capacity: 30,
    activeCount: 0,
    registrationOpenAt: '2026-12-01T00:00:00.000Z',
    registrationCloseAt: '2026-12-20T16:59:00.000Z',
    registrationOpenAtMs: Date.parse('2026-12-01T00:00:00.000Z'),
    registrationCloseAtMs: Date.parse('2026-12-20T16:59:00.000Z'),
    flowStage: 'public',
    status: 'scheduled',
    coverImage: '/src/assets/images/hero_civic_forum_1796070059994.jpg',
    staffUids: [],
    createdByUid: 'seed_admin',
    createdAt: '2026-12-01T03:00:00.000Z',
    updatedAt: '2026-12-01T03:00:00.000Z',
  },
  {
    id: 'ev_welfare_qa',
    orgId: DEFAULT_ORG_ID,
    title: 'ตอบข้อซักถามสวัสดิการอาสาสมัครออนไลน์ (สำหรับสมาชิกเว็บ)',
    description:
      'เซสชันถาม-ตอบสดเรื่องประกันอุบัติเหตุอาสาสมัคร ขั้นตอนการเบิกค่าเดินทาง และแนวทางการปฏิบัติงานภาคสนามอย่างปลอดภัย',
    startAt: '2026-12-23T12:00:00.000Z', // 23/12/2026 19:00 Asia/Bangkok
    endAt: '2026-12-23T13:00:00.000Z',
    startAtMs: Date.parse('2026-12-23T12:00:00.000Z'),
    endAtMs: Date.parse('2026-12-23T13:00:00.000Z'),
    venueName: 'ห้องประชุมออนไลน์ Change makers Live',
    venueAddress: 'ลิงก์เข้าร่วมแสดงในบัตร QR',
    capacity: 100,
    activeCount: 0,
    registrationOpenAt: '2026-12-01T00:00:00.000Z',
    registrationCloseAt: '2026-12-23T11:00:00.000Z',
    registrationOpenAtMs: Date.parse('2026-12-01T00:00:00.000Z'),
    registrationCloseAtMs: Date.parse('2026-12-23T11:00:00.000Z'),
    flowStage: 'members_portal',
    status: 'scheduled',
    coverImage: '/src/assets/images/campaign_digital_rights_1796070060755.jpg',
    staffUids: [],
    createdByUid: 'seed_admin',
    createdAt: '2026-12-01T04:00:00.000Z',
    updatedAt: '2026-12-01T04:00:00.000Z',
  },
];

export const STARTER_POSTS: Post[] = [
  {
    id: 'post_urban_forest_intro',
    orgId: DEFAULT_ORG_ID,
    authorUid: 'seed_admin',
    authorName: 'ทีมบรรณาธิการ Change makers',
    publisherName: 'สำนักข่าวพลเมือง Change makers',
    title: 'เปิดรับอาสาสำรวจพื้นที่สีเขียวกลางเมืองและรวบรวมข้อมูลต้นไม้ใหญ่',
    subtitle:
      'ร่วมเก็บข้อมูลต้นไม้ ทางเดินเท้า และพื้นที่ร่มเงาตลอดสุดสัปดาห์นี้เพื่อผลักดันเมืองเดินได้จริง',
    category: 'กิจกรรม',
    audienceLabel: 'ประชาชนทั่วไป',
    coverImage: '/src/assets/images/campaign_urban_forest_1796070060783.jpg',
    coverCaption: 'อาสาสมัครเครือข่ายเมืองร่วมสำรวจแนวต้นไม้ในพื้นที่สาธารณะ',
    body: [
      {
        id: 'b1',
        type: 'paragraph',
        text: 'โครงการสำรวจพื้นที่สีเขียวกลางเมืองเปิดรับอาสาสมัครทั้งมือใหม่และผู้มีประสบการณ์ด้านสิ่งแวดล้อมเมือง เพื่อร่วมกันบันทึกพิกัดต้นไม้ใหญ่ สภาพทางเดินเท้า และจุดเชื่อมต่อขนส่งสาธารณะ',
      },
      {
        id: 'b2',
        type: 'heading2',
        text: 'สิ่งที่อาสาสมัครจะได้รับจากการลงพื้นที่',
      },
      {
        id: 'b3',
        type: 'bullet_list',
        items: [
          'ชุดคู่มือการวัดขนาดลำต้นและการประเมินสุขภาพต้นไม้เมือง',
          'บัตรประจำตัวอาสาสมัครและบัตร QR สำหรับเช็กอินหน้างาน',
          'ข้อมูลเปิดที่รวบรวมได้จะเผยแพร่เป็น Open Data ให้ประชาชนนำไปใช้อ้างอิงได้',
        ],
      },
    ],
    tags: ['สิ่งแวดล้อม', 'พื้นที่สีเขียว', 'อาสาสมัคร'],
    normalizedTags: ['สิ่งแวดล้อม', 'พื้นที่สีเขียว', 'อาสาสมัคร'],
    flowStage: 'public',
    linkedEventId: 'ev_urban_forest',
    slug: 'open-volunteer-urban-green-survey-01',
    publishedAt: '2026-12-05T03:00:00.000Z',
    createdAt: '2026-12-05T02:30:00.000Z',
    updatedAt: '2026-12-05T03:00:00.000Z',
  },
  {
    id: 'post_climate_summit_recap',
    orgId: DEFAULT_ORG_ID,
    authorUid: 'seed_admin',
    authorName: 'ทีมวิเคราะห์นโยบายเมือง',
    publisherName: 'Change makers · เครือข่ายหลัก',
    title: 'สรุปผลเวทีสานเสวนาคุณภาพอากาศและแผนลดฝุ่น PM2.5 ระดับชุมชน',
    subtitle:
      'ข้อเสนอเชิงนโยบาย 5 ประเด็นจากตัวแทนชุมชน นักวิจัย และอาสาสมัครตรวจวัดอากาศทั่วกรุงเทพฯ',
    category: 'สรุปผลโครงการ',
    audienceLabel: 'ประชาชนทั่วไป',
    coverImage: '/src/assets/images/recap_climate_summit_1796070077760.jpg',
    coverCaption: 'บรรยากาศเวทีแลกเปลี่ยนข้อมูลคุณภาพอากาศระหว่างชุมชนและนักวิจัย',
    body: [
      {
        id: 'b1',
        type: 'paragraph',
        text: 'ตลอด 3 เดือนที่ผ่านมา เครือข่ายอาสาสมัครตรวจวัดคุณภาพอากาศได้ติดตั้งจุดวัดมาตรฐานชุมชนจำนวน 42 จุด เพื่อติดตามค่าฝุ่นรายชั่วโมงและเปรียบเทียบกับจุดความร้อนในพื้นที่',
      },
      {
        id: 'b2',
        type: 'heading2',
        text: 'สรุปข้อเสนอสำคัญ 3 ด้าน',
      },
      {
        id: 'b3',
        type: 'numbered_list',
        items: [
          'ขยายจุดแจ้งเตือนคุณภาพอากาศแบบเรียลไทม์บริเวณโรงเรียนและศูนย์เด็กเล็ก',
          'จัดตั้งห้องสะอาดประจำชุมชนพร้อมระบบกรองอากาศมาตรฐานสูง',
          'เปิดเผยข้อมูลแหล่งกำเนิดมลพิษภาคอุตสาหกรรมแบบโปร่งใสทุกสัปดาห์',
        ],
      },
    ],
    tags: ['สิ่งแวดล้อม', 'ชุมชน'],
    normalizedTags: ['สิ่งแวดล้อม', 'ชุมชน'],
    flowStage: 'public',
    slug: 'climate-summit-pm25-recap-02',
    publishedAt: '2026-12-04T06:00:00.000Z',
    createdAt: '2026-12-04T05:00:00.000Z',
    updatedAt: '2026-12-04T06:00:00.000Z',
  },
  {
    id: 'post_digital_rights_forum',
    orgId: DEFAULT_ORG_ID,
    authorUid: 'seed_admin',
    authorName: 'ศูนย์สื่อและสิทธิพลเมือง',
    publisherName: 'สำนักข่าวพลเมือง Change makers',
    title: 'แนวทางการคุ้มครองข้อมูลส่วนบุคคลสำหรับกลุ่มและเครือข่ายภาคประชาสังคม (PDPA)',
    subtitle:
      'Checklist ปฏิบัติได้จริงสำหรับการจัดเก็บรายชื่อผู้เข้าร่วมกิจกรรมและการบริหารรหัสผ่านทีมอย่างปลอดภัย',
    category: 'ข่าวสาร',
    audienceLabel: 'ประชาชนทั่วไป',
    coverImage: '/src/assets/images/campaign_digital_rights_1796070060755.jpg',
    coverCaption: 'การอบรมเชิงปฏิบัติการด้านความปลอดภัยดิจิทัลสำหรับอาสาสมัครในกลุ่ม',
    body: [
      {
        id: 'b1',
        type: 'paragraph',
        text: 'การทำงานภาคประชาสังคมจำเป็นต้องเก็บข้อมูลอาสาสมัครและผู้เข้าร่วมกิจกรรมอย่างรัดกุม ลดการคัดลอกไฟล์สเปรดชีตที่ไม่มีการเข้ารหัส และแยกพื้นที่จัดเก็บข้อมูลส่วนบุคคลออกจากข้อมูลสาธารณะ',
      },
    ],
    tags: ['สิทธิพลเมืองดิจิทัล', 'อาสาสมัคร'],
    normalizedTags: ['สิทธิพลเมืองดิจิทัล', 'อาสาสมัคร'],
    flowStage: 'public',
    slug: 'pdpa-security-checklist-civic-03',
    publishedAt: '2026-12-03T04:00:00.000Z',
    createdAt: '2026-12-03T03:00:00.000Z',
    updatedAt: '2026-12-03T04:00:00.000Z',
  },
  {
    id: 'post_volunteer_welfare_portal',
    orgId: DEFAULT_ORG_ID,
    authorUid: 'seed_admin',
    authorName: 'ฝ่ายประสานงานอาสาสมัคร',
    publisherName: 'Change makers · เครือข่ายหลัก',
    title: 'คู่มือสิทธิและสวัสดิการอาสาสมัครประจำปีสำหรับสมาชิกเว็บ Change makers',
    subtitle:
      'สรุปแนวทางการเบิกค่าเดินทาง ประกันอุบัติเหตุภาคสนาม และสิทธิการเข้าอบรมพิเศษเฉพาะสมาชิกที่เข้าสู่ระบบ',
    category: 'ประกาศ',
    audienceLabel: 'อาสาสมัคร',
    coverImage: '/src/assets/images/hero_civic_forum_1796070059994.jpg',
    coverCaption: 'คู่มือสำหรับสมาชิกเว็บที่เข้าสู่ระบบ Change makers',
    body: [
      {
        id: 'b1',
        type: 'paragraph',
        text: 'เนื้อหานี้เผยแพร่เฉพาะสมาชิกเว็บที่เข้าสู่ระบบ (members_portal) เพื่อรวบรวมขั้นตอนการขอรับสวัสดิการและแบบฟอร์มสนับสนุนการลงพื้นที่อย่างเป็นทางการ',
      },
    ],
    tags: ['อาสาสมัคร', 'ชุมชน'],
    normalizedTags: ['อาสาสมัคร', 'ชุมชน'],
    flowStage: 'members_portal',
    linkedEventId: 'ev_welfare_qa',
    slug: 'volunteer-welfare-handbook-2026',
    publishedAt: '2026-12-02T05:00:00.000Z',
    createdAt: '2026-12-02T04:00:00.000Z',
    updatedAt: '2026-12-02T05:00:00.000Z',
  },
];

let seededOnce = false;

/**
 * Ensures the baseline Change makers starter organization, #ทั่วไป board,
 * starter posts/events/project/tasks exist safely without overwriting user edits.
 */
export async function ensureStarterPlatformData(currentUid: string, displayName: string): Promise<void> {
  if (seededOnce) return;
  seededOnce = true;

  try {
    const orgRef = doc(db, 'organizations', DEFAULT_ORG_ID);
    const orgSnap = await getDoc(orgRef);
    const now = new Date().toISOString();

    if (!orgSnap.exists()) {
      const orgDoc: Organization = {
        id: DEFAULT_ORG_ID,
        name: DEFAULT_ORG_NAME,
        description: 'เครือข่ายกลาง Change makers สำหรับงานข่าวสาร กิจกรรมอาสา และการทำงานร่วมกัน',
        ownerUid: currentUid,
        activeBoardCount: 1,
        vaultKeyVersion: 1,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: now,
      };
      await runTransaction(db, async (tx) => {
        const check = await tx.get(orgRef);
        if (check.exists()) return;
        tx.set(orgRef, orgDoc);
        const generalBoard: Board = {
          id: DEFAULT_GENERAL_BOARD_ID,
          orgId: DEFAULT_ORG_ID,
          name: '#ทั่วไป',
          normalizedName: 'ทั่วไป',
          description: 'ห้องพูดคุยและประกาศข่าวสารกลางของทุกคนในกลุ่ม',
          isDefault: true,
          status: 'active',
          createdByUid: currentUid,
          createdAt: '2026-12-01T00:00:00.000Z',
        };
        tx.set(doc(db, 'boards', DEFAULT_GENERAL_BOARD_ID), stripUndefined(generalBoard as unknown as Record<string, unknown>));
      }).catch((err) => console.warn('[Seed] Failed to create starter org/board:', err));
    }

    // Ensure starter events exist (only writes if doc does not exist yet)
    for (const ev of STARTER_EVENTS) {
      const evRef = doc(db, 'events', ev.id);
      const snap = await getDoc(evRef);
      if (!snap.exists()) {
        await setDoc(evRef, stripUndefined({ ...ev, activeCount: 0, createdByUid: currentUid })).catch((err) =>
          console.warn(`[Seed] Failed to seed event ${ev.id}:`, err)
        );
      }
    }

    for (const post of STARTER_POSTS) {
      const postRef = doc(db, 'posts', post.id);
      const snap = await getDoc(postRef);
      if (!snap.exists()) {
        await setDoc(postRef, stripUndefined({ ...post, authorUid: currentUid })).catch((err) =>
          console.warn(`[Seed] Failed to seed post ${post.id}:`, err)
        );
      }
    }

    for (const tag of STARTER_ORG_TAGS) {
      const tagRef = doc(db, 'org_tags', tag.id);
      const snap = await getDoc(tagRef);
      if (!snap.exists()) {
        await setDoc(tagRef, stripUndefined({ ...tag, createdByUid: currentUid })).catch((err) =>
          console.warn(`[Seed] Failed to seed tag ${tag.id}:`, err)
        );
      }
    }

    const projRef = doc(db, 'projects', 'proj_civic_2026');
    const projSnap = await getDoc(projRef);
    if (!projSnap.exists()) {
      const proj: Project = {
        id: 'proj_civic_2026',
        orgId: DEFAULT_ORG_ID,
        title: 'โครงการเมืองเดินได้และพื้นที่สีเขียว 2026',
        description: 'ประสานงานสำรวจพื้นที่สีเขียวและสื่อสารข่าวพลเมืองประจำไตรมาส',
        category: 'สิ่งแวดล้อมเมือง',
        status: 'active',
        ownerId: currentUid,
        createdAt: '2026-12-01T01:00:00.000Z',
        updatedAt: now,
      };
      await setDoc(projRef, stripUndefined(proj as unknown as Record<string, unknown>)).catch((err) =>
        console.warn('[Seed] Failed to seed starter project:', err)
      );

      const starterTask: ProjectTask = {
        id: 'task_survey_kit',
        projectId: 'proj_civic_2026',
        orgId: DEFAULT_ORG_ID,
        title: 'จัดเตรียมชุดอุปกรณ์และแบบฟอร์มสำรวจต้นไม้ใหญ่',
        description: 'เตรียมสายวัด เทปทำเครื่องหมาย และชุดปฐมพยาบาลสำหรับทีมอาสา 50 คน',
        status: 'in_progress',
        priority: 'high',
        assigneeIds: [currentUid],
        assigneeNames: [displayName || 'ทีมงานหลัก'],
        startDate: '2026-12-10',
        endDate: '2026-12-18',
        createdBy: currentUid,
        createdAt: '2026-12-02T01:00:00.000Z',
        updatedAt: now,
      };
      await setDoc(
        doc(db, 'projects', 'proj_civic_2026', 'tasks', starterTask.id),
        stripUndefined(starterTask as unknown as Record<string, unknown>)
      ).catch((err) => console.warn('[Seed] Failed to seed starter task:', err));
    }

    // Ensure welcome board message in #ทั่วไป if empty
    const welcomeMsgRef = doc(db, 'boards', DEFAULT_GENERAL_BOARD_ID, 'messages', 'msg_welcome_01');
    const welcomeSnap = await getDoc(welcomeMsgRef);
    if (!welcomeSnap.exists()) {
      const msg: BoardMessage = {
        id: 'msg_welcome_01',
        orgId: DEFAULT_ORG_ID,
        boardId: DEFAULT_GENERAL_BOARD_ID,
        parentId: null,
        authorUid: currentUid,
        authorName: displayName || 'ผู้ดูแลระบบ',
        authorRole: 'admin',
        body: 'ยินดีต้อนรับเข้าสู่กระดาน #ทั่วไป ของเครือข่าย Change makers สามารถติดตามประกาศ แนบลิงก์บทความ อีเวนต์ หรือพูดคุยต่อใน Thread ได้เลยครับ',
        links: [
          {
            type: 'post',
            refId: 'post_urban_forest_intro',
            title: 'เปิดรับอาสาสำรวจพื้นที่สีเขียวกลางเมืองและรวบรวมข้อมูลต้นไม้ใหญ่',
          },
          {
            type: 'event',
            refId: 'ev_urban_forest',
            title: 'เดินสำรวจพื้นที่สีเขียวกลางเมืองและเก็บข้อมูลต้นไม้ใหญ่',
          },
        ],
        replyCount: 0,
        createdAt: '2026-12-05T03:15:00.000Z',
      };
      await setDoc(welcomeMsgRef, stripUndefined(msg as unknown as Record<string, unknown>)).catch((err) =>
        console.warn('[Seed] Failed to seed welcome message:', err)
      );
    }

    // Unused helper type check kept clean
    void (0 as unknown as VaultFolder);
  } catch (err) {
    console.warn('[Seed] Starter platform seed check failed:', err);
  }
}
