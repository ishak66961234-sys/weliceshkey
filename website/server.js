require('dotenv/config');
const express = require('express');
const path = require('path');
const fs = require('fs');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const cors = require('cors');
const bodyParser = require('body-parser');
const { createClient } = require('@libsql/client');
const { OAuth2Client } = require('google-auth-library');

// --- Config ---
const PORT = process.env.PORT || 3000;
const TURSO_URL = process.env.TURSO_URL;
const TURSO_AUTH_TOKEN = process.env.TURSO_AUTH_TOKEN;
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID;
const ADMIN_EMAILS = (process.env.ADMIN_EMAILS || '')
  .split(',')
  .map(e => e.trim().toLowerCase())
  .filter(Boolean);

if (!TURSO_URL || !TURSO_AUTH_TOKEN) {
  console.error('[FATAL] TURSO_URL and TURSO_AUTH_TOKEN must be set in .env');
  process.exit(1);
}

// --- Database ---
const db = createClient({
  url: TURSO_URL,
  authToken: TURSO_AUTH_TOKEN,
});

async function initDB() {
  await db.execute(`
    CREATE TABLE IF NOT EXISTS licensed_users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL UNIQUE,
      added_by TEXT NOT NULL,
      expires_at TEXT,
      is_trial INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now'))
    )
  `);
  console.log('[DB] Table ready');
}

// --- Google Auth ---
const googleClient = new OAuth2Client(GOOGLE_CLIENT_ID);

async function verifyGoogleToken(idToken) {
  if (!idToken || typeof idToken !== 'string') throw new Error('Invalid token');
  const ticket = await googleClient.verifyIdToken({
    idToken,
    audience: GOOGLE_CLIENT_ID,
  });
  const payload = ticket.getPayload();
  if (!payload || !payload.email || !payload.email_verified) {
    throw new Error('Email not verified');
  }
  return payload;
}

function isAdmin(email) {
  return ADMIN_EMAILS.includes((email || '').toLowerCase());
}

// --- Express App ---
const app = express();
app.set('trust proxy', 1);

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "https://accounts.google.com", "https://apis.google.com"],
      styleSrc: ["'self'", "'unsafe-inline'", "https://accounts.google.com"],
      frameSrc: ["https://accounts.google.com"],
      connectSrc: ["'self'", "https://accounts.google.com"],
      imgSrc: ["'self'", "data:", "https:"],
    },
  },
  crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
}));

app.use(cors({ origin: false })); // same-origin only
app.use(bodyParser.json({ limit: '10kb' }));

// Rate limiting
app.use('/api/', rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 200,
  standardHeaders: true,
  legacyHeaders: false,
}));

// Serve frontend
const DIST_DIR = path.join(__dirname, 'dist');
if (fs.existsSync(DIST_DIR)) {
  app.use(express.static(DIST_DIR));
}

// --- API: Check license (called by Android app) ---
app.post('/api/check-license', async (req, res) => {
  try {
    const { email } = req.body;
    if (!email || typeof email !== 'string') {
      return res.status(400).json({ valid: false, error: 'Missing email' });
    }

    const result = await db.execute({
      sql: 'SELECT email FROM licensed_users WHERE LOWER(email) = LOWER(?)',
      args: [email.trim()],
    });

    if (result.rows.length > 0) {
      return res.json({ valid: true, email: result.rows[0].email });
    }
    return res.json({ valid: false, error: 'No license found' });
  } catch (err) {
    console.error('[check-license]', err.message);
    return res.status(500).json({ valid: false, error: 'Server error' });
  }
});

// --- API: Admin login via Google ---
app.post('/api/admin/login', async (req, res) => {
  try {
    const { idToken } = req.body;
    if (!idToken) return res.status(400).json({ error: 'Missing idToken' });

    const payload = await verifyGoogleToken(idToken);
    if (!isAdmin(payload.email)) {
      return res.status(403).json({ error: 'Access denied' });
    }

    return res.json({ admin: true, email: payload.email, name: payload.name });
  } catch (err) {
    return res.status(401).json({ error: 'Authentication failed' });
  }
});

// --- Middleware: verify admin for protected routes ---
async function requireAdmin(req, res, next) {
  try {
    const idToken = req.headers['x-admin-token'];
    if (!idToken) return res.status(401).json({ error: 'Not authenticated' });

    const payload = await verifyGoogleToken(idToken);
    if (!isAdmin(payload.email)) {
      return res.status(403).json({ error: 'Access denied' });
    }
    req.adminEmail = payload.email;
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Invalid token' });
  }
}

// --- API: List all licensed users (admin only) ---
app.get('/api/admin/users', requireAdmin, async (req, res) => {
  try {
    const result = await db.execute('SELECT id, email, added_by, created_at FROM licensed_users ORDER BY created_at DESC');
    return res.json({ users: result.rows });
  } catch (err) {
    console.error('[list-users]', err.message);
    return res.status(500).json({ error: 'Database error' });
  }
});

// --- API: Add licensed user (admin only) ---
app.post('/api/admin/users', requireAdmin, async (req, res) => {
  try {
    const { email } = req.body;
    if (!email || typeof email !== 'string') {
      return res.status(400).json({ error: 'Missing email' });
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email) || email.length > 254) {
      return res.status(400).json({ error: 'Invalid email format' });
    }

    await db.execute({
      sql: 'INSERT OR IGNORE INTO licensed_users (email, added_by) VALUES (LOWER(?), ?)',
      args: [email.trim(), req.adminEmail],
    });

    return res.json({ message: 'User added', email: email.toLowerCase().trim() });
  } catch (err) {
    console.error('[add-user]', err.message);
    return res.status(500).json({ error: 'Database error' });
  }
});

// --- API: Remove licensed user (admin only) ---
app.delete('/api/admin/users/:id', requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    await db.execute({ sql: 'DELETE FROM licensed_users WHERE id = ?', args: [Number(id)] });
    return res.json({ message: 'User removed' });
  } catch (err) {
    console.error('[remove-user]', err.message);
    return res.status(500).json({ error: 'Database error' });
  }
});

// --- SPA fallback ---
app.get('*', (req, res) => {
  const indexFile = fs.existsSync(path.join(DIST_DIR, 'index.html'))
    ? path.join(DIST_DIR, 'index.html')
    : path.join(__dirname, 'index.html');
  if (fs.existsSync(indexFile)) {
    res.sendFile(indexFile);
  } else {
    res.status(404).send('Not found');
  }
});

// Global error handler
app.use((err, req, res, next) => {
  console.error('[ERROR]', err.message);
  res.status(500).json({ error: 'Internal server error' });
});

// --- Start ---
initDB().then(() => {
  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
    console.log(`Admin emails: ${ADMIN_EMAILS.join(', ')}`);
  });
}).catch(err => {
  console.error('[FATAL] DB init failed:', err.message);
  process.exit(1);
});
