# Jencogram
Family-only social network with an Instagram-style, image-forward feed and
passwordless email login.

## Key features
- Post text, photos, and videos.
- Emoji support for posts and reactions.
- Comment on any post.
- Like posts or add additional emotive reactions.
- Admin approval for new family members.
- Mobile-first layout designed for browser use.

## Getting started
1. Install Node.js 18+.
2. Install dependencies:
   ```bash
   npm install
   ```
3. Set the admin email (required to approve new users):
   ```bash
   export ADMIN_EMAIL="you@example.com"
   ```
4. Start the server:
   ```bash
   npm run dev
   ```
5. Visit `http://localhost:3000` in a mobile browser or desktop.

## Environment options
- `ADMIN_EMAIL` (required): the only admin who can approve accounts.
- `SHOW_LOGIN_CODE` (optional, default `true`): when `true` the one-time code
  is shown in the UI and logged to the server console. Set to `false` when you
  wire in a real email provider.
- `PORT` (optional, default `3000`): server port.

## Notes
- Passwordless email codes are displayed in-app for development. For production,
  replace this with a real email sender.
- Data is stored in `data/app.db` and uploads are stored in `uploads/`.
