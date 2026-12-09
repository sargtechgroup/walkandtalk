# WalkAndTalk

A field-capture PWA for work-site projects. The installed app supports rear-camera photos and video recording. Submitted walks and media are served through the shared web app for project review.

## Run locally

```bash
npm install
npm run dev
```

The Vite app and Express API run together for development.

## Production

```bash
npm run build
npm start
```

The Express server serves the production build and persists project, walk, media, comment, and upload data in local server files. For hosted multi-device use, replace the JSON/upload storage with managed database and object storage.
