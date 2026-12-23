# Colab Editor
<div align="center">
  <img src="./demo.png" />
</div>
This is demo for collaborative editor using Quill Editor, React and [Yjs](https://github.com/yjs/yjs), running on Cloudflare Workers.

Demo: https://colab-editor.ducmai.me

# How it works
- `src`: the React app. Yjs merges the edits, so people can type at the same time without conflicts.
- `worker`: a Cloudflare Worker. One Durable Object keeps the document, saves it to its SQLite storage and syncs all clients over WebSocket (`/api/editor`).

## Limits
The demo is public, so the Worker limits connections, message rate and document size (see the constants in `worker/index.ts`). The document goes back to "Hello world" when it gets larger than 1MB, or after nobody has been online for 1 hour.

These limits don't stop someone from opening connections in a loop, since every attempt still counts as a request. On the free plan the demo then stops until the quota resets at 00:00 UTC, with no extra cost. To block that too, use your own domain with a rate limiting rule on `/api/editor` and disable the `workers.dev` URL.

# Setup
Requires Node.js 22.19 or newer. Install dependencies:
```
yarn install
```

Start the Worker at `http://localhost:3000`:
```
yarn start
```
This builds the app and runs it with the Worker, no Cloudflare account needed.

To develop the UI with hot reload, keep the Worker running and start Vite in another terminal:
```
yarn dev
```

The local document is stored in `.wrangler`, delete that folder to reset it.

# Deploy
Log in to Cloudflare (the free plan is enough), then deploy:
```
yarn wrangler login
yarn deploy
```
The app will be available at `https://colab-editor.<your-subdomain>.workers.dev`. To use your own domain, add it in the Worker settings on the Cloudflare dashboard.
