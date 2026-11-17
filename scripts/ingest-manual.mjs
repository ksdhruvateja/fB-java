#!/usr/bin/env node
/**
 * FixBridge AI — Standalone Manual Ingestion CLI (Track 0)
 *
 * Usage:
 *   node scripts/ingest-manual.mjs ./manuals/rheem-proterra.pdf --category "Water Heater" --brand "Rheem" --model "XE50T10H45U0" --title "Rheem ProTerra Service Manual" --active
 *   node scripts/ingest-manual.mjs --backfill --limit 200
 */

import dns from 'node:dns';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import {
  backfillKnowledgeEmbeddings,
  ensureFixbridgeAiSchema,
  ingestKnowledgeDocument,
} from '../api/fixbridge-ai/index.js';

try {
  if (fs.existsSync('.env') && typeof process.loadEnvFile === 'function') {
    process.loadEnvFile('.env');
  }
} catch {}

if (process.env.NODE_ENV !== 'production') {
  try {
    dns.setServers(['8.8.8.8', '1.1.1.1']);
    const origLookup = dns.lookup;
    dns.lookup = (hostname, options, callback) => {
      if (typeof options === 'function') {
        callback = options;
        options = {};
      }
      origLookup(hostname, options, (err, ...args) => {
        if (!err) return callback(null, ...args);
        dns.resolve4(hostname, (resErr, addrs) => {
          if (resErr || !addrs || !addrs.length) return callback(err);
          if (options && options.all) {
            callback(null, addrs.map((a) => ({ address: a, family: 4 })));
          } else {
            callback(null, addrs[0], 4);
          }
        });
      });
    };
  } catch {}
}

function parseCliArgs(argv) {
  const args = { _: [], flags: {} };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) {
      args._.push(token);
      continue;
    }
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) {
      args.flags[key] = next;
      i += 1;
    } else {
      args.flags[key] = true;
    }
  }
  return args;
}

async function main() {
  const parsed = parseCliArgs(process.argv.slice(2));
  const { flags } = parsed;
  const fileArg = parsed._[0] || null;
  const doBackfill = Boolean(flags.backfill);

  if (!fileArg && !doBackfill) {
    console.error(
      'Usage: node scripts/ingest-manual.mjs <path-to-pdf-or-txt> [--category <name>] [--brand <name>] [--model <pattern>] [--title <title>] [--active|--draft] [--backfill]'
    );
    process.exit(1);
  }

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error('DATABASE_URL is not set. Add it to .env or the environment.');
    process.exit(1);
  }

  const isLocalDb = /localhost|127\.0\.0\.1/i.test(databaseUrl);
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    ssl: isLocalDb ? false : { rejectUnauthorized: false },
  });

  try {
    const schemaStatus = await ensureFixbridgeAiSchema(pool);

    if (fileArg) {
      const resolvedPath = path.resolve(process.cwd(), fileArg);
      if (!fs.existsSync(resolvedPath)) {
        throw new Error(`File not found: ${resolvedPath}`);
      }

      const ext = path.extname(resolvedPath).toLowerCase();
      const baseName = path.basename(resolvedPath, ext);
      const title = typeof flags.title === 'string' && flags.title.trim() ? flags.title.trim() : baseName;
      const category = typeof flags.category === 'string' && flags.category.trim() ? flags.category.trim() : 'general';
      const brand = typeof flags.brand === 'string' ? flags.brand.trim() : undefined;
      const modelPattern = typeof flags.model === 'string' ? flags.model.trim() : undefined;
      const version = typeof flags.version === 'string' ? flags.version.trim() : '1.0';
      const status = flags.draft ? 'draft' : flags.active ? 'active' : 'active';
      const tags = typeof flags.tags === 'string' ? flags.tags : undefined;
      const source = typeof flags.source === 'string' ? flags.source : `cli:${path.basename(resolvedPath)}`;
      const verified = flags.unverified ? false : true;
      const enableOcr = !flags['no-ocr'];

      const payload = {
        title,
        category,
        brand,
        modelPattern,
        version,
        status,
        tags,
        source,
        verified,
        enableOcr,
      };

      if (ext === '.pdf') {
        payload.pdfBuffer = fs.readFileSync(resolvedPath);
      } else {
        payload.content = fs.readFileSync(resolvedPath, 'utf8');
      }

      const ingested = await ingestKnowledgeDocument(pool, payload, null);
      console.log(JSON.stringify({ ok: true, mode: 'ingest', file: resolvedPath, schemaStatus, ...ingested }, null, 2));
    }

    if (doBackfill) {
      const limit = Number(flags.limit) || 100;
      const backfill = await backfillKnowledgeEmbeddings(pool, { limit });
      console.log(JSON.stringify({ ok: true, mode: 'backfill', schemaStatus, ...backfill }, null, 2));
    }
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error('[ingest-manual] failed:', err?.message || err);
  process.exit(1);
});

