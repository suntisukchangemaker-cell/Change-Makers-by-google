// One-off backfill: board messages created before createdAtMs existed cannot
// be time-limited by Firestore rules (rules cannot parse ISO strings).
// This copies createdAt into createdAtMs for every message that lacks it.
//
// Usage: GOOGLE_OAUTH_TOKEN=$(gcloud auth print-access-token) node scripts/backfill-board-createdatms.mjs
const PROJECT = process.env.FIREBASE_PROJECT || 'able-text-b4cnq';
const DATABASE = process.env.FIRESTORE_DATABASE || 'ai-studio-1';
const TOKEN = process.env.GOOGLE_OAUTH_TOKEN;
if (!TOKEN) {
  console.error('Missing GOOGLE_OAUTH_TOKEN');
  process.exit(1);
}

const BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/${DATABASE}/documents`;
const headers = { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' };

async function listAll(path) {
  const docs = [];
  let pageToken = '';
  do {
    const url = `${BASE}/${path}?pageSize=300${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
    const res = await fetch(url, { headers });
    if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
    const json = await res.json();
    docs.push(...(json.documents || []));
    pageToken = json.nextPageToken || '';
  } while (pageToken);
  return docs;
}

async function patchCreatedAtMs(name, ms) {
  const url = `https://firestore.googleapis.com/v1/${name}?updateMask.fieldPaths=createdAtMs`;
  const res = await fetch(url, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ fields: { createdAtMs: { integerValue: String(ms) } } }),
  });
  if (!res.ok) throw new Error(`patch ${name}: ${res.status} ${await res.text()}`);
}

const boards = await listAll('boards');
let updated = 0;
let skipped = 0;
for (const board of boards) {
  const boardId = board.name.split('/').pop();
  const messages = await listAll(`boards/${boardId}/messages`);
  for (const msg of messages) {
    const fields = msg.fields || {};
    if (fields.createdAtMs) {
      skipped++;
      continue;
    }
    const createdAt = fields.createdAt?.stringValue;
    const ms = createdAt ? Date.parse(createdAt) : NaN;
    if (!Number.isFinite(ms)) {
      console.warn(`skip (no valid createdAt): ${msg.name}`);
      skipped++;
      continue;
    }
    await patchCreatedAtMs(msg.name, ms);
    updated++;
  }
}
console.log(`boards=${boards.length} updated=${updated} skipped=${skipped}`);
