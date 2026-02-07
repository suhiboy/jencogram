const emojiOptions = ['❤️', '😂', '😮', '😢', '😡', '👍'];

const state = {
  user: null,
  feed: []
};

const statusEl = document.getElementById('status');
const authSection = document.getElementById('auth-section');
const pendingSection = document.getElementById('pending-section');
const appSection = document.getElementById('app-section');
const adminSection = document.getElementById('admin-section');
const pendingList = document.getElementById('pending-list');
const feedEl = document.getElementById('feed');
const userLabel = document.getElementById('user-label');
const logoutBtn = document.getElementById('logout-btn');
const pendingBackBtn = document.getElementById('pending-back');

const requestForm = document.getElementById('request-form');
const requestEmail = document.getElementById('request-email');
const verifyForm = document.getElementById('verify-form');
const verifyEmail = document.getElementById('verify-email');
const verifyCode = document.getElementById('verify-code');
const composerForm = document.getElementById('composer-form');
const postText = document.getElementById('post-text');
const postMedia = document.getElementById('post-media');

function show(element) {
  element.classList.remove('hidden');
}

function hide(element) {
  element.classList.add('hidden');
}

function setStatus(message, type = '') {
  if (!message) {
    statusEl.textContent = '';
    statusEl.className = 'status hidden';
    return;
  }
  statusEl.textContent = message;
  statusEl.className = `status ${type}`.trim();
  show(statusEl);
}

function formatTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return date.toLocaleString();
}

async function fetchJson(url, options = {}) {
  const response = await fetch(url, options);
  const text = await response.text();
  let data = {};

  try {
    data = text ? JSON.parse(text) : {};
  } catch (error) {
    data = {};
  }

  if (!response.ok) {
    const message = data.error || 'Request failed';
    throw new Error(message);
  }

  return data;
}

async function refreshSession() {
  try {
    const data = await fetchJson('/api/me');
    state.user = data.user;
  } catch (error) {
    state.user = null;
  }
}

async function requestLoginCode(event) {
  event.preventDefault();
  const email = requestEmail.value.trim();

  if (!email) {
    setStatus('Please enter an email address.', 'error');
    return;
  }

  try {
    const data = await fetchJson('/api/request-login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email })
    });

    if (data.status === 'pending_approval') {
      hide(authSection);
      show(pendingSection);
      setStatus('');
      return;
    }

    verifyEmail.value = email;
    const codeNotice = data.developmentCode
      ? `Code: ${data.developmentCode}`
      : 'Check your email for the code.';
    setStatus(`Access code sent. ${codeNotice}`, 'success');
  } catch (error) {
    setStatus(error.message, 'error');
  }
}

async function verifyLogin(event) {
  event.preventDefault();
  const email = verifyEmail.value.trim();
  const code = verifyCode.value.trim();

  if (!email || !code) {
    setStatus('Enter your email and access code.', 'error');
    return;
  }

  try {
    const data = await fetchJson('/api/verify-login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, code })
    });
    state.user = data.user;
    verifyCode.value = '';
    await loadFeed();
    await loadPendingUsers();
    updateUI();
    setStatus('');
  } catch (error) {
    setStatus(error.message, 'error');
  }
}

async function logout() {
  try {
    await fetchJson('/api/logout', { method: 'POST' });
  } catch (error) {
    // Ignore logout failures.
  }
  state.user = null;
  updateUI();
  setStatus('');
}

async function submitPost(event) {
  event.preventDefault();

  const text = postText.value.trim();
  const file = postMedia.files[0];

  if (!text && !file) {
    setStatus('Add text or media to share a post.', 'error');
    return;
  }

  const formData = new FormData();
  formData.append('contentText', text);
  if (file) {
    formData.append('media', file);
  }

  try {
    await fetchJson('/api/posts', {
      method: 'POST',
      body: formData
    });
    postText.value = '';
    postMedia.value = '';
    await loadFeed();
    setStatus('Post shared!', 'success');
  } catch (error) {
    setStatus(error.message, 'error');
  }
}

async function submitComment(postId, inputEl) {
  const contentText = inputEl.value.trim();
  if (!contentText) {
    setStatus('Write a comment before sending.', 'error');
    return;
  }

  try {
    await fetchJson(`/api/posts/${postId}/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contentText })
    });
    inputEl.value = '';
    await loadFeed();
  } catch (error) {
    setStatus(error.message, 'error');
  }
}

async function toggleReaction(postId, emoji) {
  try {
    await fetchJson(`/api/posts/${postId}/reactions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ emoji })
    });
    await loadFeed();
  } catch (error) {
    setStatus(error.message, 'error');
  }
}

async function loadFeed() {
  try {
    const data = await fetchJson('/api/feed');
    state.feed = data.posts || [];
    renderFeed();
  } catch (error) {
    setStatus('Unable to load the feed.', 'error');
  }
}

async function loadPendingUsers() {
  if (!state.user || !state.user.isAdmin) {
    return;
  }

  try {
    const data = await fetchJson('/api/admin/pending-users');
    renderPendingUsers(data.users || []);
  } catch (error) {
    renderPendingUsers([]);
  }
}

function renderPendingUsers(users) {
  pendingList.innerHTML = '';
  if (!users.length) {
    const empty = document.createElement('p');
    empty.className = 'muted';
    empty.textContent = 'No pending requests.';
    pendingList.appendChild(empty);
    return;
  }

  users.forEach((user) => {
    const item = document.createElement('div');
    item.className = 'pending-item';

    const info = document.createElement('div');
    info.className = 'pending-info';
    const name = document.createElement('strong');
    name.textContent = user.display_name;
    const email = document.createElement('span');
    email.textContent = user.email;
    info.appendChild(name);
    info.appendChild(email);

    const actions = document.createElement('div');
    actions.className = 'pending-actions';

    const approveBtn = document.createElement('button');
    approveBtn.className = 'btn primary';
    approveBtn.type = 'button';
    approveBtn.textContent = 'Approve';
    approveBtn.addEventListener('click', async () => {
      try {
        await fetchJson(`/api/admin/users/${user.id}/approve`, { method: 'POST' });
        await loadPendingUsers();
      } catch (error) {
        setStatus(error.message, 'error');
      }
    });

    const denyBtn = document.createElement('button');
    denyBtn.className = 'btn ghost';
    denyBtn.type = 'button';
    denyBtn.textContent = 'Deny';
    denyBtn.addEventListener('click', async () => {
      try {
        await fetchJson(`/api/admin/users/${user.id}/deny`, { method: 'POST' });
        await loadPendingUsers();
      } catch (error) {
        setStatus(error.message, 'error');
      }
    });

    actions.appendChild(approveBtn);
    actions.appendChild(denyBtn);

    item.appendChild(info);
    item.appendChild(actions);
    pendingList.appendChild(item);
  });
}

function renderFeed() {
  feedEl.innerHTML = '';

  if (!state.feed.length) {
    const empty = document.createElement('div');
    empty.className = 'card';
    empty.innerHTML = '<p class="muted">No posts yet. Share the first one!</p>';
    feedEl.appendChild(empty);
    return;
  }

  state.feed.forEach((post) => {
    const card = document.createElement('article');
    card.className = 'card post';

    const header = document.createElement('div');
    header.className = 'post-header';
    const author = document.createElement('span');
    author.className = 'post-author';
    author.textContent = post.author.name;
    const time = document.createElement('span');
    time.textContent = formatTime(post.createdAt);
    header.appendChild(author);
    header.appendChild(time);

    card.appendChild(header);

    if (post.contentText) {
      const text = document.createElement('p');
      text.className = 'post-text';
      text.textContent = post.contentText;
      card.appendChild(text);
    }

    if (post.mediaUrl) {
      const mediaWrapper = document.createElement('div');
      mediaWrapper.className = 'post-media';
      if (post.mediaType === 'video') {
        const video = document.createElement('video');
        video.src = post.mediaUrl;
        video.controls = true;
        video.playsInline = true;
        mediaWrapper.appendChild(video);
      } else {
        const img = document.createElement('img');
        img.src = post.mediaUrl;
        img.alt = 'Post media';
        mediaWrapper.appendChild(img);
      }
      card.appendChild(mediaWrapper);
    }

    if (post.reactions && post.reactions.length) {
      const summary = document.createElement('div');
      summary.className = 'reaction-summary';
      post.reactions.forEach((reaction) => {
        const badge = document.createElement('span');
        badge.textContent = `${reaction.emoji} ${reaction.count}`;
        summary.appendChild(badge);
      });
      card.appendChild(summary);
    }

    const reactionButtons = document.createElement('div');
    reactionButtons.className = 'reaction-buttons';
    emojiOptions.forEach((emoji) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'reaction-btn';
      if (post.myReactions && post.myReactions.includes(emoji)) {
        btn.classList.add('active');
      }
      btn.textContent = emoji;
      btn.addEventListener('click', () => toggleReaction(post.id, emoji));
      reactionButtons.appendChild(btn);
    });
    card.appendChild(reactionButtons);

    const comments = document.createElement('div');
    comments.className = 'comments';
    post.comments.forEach((comment) => {
      const item = document.createElement('div');
      item.className = 'comment';
      const authorName = document.createElement('strong');
      authorName.textContent = comment.author.name;
      const text = document.createElement('span');
      text.textContent = comment.contentText;
      item.appendChild(authorName);
      item.appendChild(text);
      comments.appendChild(item);
    });
    card.appendChild(comments);

    const commentForm = document.createElement('form');
    commentForm.className = 'stack';
    commentForm.innerHTML = `
      <label class="field">
        Add a comment
        <input type="text" placeholder="Write something kind..." />
      </label>
      <button class="btn ghost" type="submit">Post comment</button>
    `;
    commentForm.addEventListener('submit', (event) => {
      event.preventDefault();
      const inputEl = commentForm.querySelector('input');
      submitComment(post.id, inputEl);
    });
    card.appendChild(commentForm);

    feedEl.appendChild(card);
  });
}

function updateUI() {
  if (!state.user) {
    show(authSection);
    hide(appSection);
    hide(adminSection);
    hide(pendingSection);
    hide(logoutBtn);
    userLabel.textContent = '';
    return;
  }

  hide(authSection);
  hide(pendingSection);
  show(appSection);
  show(logoutBtn);
  userLabel.textContent = state.user.displayName;

  if (state.user.isAdmin) {
    show(adminSection);
  } else {
    hide(adminSection);
  }
}

requestForm.addEventListener('submit', requestLoginCode);
verifyForm.addEventListener('submit', verifyLogin);
logoutBtn.addEventListener('click', logout);
composerForm.addEventListener('submit', submitPost);
pendingBackBtn.addEventListener('click', () => {
  hide(pendingSection);
  show(authSection);
});

async function init() {
  await refreshSession();
  if (state.user) {
    await loadFeed();
    await loadPendingUsers();
  }
  updateUI();
}

init();
