/**
 * Moves guest ID photos and import files out of the public pms-media bucket into private buckets.
 * Dry run by default; --apply makes the changes. Safe to run again: it only picks up what is left.
 *
 *   npx tsx --env-file=.env scripts/private-storage-migrate.ts [--apply]
 */
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { createClient } from "@supabase/supabase-js";
import { ID_DOCUMENT_BUCKET, ID_DOCUMENT_MAX_BYTES, ID_DOCUMENT_TYPES, idDocumentLink } from "../lib/id-documents";

const APPLY = process.argv.includes("--apply");
const PUBLIC_BUCKET = "pms-media";
const IMPORT_BUCKET = "import-files";
const { storage } = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});
const prisma = new PrismaClient({ datasources: { db: { url: process.env.DIRECT_URL || process.env.DATABASE_URL } } });

/** Every file path under a folder (folders come back without an id). */
async function listAll(folder: string): Promise<string[]> {
  const files: string[] = [];
  for (let offset = 0; ; offset += 100) {
    const { data, error } = await storage.from(PUBLIC_BUCKET).list(folder, { limit: 100, offset });
    if (error) throw error;
    for (const item of data) {
      const path = `${folder}/${item.name}`;
      if (item.id) files.push(path); else files.push(...await listAll(path));
    }
    if (data.length < 100) return files;
  }
}

async function ensureBucket(id: string, options: { fileSizeLimit: number; allowedMimeTypes?: string[] }) {
  const { data, error } = await storage.listBuckets();
  if (error) throw error;
  const existing = data.find((b) => b.id === id);
  if (existing?.public) throw new Error(`Bucket ${id} exists but is PUBLIC - stop and check it.`);
  console.log(`bucket ${id}: ${existing ? "ready" : "to create (private)"}`);
  if (!existing && APPLY) {
    const made = await storage.createBucket(id, { public: false, ...options });
    if (made.error) throw made.error;
  }
}

async function move(from: string, bucket: string, to: string) {
  const { error } = await storage.from(PUBLIC_BUCKET).move(from, to, { destinationBucket: bucket });
  if (error) throw error;
}

async function main() {
  console.log(APPLY ? "APPLYING" : "DRY RUN - nothing is changed");
  await ensureBucket(ID_DOCUMENT_BUCKET, { fileSizeLimit: ID_DOCUMENT_MAX_BYTES, allowedMimeTypes: Object.keys(ID_DOCUMENT_TYPES) });
  await ensureBucket(IMPORT_BUCKET, { fileSizeLimit: 10 * 1024 * 1024 });

  const [idFiles, importFiles, tenants] = await Promise.all([
    listAll("id-documents"),
    listAll("imports"),
    prisma.tenant.findMany({
      where: { OR: [{ idDocumentFront: { contains: `/${PUBLIC_BUCKET}/` } }, { idDocumentBack: { contains: `/${PUBLIC_BUCKET}/` } }] },
      select: { id: true, organizationId: true, idDocumentFront: true, idDocumentBack: true },
    }),
  ]);

  let linked = 0, unlinked = 0;
  const publicUrl = (path: string) => storage.from(PUBLIC_BUCKET).getPublicUrl(path).data.publicUrl;
  for (const path of idFiles) {
    const url = publicUrl(path);
    const owners = tenants.filter((t) => t.idDocumentFront === url || t.idDocumentBack === url);
    if (new Set(owners.map((t) => t.organizationId)).size > 1) throw new Error("An ID file is shared by two companies - stop and check it.");
    const ext = path.split(".").pop()!.toLowerCase().replace("jpeg", "jpg");
    const known = Object.values(ID_DOCUMENT_TYPES).includes(ext);
    if (owners.length && known) {
      linked++;
      if (!APPLY) continue;
      const org = owners[0].organizationId;
      const file = `${randomUUID()}.${ext}`;
      await move(path, ID_DOCUMENT_BUCKET, `${org}/${file}`);
      const link = idDocumentLink(org, file);
      await prisma.$transaction([
        prisma.tenant.updateMany({ where: { organizationId: org, idDocumentFront: url }, data: { idDocumentFront: link } }),
        prisma.tenant.updateMany({ where: { organizationId: org, idDocumentBack: url }, data: { idDocumentBack: link } }),
      ]);
    } else {
      if (owners.length) { console.log("SKIPPED: a linked ID file has an unexpected type"); continue; }
      unlinked++; // kept, but private: no guest record points at it
      if (APPLY) await move(path, ID_DOCUMENT_BUCKET, `unlinked/${path.split("/").pop()}`);
    }
  }
  if (APPLY) for (const path of importFiles) await move(path, IMPORT_BUCKET, path);

  console.log(`ID files linked to a guest: ${linked}; not linked: ${unlinked}; import files: ${importFiles.length}`);
  if (APPLY) console.log(`left in the public bucket: ID ${(await listAll("id-documents")).length}, imports ${(await listAll("imports")).length}`);
}

main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
