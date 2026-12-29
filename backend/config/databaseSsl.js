// PostgreSQL local (socket/loopback) ne propose pas toujours TLS sur cPanel.
// Les bases distantes gardent le comportement SSL de production.
export function databaseSsl({ DB_SSL, DB_HOST = "", NODE_ENV } = {}) {
  if (DB_SSL === "true") return { rejectUnauthorized: false };
  if (DB_SSL === "false") return false;
  const host = DB_HOST.trim().toLowerCase();
  const local = !host || host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]" || host.startsWith("/");
  return NODE_ENV === "production" && !local ? { rejectUnauthorized: false } : false;
}
