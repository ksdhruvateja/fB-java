/**
 * LangGraph Studio entry (dev only): exposes the real 13-node Fixera assessment graph so it can
 * be viewed, run and watched step by step in LangSmith Studio.
 *
 *   npm run studio      → opens https://smith.langchain.com/studio pointed at this graph
 *
 * Input example (Studio "Input" panel):
 *   { "category": "plumbing", "description": "kitchen faucet drips from the spout" }
 *
 * Runs here use the same safety engine, Vertex Gemini and knowledge search as the app, but no
 * homeowner, property or photos. Nothing is saved to any job.
 */
import '../dev-dns-fallback.js';
import pg from 'pg';
import { getCompiledAssessmentGraph } from './pipeline/orchestrator.js';
import { setDefaultRuntimeContext } from './graph/assessmentGraph.js';

const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || '';
const pool = url
  ? new pg.Pool({
      connectionString: url,
      ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false },
      max: 3,
      idleTimeoutMillis: 30_000,
    })
  : null;
pool?.on('error', (err) => console.warn('[studio] database connection dropped:', err.message));

// Knowledge search needs the database; everything else in the graph is self-contained.
setDefaultRuntimeContext({ pool });

export const graph = getCompiledAssessmentGraph();
