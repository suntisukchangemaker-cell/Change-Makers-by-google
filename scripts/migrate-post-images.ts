/**
 * One-time migration: move legacy base64 images out of Firestore `posts` into
 * Firebase Storage and replace them with public download URLs.
 *
 * Requires Firebase Admin credentials (ADC), e.g.:
 *   gcloud auth application-default login
 *   # or export GOOGLE_APPLICATION_CREDENTIALS=/path/service-account.json
 *
 * Usage:
 *   npx tsx scripts/migrate-post-images.ts            # dry run (default)
 *   npx tsx scripts/migrate-post-images.ts --apply    # write changes
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { applicationDefault, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import {
  buildMediaObjectPath,
  buildMediaPublicUrl,
  parseImageDataUrl,
  uploadMediaObject,
} from '../serverMedia.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appletConfig = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '../firebase-applet-config.json'), 'utf8')
) as { projectId: string; firestoreDatabaseId?: string; storageBucket?: string };

const apply = process.argv.includes('--apply');
const bucketName =
  process.env.FIREBASE_STORAGE_BUCKET ||
  appletConfig.storageBucket ||
  `${appletConfig.projectId}.firebasestorage.app`;
const databaseId = appletConfig.firestoreDatabaseId || '(default)';

const app = initializeApp({
  credential: applicationDefault(),
  projectId: appletConfig.projectId,
  storageBucket: bucketName,
});
const db = databaseId === '(default)' ? getFirestore(app) : getFirestore(app, databaseId);
const bucket = getStorage(app).bucket(bucketName);

function isDataImage(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^data:image\/(?:jpeg|png|webp);base64,/i.test(value.trim())
  );
}

async function migrateImage(orgId: string, dataUrl: string): Promise<string> {
  const parsed = parseImageDataUrl(dataUrl);
  const safeOrgId = /^[a-zA-Z0-9_-]{1,128}$/.test(orgId) ? orgId : 'migration';
  const uniqueId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  const objectPath = buildMediaObjectPath(safeOrgId, parsed.ext, { uniqueId });
  await uploadMediaObject(bucket, objectPath, parsed);
  return buildMediaPublicUrl(bucketName, objectPath);
}

async function main(): Promise<void> {
  console.log(
    `[migrate] project=${appletConfig.projectId} db=${databaseId} bucket=${bucketName} mode=${
      apply ? 'APPLY' : 'DRY-RUN'
    }`
  );

  const snap = await db.collection('posts').get();
  let changed = 0;
  let migratedImages = 0;
  let failed = 0;

  for (const postDoc of snap.docs) {
    const data = postDoc.data();
    const orgId = typeof data.orgId === 'string' ? data.orgId : 'migration';
    const updates: Record<string, unknown> = {};
    try {
      if (isDataImage(data.coverImage)) {
        const url = await migrateImage(orgId, data.coverImage);
        updates.coverImage = url;
        migratedImages += 1;
      }

      const body = Array.isArray(data.body) ? data.body : [];
      let bodyChanged = false;
      const nextBody = [];
      for (const block of body) {
        if (block && block.type === 'image' && isDataImage(block.imageUrl)) {
          const url = await migrateImage(orgId, block.imageUrl);
          nextBody.push({ ...block, imageUrl: url });
          migratedImages += 1;
          bodyChanged = true;
        } else {
          nextBody.push(block);
        }
      }
      if (bodyChanged) updates.body = nextBody;

      if (Object.keys(updates).length > 0) {
        changed += 1;
        console.log(`[migrate] posts/${postDoc.id}: ${Object.keys(updates).join(', ')}`);
        if (apply) {
          await postDoc.ref.update({ ...updates, updatedAt: new Date().toISOString() });
        }
      }
    } catch (err) {
      failed += 1;
      console.error(
        `[migrate] FAILED posts/${postDoc.id}:`,
        err instanceof Error ? err.message : err
      );
    }
  }

  console.log(
    `[migrate] scanned=${snap.size} postsWithChanges=${changed} images=${migratedImages} failed=${failed} applied=${apply}`
  );
  if (!apply && changed > 0) {
    console.log('[migrate] dry run only — re-run with --apply to write the changes.');
  }
}

main().catch((err) => {
  console.error('[migrate] fatal:', err);
  process.exit(1);
});
