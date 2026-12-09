import express from 'express'
import multer from 'multer'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const app = express()
const port = process.env.PORT || 3001
const dataFile = path.join(__dirname, 'data.json')
const uploadDir = path.join(__dirname, 'uploads')
fs.mkdirSync(uploadDir, { recursive: true })

const initialData = {
  projects: [
    { id: '1', name: 'North Yard Inspection', number: 'PRO-1042', location: 'North Yard' },
    { id: '2', name: 'Downtown Retrofit', number: 'PRO-1045', location: 'Downtown' },
  ],
  sessions: [],
  media: [],
  comments: [],
  notifications: [],
}

function readData() {
  if (!fs.existsSync(dataFile)) {
    fs.writeFileSync(dataFile, JSON.stringify(initialData, null, 2))
  }
  const data = JSON.parse(fs.readFileSync(dataFile, 'utf8'))
  data.projects ||= []
  data.sessions ||= []
  data.media ||= []
  data.comments ||= []
  data.notifications ||= []
  return data
}

function writeData(data) {
  fs.writeFileSync(dataFile, JSON.stringify(data, null, 2))
}

const upload = multer({
  storage: multer.diskStorage({
    destination: uploadDir,
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase() || (file.mimetype.startsWith('video/') ? '.webm' : '.jpg')
      cb(null, `media-${Date.now()}-${Math.round(Math.random() * 1e9)}${ext}`)
    },
  }),
  limits: { fileSize: 250 * 1024 * 1024 },
})

app.use(express.json({ limit: '2mb' }))
app.use('/uploads', express.static(uploadDir))

app.get('/api/projects', (_req, res) => {
  res.json(readData().projects)
})

app.post('/api/projects', (req, res) => {
  const data = readData()
  if (!String(req.body.name || '').trim()) {
    return res.status(400).json({ error: 'Project name is required.' })
  }
  const project = {
    id: String(Date.now()),
    name: req.body.name.trim(),
    number: String(req.body.number || '').trim(),
    location: String(req.body.location || '').trim(),
  }
  data.projects.push(project)
  writeData(data)
  res.status(201).json(project)
})

app.get('/api/projects/:projectId/walks', (req, res) => {
  const data = readData()
  const sessions = data.sessions
    .filter(session => session.projectId === req.params.projectId)
    .map(session => {
      const media = data.media.filter(item => item.sessionId === session.id)
      const mediaLocations = media
        .filter(item => item.latitude != null && item.longitude != null)
        .map(item => ({
          latitude: item.latitude,
          longitude: item.longitude,
          capturedAt: item.capturedAt || item.createdAt,
          name: item.name,
          type: item.type,
        }))
      const latestUpdate = media.reduce((latest, item) => {
        const value = item.capturedAt || item.createdAt
        return !latest || value > latest ? value : latest
      }, null)
      const latestMedia = media
        .slice()
        .sort((a, b) => (b.capturedAt || b.createdAt).localeCompare(a.capturedAt || a.createdAt))
        .slice(0, 6)
        .map(item => ({
          id: item.id,
          type: item.type,
          name: item.name,
          url: item.url,
          capturedAt: item.capturedAt || item.createdAt,
        }))
      const mediaCount = media.length
      const commentCount = data.comments.filter(comment =>
        media.some(item => item.id === comment.mediaId)
      ).length
      return {
        ...session,
        mediaCount,
        commentCount,
        mediaLocations,
        latestMedia,
        latestUpdate,
        hasRecentUpdate: latestUpdate
          ? Date.now() - new Date(latestUpdate).getTime() <= 7 * 24 * 60 * 60 * 1000
          : false,
      }
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  res.json(sessions)
})

app.post('/api/projects/:projectId/walks', (req, res) => {
  const data = readData()
  const project = data.projects.find(item => item.id === req.params.projectId)
  if (!project) return res.status(404).json({ error: 'Project not found.' })
  const session = {
    id: String(Date.now()),
    projectId: project.id,
    title: String(req.body.title || `Walk ${new Date().toLocaleString()}`).trim(),
    createdAt: new Date().toISOString(),
  }
  data.sessions.unshift(session)
  writeData(data)
  res.status(201).json(session)
})

app.get('/api/walks/:walkId', (req, res) => {
  const data = readData()
  const session = data.sessions.find(item => item.id === req.params.walkId)
  if (!session) return res.status(404).json({ error: 'Walk not found.' })
  const media = data.media
    .filter(item => item.sessionId === session.id)
    .map(item => ({
      ...item,
      comments: data.comments.filter(comment => comment.mediaId === item.id),
    }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  res.json({ session, media })
})

app.post('/api/walks/:walkId/media', upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Photo or video file is required.' })
  const data = readData()
  const session = data.sessions.find(item => item.id === req.params.walkId)
  if (!session) return res.status(404).json({ error: 'Walk not found.' })
  const media = {
    id: String(Date.now()),
    sessionId: session.id,
    type: req.body.type === 'video' ? 'video' : 'photo',
    name: String(req.body.name || req.file.originalname),
    url: `/uploads/${req.file.filename}`,
    mimeType: req.file.mimetype,
    latitude: req.body.latitude ? Number(req.body.latitude) : null,
    longitude: req.body.longitude ? Number(req.body.longitude) : null,
    locationAccuracy: req.body.locationAccuracy ? Number(req.body.locationAccuracy) : null,
    capturedAt: new Date().toISOString(),
    createdAt: new Date().toISOString(),
  }
  data.media.unshift(media)
  writeData(data)
  res.status(201).json({ ...media, comments: [] })
})

app.post('/api/walks/:walkId/media/:mediaId/comments', (req, res) => {
  const data = readData()
  const media = data.media.find(item =>
    item.id === req.params.mediaId &&
    item.sessionId === req.params.walkId
  )
  if (!media) return res.status(404).json({ error: 'Media not found.' })
  if (!String(req.body.text || '').trim()) {
    return res.status(400).json({ error: 'Comment is required.' })
  }
  const comment = {
    id: String(Date.now()),
    mediaId: media.id,
    text: req.body.text.trim(),
    x: req.body.x ?? null,
    y: req.body.y ?? null,
    videoTime: req.body.videoTime ?? null,
    createdAt: new Date().toISOString(),
  }
  data.comments.push(comment)
  data.notifications.push({
    id: String(Date.now()),
    walkId: req.params.walkId,
    mediaId: media.id,
    commentId: comment.id,
    text: comment.text,
    seen: false,
    createdAt: comment.createdAt,
  })
  writeData(data)
  res.status(201).json(comment)
})

app.post('/api/walks/:walkId/viewed', (req, res) => {
  const data = readData()
  const session = data.sessions.find(item => item.id === req.params.walkId)
  if (!session) return res.status(404).json({ error: 'Walk not found.' })
  session.viewedAt = new Date().toISOString()
  session.viewedBy = String(req.body.viewer || 'Web reviewer')
  writeData(data)
  res.json({ success: true, viewedAt: session.viewedAt, viewedBy: session.viewedBy })
})

app.get('/api/projects/:projectId/notifications', (req, res) => {
  const data = readData()
  const walkIds = new Set(
    data.sessions
      .filter(session => session.projectId === req.params.projectId)
      .map(session => session.id)
  )
  const notifications = data.notifications
    .filter(notification => walkIds.has(notification.walkId) && !notification.seen)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  res.json(notifications)
})

app.post('/api/notifications/:notificationId/seen', (req, res) => {
  const data = readData()
  const notification = data.notifications.find(item => item.id === req.params.notificationId)
  if (!notification) return res.status(404).json({ error: 'Notification not found.' })
  notification.seen = true
  notification.seenAt = new Date().toISOString()
  writeData(data)
  res.json(notification)
})

app.delete('/api/walks/:walkId', (req, res) => {
  const data = readData()
  const session = data.sessions.find(item => item.id === req.params.walkId)
  if (!session) return res.status(404).json({ error: 'Walk not found.' })

  const removedMedia = data.media.filter(item => item.sessionId === session.id)
  removedMedia.forEach(item => {
    if (item.url?.startsWith('/uploads/')) {
      const filePath = path.join(uploadDir, path.basename(item.url))
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath)
    }
  })

  const removedMediaIds = new Set(removedMedia.map(item => item.id))
  data.comments = data.comments.filter(comment => !removedMediaIds.has(comment.mediaId))
  data.notifications = data.notifications.filter(notification => notification.walkId !== session.id)
  data.media = data.media.filter(item => item.sessionId !== session.id)
  data.sessions = data.sessions.filter(item => item.id !== session.id)
  writeData(data)
  res.json({ success: true, removedWalkId: session.id })
})

const distDir = path.join(__dirname, 'dist')
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir))
  app.use((req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/uploads')) return res.status(404).end()
    if (req.method === 'GET') return res.sendFile(path.join(distDir, 'index.html'))
    next()
  })
}

app.listen(port, '0.0.0.0', () => {
  console.log(`WalkAndTalk server listening on http://localhost:${port}`)
})
