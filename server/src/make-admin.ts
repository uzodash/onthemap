// Makes an existing account an admin: node src/make-admin.ts someone@example.org
import pg from 'pg';

const email = process.argv[2];
if (!email) {
  console.error('Usage: node src/make-admin.ts <email of an existing account>');
  process.exit(1);
}
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
const { rowCount } = await client.query(`UPDATE "user" SET role = 'admin' WHERE lower(email) = lower($1)`, [email]);
await client.end();
if (!rowCount) {
  console.error('No account has that email. Sign up first, then run this again.');
  process.exit(1);
}
console.log('Done. The admin link appears after the next sync.');
