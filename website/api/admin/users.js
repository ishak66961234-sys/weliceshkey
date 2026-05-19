const { createClient } = require('@libsql/client');
const { OAuth2Client } = require('google-auth-library');

const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID;
const ADMIN_EMAILS = (process.env.ADMIN_EMAILS || '')
  .split(',')
  .map(e => e.trim().toLowerCase())
  .filter(Boolean);

const db = createClient({
  url: process.env.TURSO_URL,
  authToken: process.env.TURSO_AUTH_TOKEN,
});

const googleClient = new OAuth2Client(GOOGLE_CLIENT_ID);

async function verifyAdmin(req) {
  const idToken = req.headers['x-admin-token'];
  if (!idToken) throw new Error('Not authenticated');

  const ticket = await googleClient.verifyIdToken({
    idToken,
    audience: GOOGLE_CLIENT_ID,
  });
  const payload = ticket.getPayload();

  if (!payload || !payload.email || !payload.email_verified) {
    throw new Error('Email not verified');
  }
  if (!ADMIN_EMAILS.includes(payload.email.toLowerCase())) {
    throw new Error('Access denied');
  }
  return payload.email;
}

module.exports = async function handler(req, res) {
  // GET - list users
  if (req.method === 'GET') {
    try {
      await verifyAdmin(req);
      const result = await db.execute(
        'SELECT id, email, added_by, created_at, expires_at, is_trial FROM licensed_users ORDER BY created_at DESC'
      );
      return res.json({ users: result.rows });
    } catch (err) {
      if (err.message === 'Access denied') return res.status(403).json({ error: err.message });
      if (err.message === 'Not authenticated') return res.status(401).json({ error: err.message });
      return res.status(500).json({ error: 'Database error' });
    }
  }

  // POST - add user
  if (req.method === 'POST') {
    try {
      const adminEmail = await verifyAdmin(req);
      const { email, expires_at, is_trial } = req.body;

      if (!email || typeof email !== 'string') {
        return res.status(400).json({ error: 'Missing email' });
      }

      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(email) || email.length > 254) {
        return res.status(400).json({ error: 'Invalid email format' });
      }

      if (!expires_at) {
        return res.status(400).json({ error: 'Missing expiration date' });
      }

      await db.execute({
        sql: 'INSERT OR REPLACE INTO licensed_users (email, added_by, expires_at, is_trial) VALUES (LOWER(?), ?, ?, ?)',
        args: [email.trim(), adminEmail, expires_at, is_trial ? 1 : 0],
      });

      return res.json({ message: 'User added', email: email.toLowerCase().trim() });
    } catch (err) {
      if (err.message === 'Access denied') return res.status(403).json({ error: err.message });
      if (err.message === 'Not authenticated') return res.status(401).json({ error: err.message });
      return res.status(500).json({ error: 'Database error' });
    }
  }

  // DELETE - remove user (pass id as query param)
  if (req.method === 'DELETE') {
    try {
      await verifyAdmin(req);
      const { id } = req.query;
      if (!id) return res.status(400).json({ error: 'Missing user id' });

      await db.execute({
        sql: 'DELETE FROM licensed_users WHERE id = ?',
        args: [Number(id)],
      });

      return res.json({ message: 'User removed' });
    } catch (err) {
      if (err.message === 'Access denied') return res.status(403).json({ error: err.message });
      if (err.message === 'Not authenticated') return res.status(401).json({ error: err.message });
      return res.status(500).json({ error: 'Database error' });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
};
