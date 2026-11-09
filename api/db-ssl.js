/**
 * Postgres / Neon TLS options.
 * Production validates certificates. Local/dev may opt out explicitly.
 * Railway private internal networking (postgres.railway.internal) has no SSL.
 */
export function postgresSslOptions(connectionUrl = '') {
  const isProduction = process.env.NODE_ENV === 'production';
  const urlStr = connectionUrl || process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || '';

  // Internal Railway network, localhost, 127.0.0.1, or sslmode=disable do not use SSL
  if (
    urlStr.includes('.railway.internal') ||
    urlStr.includes('localhost') ||
    urlStr.includes('127.0.0.1') ||
    urlStr.includes('sslmode=disable')
  ) {
    return false;
  }

  const insecure =
    String(process.env.DB_SSL_REJECT_UNAUTHORIZED || '').toLowerCase() === 'false' ||
    String(process.env.PGSSLMODE || '').toLowerCase() === 'require-insecure' ||
    urlStr.includes('.rlwy.net');

  // Opt-out or Railway public proxy with self-signed TLS certificates
  if (insecure) {
    return { rejectUnauthorized: false };
  }

  // Production (and default non-prod Neon): verify TLS certificates.
  // Neon uses publicly trusted CAs; Node's default CA store is sufficient.
  return { rejectUnauthorized: true };
}
