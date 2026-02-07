const path = require('path');
const fs = require('fs');
const express = require('express');
const cookieParser = require('cookie-parser');
const multer = require('multer');
const Database = require('better-sqlite3');
const { nanoid } = require('nanoid');

const app = express();
const PORT = process.env.PORT || 3000;
const adminEmail = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
const showLoginCode = process.env.SHOW_LOGIN_CODE !== 'false';

const dataDir = path.join(__dirname, 'data');
const uploadDir = path.join(__dirname, 'uploads');

if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const db = new Database(path.join(dataDir, 'app.db'));
db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    is_admin INTEGER NOT NULL DEFAULT 0,
    is_approved INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS login_codes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    code TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    consumed_at INTEGER,
    FOREIGN KEY (user_id) REFERENCES users(id)
  );
  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    last_seen INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id)
  );
  CREATE TABLE IF NOT EXISTS posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    content_text TEXT,
    media_url TEXT,
    media_type TEXT,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id)
  );
  CREATE TABLE IF NOT EXISTS comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    post_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    content_text TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (post_id) REFERENCES posts(id),
    FOREIGN KEY (user_id) REFERENCES users(id)
  );
  CREATE TABLE IF NOT EXISTS reactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    post_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    emoji TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    UNIQUE(post_id, user_id, emoji),
    FOREIGN KEY (post_id) REFERENCES posts(id),
    FOREIGN KEY (user_id) REFERENCES users(id)
  );
`);

const emailPattern = /^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/;

function normalizeEmail(rawEmail) {
  return String(rawEmail || '').trim().toLowerCase();
}

function serializeUser(user) {
  return {
    id: user.id,
    email: user.email,
    displayName: user.display_name,
    isAdmin: Boolean(user.is_admin),
    isApproved: Boolean(user.is_approved),
    createdAt: user.created_at
  };
}

function ensureAdminSeed() {
  if (!adminEmail) {
    return;
  }

  const existingAdmin = db.prepare('SELECT id FROM users WHERE is_admin = 1 LIMIT 1').get();
  if (existingAdmin) {
    return;
  }

  const existingUser = db.prepare('SELECT id FROM users WHERE email = ?').get(adminEmail);
  if (existingUser) {
    db.prepare('UPDATE users SET is_admin = 1, is_approved = 1 WHERE id = ?').run(existingUser.id);
    return;
  }

  db.prepare(
    'INSERT INTO users (email, display_name, is_admin, is_approved, created_at) VALUES (?, ?, 1, 1, ?)'
  ).run(adminEmail, adminEmail.split('@')[0] || 'Admin', Date.now());
}

ensureAdminSeed();

if (!adminEmail) {
  console.warn(
    'ADMIN_EMAIL not set. The first approved account will become the admin.'
  );
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => {
    const extension = path.extname(file.originalname).slice(0, 10);
    cb(null, `${Date.now()}-${nanoid(6)}${extension}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 50 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith('image/') || file.mimetype.startsWith('video/')) {
      cb(null, true);
      return;
    }
    cb(new Error('unsupported_media_type'));
  }
});

app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());
app.use('/uploads', express.static(uploadDir));
app.use(express.static(path.join(__dirname, 'public')));

app.use((req, res, next) => {
  const sessionId = req.cookies.session;
  if (!sessionId) {
    return next();
  }

  const session = db.prepare('SELECT * FROM sessions WHERE id = ?').get(sessionId);
  if (!session) {
    return next();
  }

  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(session.user_id);
  if (!user) {
    return next();
  }

  req.session = session;
  req.user = user;
  db.prepare('UPDATE sessions SET last_seen = ? WHERE id = ?').run(Date.now(), sessionId);
  next();
});

function requireAuth(req, res, next) {
  if (!req.user) {
    res.status(401).json({ error: 'not_authenticated' });
    return;
  }
  next();
}

function requireAdmin(req, res, next) {
  if (!req.user || !req.user.is_admin) {
    res.status(403).json({ error: 'not_authorized' });
    return;
  }
  next();
}

app.get('/api/me', (req, res) => {
  if (!req.user) {
    res.status(401).json({ error: 'not_authenticated' });
    return;
  }
  res.json({ user: serializeUser(req.user) });
});

app.post('/api/request-login', (req, res) => {
  const email = normalizeEmail(req.body.email);
  if (!emailPattern.test(email)) {
    res.status(400).json({ error: 'invalid_email' });
    return;
  }

  let user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  if (!user) {
    const isAdmin = Boolean(adminEmail && email === adminEmail);
    const isApproved = isAdmin ? 1 : 0;
    const displayName = email.split('@')[0] || 'Family Member';
    const createdAt = Date.now();
    const result = db.prepare(
      'INSERT INTO users (email, display_name, is_admin, is_approved, created_at) VALUES (?, ?, ?, ?, ?)'
    ).run(email, displayName, isAdmin ? 1 : 0, isApproved, createdAt);
    user = db.prepare('SELECT * FROM users WHERE id = ?').get(result.lastInsertRowid);

    if (!adminEmail) {
      const existingAdmin = db.prepare('SELECT id FROM users WHERE is_admin = 1 LIMIT 1').get();
      if (!existingAdmin) {
        db.prepare('UPDATE users SET is_admin = 1, is_approved = 1 WHERE id = ?').run(user.id);
        user = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
      }
    }
  }

  if (!user.is_approved) {
    res.json({ ok: true, status: 'pending_approval' });
    return;
  }

  const code = String(Math.floor(100000 + Math.random() * 900000));
  const expiresAt = Date.now() + 10 * 60 * 1000;
  db.prepare(
    'INSERT INTO login_codes (user_id, code, expires_at, created_at) VALUES (?, ?, ?, ?)'
  ).run(user.id, code, expiresAt, Date.now());

  if (showLoginCode) {
    console.log(`Login code for ${email}: ${code}`);
  }

  res.json({
    ok: true,
    status: 'code_sent',
    developmentCode: showLoginCode ? code : undefined
  });
});

app.post('/api/verify-login', (req, res) => {
  const email = normalizeEmail(req.body.email);
  const code = String(req.body.code || '').trim();

  if (!emailPattern.test(email) || !code) {
    res.status(400).json({ error: 'invalid_request' });
    return;
  }

  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  if (!user || !user.is_approved) {
    res.status(403).json({ error: 'not_approved' });
    return;
  }

  const loginCode = db.prepare(
    'SELECT * FROM login_codes WHERE user_id = ? AND code = ? ORDER BY created_at DESC LIMIT 1'
  ).get(user.id, code);

  if (!loginCode) {
    res.status(400).json({ error: 'invalid_code' });
    return;
  }

  if (loginCode.consumed_at) {
    res.status(400).json({ error: 'code_already_used' });
    return;
  }

  if (Date.now() > loginCode.expires_at) {
    res.status(400).json({ error: 'code_expired' });
    return;
  }

  db.prepare('UPDATE login_codes SET consumed_at = ? WHERE id = ?').run(Date.now(), loginCode.id);

  const sessionId = nanoid(48);
  const now = Date.now();
  db.prepare(
    'INSERT INTO sessions (id, user_id, created_at, last_seen) VALUES (?, ?, ?, ?)'
  ).run(sessionId, user.id, now, now);

  res.cookie('session', sessionId, {
    httpOnly: true,
    sameSite: 'lax',
    maxAge: 7 * 24 * 60 * 60 * 1000
  });

  res.json({ user: serializeUser(user) });
});

app.post('/api/logout', requireAuth, (req, res) => {
  if (req.session) {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(req.session.id);
  }
  res.clearCookie('session');
  res.json({ ok: true });
});

app.post('/api/profile', requireAuth, (req, res) => {
  const displayName = String(req.body.displayName || '').trim().slice(0, 40);
  if (!displayName) {
    res.status(400).json({ error: 'invalid_display_name' });
    return;
  }

  db.prepare('UPDATE users SET display_name = ? WHERE id = ?').run(displayName, req.user.id);
  const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  res.json({ user: serializeUser(updated) });
});

app.get('/api/feed', (req, res) => {
  const posts = db.prepare(`
    SELECT posts.*, users.display_name AS author_name, users.email AS author_email
    FROM posts
    JOIN users ON users.id = posts.user_id
    ORDER BY posts.created_at DESC
    LIMIT 100
  `).all();

  const commentsStmt = db.prepare(`
    SELECT comments.*, users.display_name AS author_name
    FROM comments
    JOIN users ON users.id = comments.user_id
    WHERE comments.post_id = ?
    ORDER BY comments.created_at ASC
  `);

  const reactionsStmt = db.prepare(`
    SELECT emoji, COUNT(*) AS count
    FROM reactions
    WHERE post_id = ?
    GROUP BY emoji
  `);

  const myReactionsStmt = req.user
    ? db.prepare('SELECT emoji FROM reactions WHERE post_id = ? AND user_id = ?')
    : null;

  const feed = posts.map((post) => {
    const comments = commentsStmt.all(post.id);
    const reactions = reactionsStmt.all(post.id);
    const myReactions = req.user
      ? myReactionsStmt.all(post.id, req.user.id).map((row) => row.emoji)
      : [];

    return {
      id: post.id,
      contentText: post.content_text,
      mediaUrl: post.media_url,
      mediaType: post.media_type,
      createdAt: post.created_at,
      author: {
        name: post.author_name || post.author_email,
        email: post.author_email
      },
      comments: comments.map((comment) => ({
        id: comment.id,
        contentText: comment.content_text,
        createdAt: comment.created_at,
        author: {
          name: comment.author_name
        }
      })),
      reactions,
      myReactions
    };
  });

  res.json({ posts: feed, me: req.user ? serializeUser(req.user) : null });
});

app.post('/api/posts', requireAuth, upload.single('media'), (req, res) => {
  const contentText = String(req.body.contentText || '').trim();
  const file = req.file;

  if (!contentText && !file) {
    res.status(400).json({ error: 'empty_post' });
    return;
  }

  let mediaUrl = null;
  let mediaType = null;

  if (file) {
    mediaUrl = `/uploads/${file.filename}`;
    if (file.mimetype.startsWith('image/')) {
      mediaType = 'image';
    } else if (file.mimetype.startsWith('video/')) {
      mediaType = 'video';
    }
  }

  db.prepare(
    'INSERT INTO posts (user_id, content_text, media_url, media_type, created_at) VALUES (?, ?, ?, ?, ?)'
  ).run(req.user.id, contentText, mediaUrl, mediaType, Date.now());

  res.json({ ok: true });
});

app.post('/api/posts/:id/comments', requireAuth, (req, res) => {
  const postId = Number(req.params.id);
  if (!Number.isInteger(postId)) {
    res.status(400).json({ error: 'invalid_post' });
    return;
  }

  const post = db.prepare('SELECT id FROM posts WHERE id = ?').get(postId);
  if (!post) {
    res.status(404).json({ error: 'post_not_found' });
    return;
  }

  const contentText = String(req.body.contentText || '').trim();
  if (!contentText) {
    res.status(400).json({ error: 'empty_comment' });
    return;
  }

  db.prepare(
    'INSERT INTO comments (post_id, user_id, content_text, created_at) VALUES (?, ?, ?, ?)'
  ).run(postId, req.user.id, contentText, Date.now());

  res.json({ ok: true });
});

app.post('/api/posts/:id/reactions', requireAuth, (req, res) => {
  const postId = Number(req.params.id);
  const emoji = String(req.body.emoji || '').trim();

  if (!Number.isInteger(postId) || !emoji || emoji.length > 8) {
    res.status(400).json({ error: 'invalid_reaction' });
    return;
  }

  const post = db.prepare('SELECT id FROM posts WHERE id = ?').get(postId);
  if (!post) {
    res.status(404).json({ error: 'post_not_found' });
    return;
  }

  const existing = db.prepare(
    'SELECT id FROM reactions WHERE post_id = ? AND user_id = ? AND emoji = ?'
  ).get(postId, req.user.id, emoji);

  if (existing) {
    db.prepare('DELETE FROM reactions WHERE id = ?').run(existing.id);
    res.json({ status: 'removed' });
    return;
  }

  db.prepare(
    'INSERT INTO reactions (post_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)'
  ).run(postId, req.user.id, emoji, Date.now());

  res.json({ status: 'added' });
});

app.get('/api/admin/pending-users', requireAdmin, (req, res) => {
  const pending = db.prepare(`
    SELECT id, email, display_name, created_at
    FROM users
    WHERE is_admin = 0 AND is_approved = 0
    ORDER BY created_at ASC
  `).all();

  res.json({ users: pending });
});

app.post('/api/admin/users/:id/approve', requireAdmin, (req, res) => {
  const userId = Number(req.params.id);
  if (!Number.isInteger(userId)) {
    res.status(400).json({ error: 'invalid_user' });
    return;
  }

  db.prepare('UPDATE users SET is_approved = 1 WHERE id = ? AND is_admin = 0').run(userId);
  res.json({ ok: true });
});

app.post('/api/admin/users/:id/deny', requireAdmin, (req, res) => {
  const userId = Number(req.params.id);
  if (!Number.isInteger(userId)) {
    res.status(400).json({ error: 'invalid_user' });
    return;
  }

  db.prepare('DELETE FROM login_codes WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM users WHERE id = ? AND is_admin = 0').run(userId);

  res.json({ ok: true });
});

app.get('*', (req, res) => {
  if (req.path.startsWith('/api')) {
    res.status(404).json({ error: 'not_found' });
    return;
  }
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.use((err, req, res, next) => {
  if (!err) {
    next();
    return;
  }

  if (err.message === 'unsupported_media_type') {
    res.status(400).json({ error: 'unsupported_media_type' });
    return;
  }

  if (err.code === 'LIMIT_FILE_SIZE') {
    res.status(400).json({ error: 'file_too_large' });
    return;
  }

  console.error(err);
  res.status(500).json({ error: 'server_error' });
});

app.listen(PORT, () => {
  console.log(`Jencogram running on http://localhost:${PORT}`);
});
