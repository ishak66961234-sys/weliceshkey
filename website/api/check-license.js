const { createClient } = require('@libsql/client');

const db = createClient({
  url: process.env.TURSO_URL,
  authToken: process.env.TURSO_AUTH_TOKEN,
});

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const { email } = req.body;
    if (!email || typeof email !== 'string') {
      return res.status(400).json({ valid: false, error: 'Missing email' });
    }

    const result = await db.execute({
      sql: 'SELECT email, expires_at, is_trial FROM licensed_users WHERE LOWER(email) = LOWER(?)',
      args: [email.trim()],
    });

    if (result.rows.length > 0) {
      const user = result.rows[0];
      const now = new Date().toISOString().split('T')[0];

      // Check if license has expired
      if (user.expires_at && user.expires_at < now) {
        return res.json({ valid: false, error: 'License expired', expired: true });
      }

      return res.json({
        valid: true,
        email: user.email,
        expires_at: user.expires_at,
        is_trial: user.is_trial === 1,
      });
    }
    return res.json({ valid: false, error: 'No license found' });
  } catch (err) {
    console.error('[check-license]', err.message);
    return res.status(500).json({ valid: false, error: 'Server error' });
  }
};
