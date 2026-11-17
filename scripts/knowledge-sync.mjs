/**
 * Move Fixera knowledge between databases (dev → staging → prod) or to/from a file.
 *
 *   npm run knowledge:sync -- --from DEV_DATABASE_URL --to PROD_DATABASE_URL --dry-run
 *   npm run knowledge:sync -- --from DEV_DATABASE_URL --to PROD_DATABASE_URL --as draft
 *   npm run knowledge:sync -- --from NEON_DATABASE_URL --out knowledge-bundle.json
 *   npm run knowledge:sync -- --in knowledge-bundle.json --to PROD_DATABASE_URL
 *
 * --from / --to take the NAME of an env var holding the connection string (never the URL itself,
 * so passwords stay out of shell history). Only entries with --status (default: active) move.
 * Import skips entries whose content already exists (same checksum) — running it twice is safe.
 * --as draft  → everything arriving is a draft, so an admin re-reviews it before it goes live.
 */
import '../api/dev-dns-fallback.js';
import { readFileSync, writeFileSync } from 'node:fs';
import pg from 'pg';
import { exportKnowledgeBundle, importKnowledgeBundle } from '../api/fixbridge-ai/ingest/knowledgeAdmin.js';

const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const flag = (name) => args.includes(`--${name}`);

function poolFor(envName) {
  const url = process.env[envName];
  if (!url) {
    console.error(`Env var ${envName} is not set (pass the variable NAME, e.g. --from DEV_DATABASE_URL).`);
    process.exit(1);
  }
  const host = (() => { try { return new URL(url.replace(/^postgresql:/, 'postgres:')).hostname; } catch { return 'unknown-host'; } })();
  return { pool: new pg.Pool({ connectionString: url, max: 3, ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false } }), host };
}

const fromName = opt('from');
const toName = opt('to');
const inFile = opt('in');
const outFile = opt('out');
const statuses = (opt('status') || 'active').split(',');
const as = opt('as');
const dryRun = flag('dry-run');

if ((!fromName && !inFile) || (!toName && !outFile)) {
  console.log('Usage: npm run knowledge:sync -- (--from ENV_NAME | --in file.json) (--to ENV_NAME | --out file.json) [--status active] [--as draft] [--dry-run]');
  process.exit(1);
}
if (fromName && toName && process.env[fromName] === process.env[toName]) {
  console.error('Source and target are the same database. Nothing to do.');
  process.exit(1);
}

let bundle;
if (inFile) {
  bundle = JSON.parse(readFileSync(inFile, 'utf8'));
  console.log(`Read ${bundle.entryCount ?? bundle.entries?.length} entries from ${inFile} (exported ${bundle.exportedAt}).`);
} else {
  const src = poolFor(fromName);
  console.log(`Exporting [${statuses.join(', ')}] knowledge from ${src.host} …`);
  bundle = await exportKnowledgeBundle(src.pool, { statuses });
  await src.pool.end();
  console.log(`  ${bundle.entryCount} entries, ${bundle.entries.reduce((n, e) => n + e.chunks.length, 0)} chunks.`);
}

if (outFile) {
  writeFileSync(outFile, JSON.stringify(bundle));
  console.log(`Wrote bundle to ${outFile}. Keep it out of git if it contains licensed manuals.`);
  process.exit(0);
}

const dst = poolFor(toName);
console.log(`${dryRun ? 'DRY RUN — ' : ''}Importing into ${dst.host}${as ? ` as ${as}` : ''} …`);
const summary = await importKnowledgeBundle(dst.pool, bundle, { statusOverride: as || null, dryRun });
await dst.pool.end();

console.log(`  added: ${summary.added}   skipped (already there): ${summary.skippedDuplicates}   failed: ${summary.failed}`);
console.log(`  chunks: ${summary.chunks}   embeddings reused: ${summary.embeddingsReused}   created: ${summary.embeddingsCreated}   missing: ${summary.embeddingsMissing}`);
for (const d of summary.details.filter((x) => x.result === 'failed')) console.log(`  FAILED ${d.title}: ${d.reason}`);
if (summary.embeddingsMissing) console.log('  Some chunks have no embedding yet: run "Embed missing" in the admin Knowledge Base (or POST /api/admin/fixera/knowledge/backfill) on the target.');
process.exit(summary.failed ? 1 : 0);
