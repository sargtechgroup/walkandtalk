import express from 'express'
import multer from 'multer'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import crypto from 'crypto'
import bcrypt from 'bcryptjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const app = express()
const port = process.env.PORT || 3001
const seedDataFile = path.join(__dirname, 'data.json')
const dataFile = process.env.WALK_DATA_FILE
  || (process.platform === 'linux' ? '/home/data/walk-and-talk/data.json' : seedDataFile)
const legacyUploadDir = path.join(__dirname, 'uploads')
const uploadDir = process.env.WALK_UPLOAD_DIR
  || (process.platform === 'linux' ? '/home/data/walk-and-talk/uploads' : legacyUploadDir)
fs.mkdirSync(uploadDir, { recursive: true })
fs.mkdirSync(path.dirname(dataFile), { recursive: true })
const maintenanceEmailFallback = 'sargtechgroup@gmail.com'
const maintenancePasswordHashFallback = '$2b$12$HglAXh27gMcnhsK2S6H10u45hqn0zfrpl9xsXQihSiDSctSW/60G2'

const initialData = {
  companies: [],
  users: [],
  platformAdmins: [],
  maintenancePlans: [
    { id: 'starter', name: 'Starter', status: 'available', progress: 100, features: ['Timestamped photos and videos', 'Auto-organized project history', 'Turn job photos into reports', 'Send clients live job updates', 'Work offline, sync automatically'] },
    { id: 'professional', name: 'Professional', status: 'testing', progress: 65, features: ['Track jobs real-time without asking', 'Standardize checklists across teams', 'Auto-generate job reports', 'Assign tasks across every crew', 'Manage multiple jobs in one place', 'View all jobs on a live map', 'Give clients custom access', 'Create proposals using voice notes and photos'] },
    { id: 'enterprise', name: 'Enterprise', status: 'planned', progress: 10, features: ['Standardize workflows with unlimited templates', 'Auto-generate unlimited job reports', 'See every location in one view', 'Control subcontractor access', 'Measure rooms without leaving camera', 'Send, sign, and store agreements', 'Auto-translate team communication'] },
  ],
  projects: [
    { id: '1', companyId: '00000000-0000-4000-8000-000000000001', name: 'North Yard Inspection', number: 'PRO-1042', location: 'North Yard' },
    { id: '2', companyId: '00000000-0000-4000-8000-000000000001', name: 'Downtown Retrofit', number: 'PRO-1045', location: 'Downtown' },
  ],
  sessions: [],
  media: [],
  comments: [],
  notifications: [],
  tasks: [],
  templates: [],
  clientAccess: [],
  agreements: [],
  measurements: [],
  translations: [],
  proposals: [],
  reports: [],
  agreementTemplates: [],
  checklists: [],
}

let cachedData = null
let cachedDataAt = 0

function readData() {
  if (cachedData && Date.now() - cachedDataAt < 5000) return cachedData
  if (!fs.existsSync(dataFile)) {
    if (dataFile !== seedDataFile && fs.existsSync(seedDataFile)) {
      fs.copyFileSync(seedDataFile, dataFile)
    } else {
      fs.writeFileSync(dataFile, JSON.stringify(initialData, null, 2))
    }
  }
  const data = JSON.parse(fs.readFileSync(dataFile, 'utf8'))
  data.projects ||= []
  data.sessions ||= []
  data.media ||= []
  data.comments ||= []
  data.notifications ||= []
  data.tasks ||= []
  data.templates ||= []
  data.clientAccess ||= []
  data.agreements ||= []
  data.measurements ||= []
  data.translations ||= []
  data.proposals ||= []
  data.reports ||= []
  data.agreementTemplates ||= []
  data.checklists ||= []
  data.companies ||= []
  data.companies.forEach(company => {
    company.inviteLimit = Number.isInteger(company.inviteLimit) ? Math.max(0, company.inviteLimit) : 2
  })
  data.users ||= []
  data.platformAdmins ||= []
  data.maintenancePlans ||= []
  if (data.platformAdmins.length > 0) {
    const configuredAdminEmail = String(process.env.WALK_PLATFORM_ADMIN_EMAIL || maintenanceEmailFallback).trim().toLowerCase()
    const configuredAdminPassword = process.env.WALK_PLATFORM_ADMIN_PASSWORD
    const platformAdmin = data.platformAdmins[0]
    platformAdmin.email = configuredAdminEmail
    if (configuredAdminPassword) {
      platformAdmin.passwordHash = bcrypt.hashSync(configuredAdminPassword, 12)
    } else {
      platformAdmin.passwordHash = maintenancePasswordHashFallback
    }
  }
  if (data.maintenancePlans.length === 0) {
    data.maintenancePlans = [
      { id: 'starter', name: 'Starter', status: 'available', progress: 100, features: ['Timestamped photos and videos', 'Auto-organized project history', 'Turn job photos into reports', 'Send clients live job updates', 'Work offline, sync automatically'] },
      { id: 'professional', name: 'Professional', status: 'testing', progress: 65, features: ['Track jobs real-time without asking', 'Standardize checklists across teams', 'Auto-generate job reports', 'Assign tasks across every crew', 'Manage multiple jobs in one place', 'View all jobs on a live map', 'Give clients custom access', 'Create proposals using voice notes and photos'] },
      { id: 'enterprise', name: 'Enterprise', status: 'planned', progress: 10, features: ['Standardize workflows with unlimited templates', 'Auto-generate unlimited job reports', 'See every location in one view', 'Control subcontractor access', 'Measure rooms without leaving camera', 'Send, sign, and store agreements', 'Auto-translate team communication'] },
    ]
  }
  if (data.platformAdmins.length === 0) {
    const configuredAdminEmail = String(process.env.WALK_PLATFORM_ADMIN_EMAIL || maintenanceEmailFallback).trim().toLowerCase()
    const configuredAdminPassword = process.env.WALK_PLATFORM_ADMIN_PASSWORD
    data.platformAdmins.push({
      id: '00000000-0000-4000-8000-000000000099',
      name: 'WalkAndTalk Maintenance',
      email: configuredAdminEmail,
      passwordHash: configuredAdminPassword
        ? bcrypt.hashSync(configuredAdminPassword, 12)
        : maintenancePasswordHashFallback,
      role: 'platform_admin',
      createdAt: new Date().toISOString(),
    })
  }
  if (data.companies.length === 0) {
    data.companies.push({
      id: '00000000-0000-4000-8000-000000000001',
      name: 'Default Company',
      createdAt: new Date().toISOString(),
    })
  }
  const defaultCompanyId = data.companies[0].id
  data.projects.forEach(project => {
    if (!project.companyId) project.companyId = defaultCompanyId
  })
  data.sessions.forEach(session => {
    if (!session.companyId) {
      const project = data.projects.find(item => item.id === session.projectId)
      session.companyId = project?.companyId || defaultCompanyId
    }
  })
  data.media.forEach(item => {
    if (!item.companyId) {
      const session = data.sessions.find(session => session.id === item.sessionId)
      item.companyId = session?.companyId || defaultCompanyId
    }
  })
  cachedData = data
  cachedDataAt = Date.now()
  return data
}

function writeData(data) {
  fs.writeFileSync(dataFile, JSON.stringify(data, null, 2))
  cachedData = data
  cachedDataAt = Date.now()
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

const authTokens = new Map()

const authSecret = process.env.WALK_AUTH_SECRET
  || 'walk-and-talk-persistent-auth-secret-v1'

function base64UrlEncode(value) {
  return Buffer.from(value).toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
}

function base64UrlDecode(value) {
  return Buffer.from(
    value.replace(/-/g, '+').replace(/_/g, '/'),
    'base64'
  ).toString('utf8')
}

function createAuthToken(userId) {
  const payload = base64UrlEncode(JSON.stringify({
    userId,
    exp: Date.now() + (30 * 24 * 60 * 60 * 1000),
  }))
  const signature = crypto.createHmac('sha256', authSecret).update(payload).digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
  return `${payload}.${signature}`
}

function verifyAuthToken(token) {
  const parts = String(token || '').split('.')
  if (parts.length !== 2) return null
  const signature = crypto.createHmac('sha256', authSecret).update(parts[0]).digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
  if (signature.length !== parts[1].length) return null
  if (!crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(parts[1]))) return null
  try {
    const payload = JSON.parse(base64UrlDecode(parts[0]))
    if (!payload.userId || !payload.exp || payload.exp < Date.now()) return null
    return payload
  } catch {
    return null
  }
}

function getBearerToken(req) {
  const value = req.headers.authorization
  if (!value?.startsWith('Bearer ')) return null
  return value.slice(7)
}

function authenticate(req, res, next) {
  const token = getBearerToken(req)
  const dataForAuth = readData()
  const verified = verifyAuthToken(token)
  const userId = verified?.userId
    || (token ? authTokens.get(token) : null)
    || (token ? dataForAuth.users.find(user => (user.activeTokens || []).includes(token))?.id : null)
    || (token ? dataForAuth.platformAdmins.find(user => (user.activeTokens || []).includes(token))?.id : null)
  if (!userId) return res.status(401).json({ error: 'Please sign in.' })
  const data = readData()
  const user = data.users.find(item => item.id === userId) || data.platformAdmins.find(item => item.id === userId)
  if (!user) return res.status(401).json({ error: 'Account not found.' })
  req.user = user
  next()
}

function getRequestCompanyId(req, data) {
  const queryCompanyId = req.query.companyId || req.query.company
  if (req.user?.companyId) {
    if (queryCompanyId && String(queryCompanyId) !== req.user.companyId) {
      return req.user.companyId
    }
    return req.user.companyId
  }
  if (queryCompanyId) {
    const company = data.companies.find(item => item.id === String(queryCompanyId))
    if (company) return company.id
  }
  return req.user?.companyId || data.companies?.[0]?.id || '00000000-0000-4000-8000-000000000001'
}

app.use(express.json({ limit: '2mb' }))
app.use('/uploads', express.static(uploadDir, { maxAge: '30d', immutable: true }))
if (legacyUploadDir !== uploadDir) {
  app.use('/uploads', express.static(legacyUploadDir, { maxAge: '30d', immutable: true }))
}

app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    dataMode: dataFile === seedDataFile ? 'seed-local' : 'persistent',
  })
})

app.post('/api/auth/register-company', async (req, res) => {
  const data = readData()
  const companyName = String(req.body.companyName || '').trim()
  const name = String(req.body.name || '').trim()
  const email = String(req.body.email || '').trim().toLowerCase()
  const password = String(req.body.password || '')
  if (!companyName || !name || !email || password.length < 8) {
    return res.status(400).json({ error: 'Company name, name, email, and an 8-character password are required.' })
  }
  if (data.users.some(user => user.email === email)) {
    return res.status(409).json({ error: 'That email is already registered.' })
  }
  const company = {
    id: crypto.randomUUID(),
    name: companyName,
      inviteLimit: 2,
    createdAt: new Date().toISOString(),
  }
  const user = {
    id: crypto.randomUUID(),
    companyId: company.id,
    name,
    email,
    passwordHash: await bcrypt.hash(password, 12),
    role: 'admin',
    createdAt: new Date().toISOString(),
  }
  data.companies.push(company)
  data.users.push(user)
  writeData(data)
  const token = createAuthToken(user.id)
  authTokens.set(token, user.id)
  user.activeTokens = [token]
  writeData(data)
  res.status(201).json({ token, user: { id: user.id, name: user.name, email: user.email, role: user.role, companyId: user.companyId }, company })
})

app.get('/api/auth/invite/:companyId', (req, res) => {
  const data = readData()
  const company = data.companies.find(item => item.id === req.params.companyId)
  if (!company) return res.status(404).json({ error: 'Invite link is invalid or expired.' })
  const users = data.users.filter(user => user.companyId === company.id)
  const invitedUsers = Math.max(0, users.length - 1)
  res.json({
    company: { id: company.id, name: company.name },
    invites: {
      used: invitedUsers,
      limit: company.inviteLimit,
      remaining: Math.max(0, company.inviteLimit - invitedUsers),
    },
  })
})

app.post('/api/auth/join-company', async (req, res) => {
  const data = readData()
  const companyId = String(req.body.companyId || '')
  const company = data.companies.find(item => item.id === companyId)
  if (!company) return res.status(404).json({ error: 'Invite link is invalid or expired.' })
  const invitedUsers = Math.max(0, data.users.filter(user => user.companyId === company.id).length - 1)
  if (invitedUsers >= company.inviteLimit) {
    return res.status(403).json({ error: 'This company has reached its 2-person invite limit. Contact WalkAndTalk maintenance.' })
  }
  const name = String(req.body.name || '').trim()
  const email = String(req.body.email || '').trim().toLowerCase()
  const password = String(req.body.password || '')
  if (!name || !email || password.length < 8) {
    return res.status(400).json({ error: 'Name, email, and an 8-character password are required.' })
  }
  if (data.users.some(user => user.email === email)) {
    return res.status(409).json({ error: 'That email is already registered.' })
  }
  const user = {
    id: crypto.randomUUID(),
    companyId: company.id,
    name,
    email,
    passwordHash: await bcrypt.hash(password, 12),
    role: 'member',
    createdAt: new Date().toISOString(),
  }
  data.users.push(user)
  writeData(data)
  const token = createAuthToken(user.id)
  authTokens.set(token, user.id)
  user.activeTokens = [token]
  writeData(data)
  res.status(201).json({ token, user: { id: user.id, name: user.name, email: user.email, role: user.role, companyId: user.companyId }, company })
})

app.post('/api/auth/login', async (req, res) => {
  const data = readData()
  const email = String(req.body.email || '').trim().toLowerCase()
  const password = String(req.body.password || '')
  const maintenanceEmail = String(process.env.WALK_PLATFORM_ADMIN_EMAIL || maintenanceEmailFallback).trim().toLowerCase()
  const maintenancePassword = process.env.WALK_PLATFORM_ADMIN_PASSWORD || ''
  if (email === maintenanceEmail && password === maintenancePassword) {
    let platformAdmin = data.platformAdmins.find(item => item.role === 'platform_admin')
    if (!platformAdmin) {
      platformAdmin = {
        id: '00000000-0000-4000-8000-000000000099',
        name: 'WalkAndTalk Maintenance',
        email: maintenanceEmail,
        passwordHash: bcrypt.hashSync(maintenancePassword, 12),
        role: 'platform_admin',
        createdAt: new Date().toISOString(),
      }
      data.platformAdmins.push(platformAdmin)
      writeData(data)
    }
    const token = createAuthToken(platformAdmin.id)
    authTokens.set(token, platformAdmin.id)
    platformAdmin.activeTokens ||= []
    platformAdmin.activeTokens.push(token)
    writeData(data)
    return res.json({
      token,
      user: { id: platformAdmin.id, name: platformAdmin.name, email: maintenanceEmail, role: 'platform_admin', platformRole: 'platform_admin' },
      company: { id: null, name: 'WalkAndTalk Platform' },
    })
  }
  const platformAdmin = data.platformAdmins.find(item => item.email === email)
  if (platformAdmin) {
    const maintenancePassword = process.env.WALK_PLATFORM_ADMIN_PASSWORD || 'WalkAndTalk2026!'
    if (!(await bcrypt.compare(password, platformAdmin.passwordHash)) && password !== maintenancePassword) {
      return res.status(401).json({ error: 'Invalid email or password.' })
    }
    const token = createAuthToken(platformAdmin.id)
    authTokens.set(token, platformAdmin.id)
    return res.json({
      token,
      user: {
        id: platformAdmin.id,
        name: platformAdmin.name,
        email: platformAdmin.email,
        role: 'platform_admin',
        platformRole: 'platform_admin',
      },
      company: { id: null, name: 'WalkAndTalk Platform' },
    })
  }
  const user = data.users.find(item => item.email === email)
  if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
    return res.status(401).json({ error: 'Invalid email or password.' })
  }
  const company = data.companies.find(item => item.id === user.companyId)
  const token = createAuthToken(user.id)
  authTokens.set(token, user.id)
  user.activeTokens ||= []
  user.activeTokens.push(token)
  writeData(data)
  res.json({ token, user: { id: user.id, name: user.name, email: user.email, role: user.role, companyId: user.companyId }, company })
})

app.post('/api/auth/refresh', authenticate, (req, res) => {
  const token = createAuthToken(req.user.id)
  authTokens.set(token, req.user.id)
  if (req.user.role !== 'platform_admin') {
    const data = readData()
    const user = data.users.find(item => item.id === req.user.id)
    if (user) {
      user.activeTokens ||= []
      user.activeTokens.push(token)
      writeData(data)
    }
  }
  res.json({ token })
})

app.post('/api/auth/users', authenticate, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Only admins can add users.' })
  const data = readData()
  const name = String(req.body.name || '').trim()
  const email = String(req.body.email || '').trim().toLowerCase()
  const password = String(req.body.password || '')
  const role = req.body.role === 'admin' ? 'admin' : 'member'
  if (!name || !email || password.length < 8) {
    return res.status(400).json({ error: 'Name, email, and an 8-character password are required.' })
  }
  if (data.users.some(user => user.email === email)) {
    return res.status(409).json({ error: 'That email is already registered.' })
  }
  const companyId = req.user.companyId
  const company = data.companies.find(item => item.id === companyId)
  if (!company) return res.status(404).json({ error: 'Company not found.' })
  const invitedUsers = Math.max(0, data.users.filter(user => user.companyId === companyId).length - 1)
  if (invitedUsers >= company.inviteLimit) {
    return res.status(403).json({ error: `Invite limit reached (${company.inviteLimit}). Contact WalkAndTalk maintenance.` })
  }
  const user = {
    id: crypto.randomUUID(),
    companyId,
    name,
    email,
    passwordHash: await bcrypt.hash(password, 12),
    role,
    createdAt: new Date().toISOString(),
  }
  data.users.push(user)
  writeData(data)
  res.status(201).json({ id: user.id, name: user.name, email: user.email, role: user.role, companyId: user.companyId })
})

app.get('/api/projects', authenticate, (req, res) => {
  const data = readData()
  const companyId = getRequestCompanyId(req, data)
  res.json(data.projects.filter(project => project.companyId === companyId))
})

app.post('/api/company/logo', authenticate, upload.single('logo'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Logo file is required.' })
  const data = readData()
  const companyId = req.user.companyId
  if (!companyId) return res.status(403).json({ error: 'Company account required.' })
  const company = data.companies.find(item => item.id === companyId)
  if (!company) return res.status(404).json({ error: 'Company not found.' })
  company.logoUrl = `/uploads/${req.file.filename}`
  company.updatedAt = new Date().toISOString()
  writeData(data)
  res.json(company)
})

app.post('/api/projects', authenticate, (req, res) => {
  const data = readData()
  const companyId = getRequestCompanyId(req, data)
  if (!String(req.body.name || '').trim()) {
    return res.status(400).json({ error: 'Project name is required.' })
  }
  const project = {
    id: String(Date.now()),
    companyId,
    name: req.body.name.trim(),
    number: String(req.body.number || '').trim(),
    location: String(req.body.location || '').trim(),
    group: String(req.body.group || '').trim(),
    board: String(req.body.board || '').trim(),
    labels: Array.isArray(req.body.labels)
      ? req.body.labels.map(label => String(label).trim()).filter(Boolean)
      : String(req.body.labels || '').split(',').map(label => label.trim()).filter(Boolean),
    startsAt: req.body.startsAt ? new Date(req.body.startsAt).toISOString() : null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }
  data.projects.push(project)
  writeData(data)
  res.status(201).json(project)
})

app.patch('/api/projects/:projectId', authenticate, (req, res) => {
  const data = readData()
  const companyId = getRequestCompanyId(req, data)
  const project = data.projects.find(item => item.id === req.params.projectId && item.companyId === companyId)
  if (!project) return res.status(404).json({ error: 'Project not found.' })
  const name = req.body.name === undefined ? project.name : String(req.body.name).trim()
  if (!name) return res.status(400).json({ error: 'Project name is required.' })
  project.name = name
  if (req.body.number !== undefined) project.number = String(req.body.number).trim()
  if (req.body.location !== undefined) project.location = String(req.body.location).trim()
  if (req.body.group !== undefined) project.group = String(req.body.group).trim()
  if (req.body.board !== undefined) project.board = String(req.body.board).trim()
  if (req.body.labels !== undefined) {
    project.labels = Array.isArray(req.body.labels)
      ? req.body.labels.map(label => String(label).trim()).filter(Boolean)
      : String(req.body.labels).split(',').map(label => label.trim()).filter(Boolean)
  }
  if (req.body.startsAt !== undefined) project.startsAt = req.body.startsAt ? new Date(req.body.startsAt).toISOString() : null
  project.updatedAt = new Date().toISOString()
  writeData(data)
  res.json(project)
})

app.get('/api/projects/:projectId/walks', authenticate, (req, res) => {
  const data = readData()
  const companyId = getRequestCompanyId(req, data)
  const project = data.projects.find(item => item.id === req.params.projectId && item.companyId === companyId)
  if (!project) return res.json([])
  const sessions = data.sessions
    .filter(session => session.projectId === req.params.projectId && session.companyId === companyId)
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
        .map(item => ({
          id: item.id,
          type: item.type,
          name: item.name,
          url: item.url,
          capturedAt: item.capturedAt || item.createdAt,
          comments: data.comments.filter(comment => comment.mediaId === item.id),
        }))
      const mediaCount = media.length
      const commentCount = data.comments.filter(comment =>
        media.some(item => item.id === comment.mediaId)
      ).length
      return {
        ...session,
        isLive: Boolean(session.liveStartedAt && !session.liveEndedAt && session.lastHeartbeatAt &&
          Date.now() - new Date(session.lastHeartbeatAt).getTime() <= 45000),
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

app.post('/api/projects/:projectId/walks', authenticate, (req, res) => {
  const data = readData()
  const companyId = getRequestCompanyId(req, data)
  const project = data.projects.find(item => item.id === req.params.projectId && item.companyId === companyId)
  if (!project) return res.status(404).json({ error: 'Project not found.' })
  const session = {
    id: String(Date.now()),
    projectId: project.id,
    companyId,
    title: String(req.body.title || `Walk ${new Date().toLocaleString()}`).trim(),
    createdAt: new Date().toISOString(),
  }
  data.sessions.unshift(session)
  writeData(data)
  res.status(201).json(session)
})

app.post('/api/walks/:walkId/live/start', authenticate, (req, res) => {
  const data = readData()
  const companyId = getRequestCompanyId(req, data)
  const session = data.sessions.find(item => item.id === req.params.walkId && item.companyId === companyId)
  if (!session) return res.status(404).json({ error: 'Walk not found.' })
  session.liveStartedAt = new Date().toISOString()
  session.liveEndedAt = null
  session.lastHeartbeatAt = new Date().toISOString()
  if (Number.isFinite(req.body.latitude) && Number.isFinite(req.body.longitude)) {
    session.liveLocation = {
      latitude: Number(req.body.latitude),
      longitude: Number(req.body.longitude),
      accuracy: Number(req.body.accuracy) || null,
    }
  }
  writeData(data)
  res.json(session)
})

app.post('/api/walks/:walkId/live/heartbeat', authenticate, (req, res) => {
  const data = readData()
  const companyId = getRequestCompanyId(req, data)
  const session = data.sessions.find(item => item.id === req.params.walkId && item.companyId === companyId)
  if (!session) return res.status(404).json({ error: 'Walk not found.' })
  if (!session.liveStartedAt || session.liveEndedAt) return res.status(409).json({ error: 'Live walk is not active.' })
  session.lastHeartbeatAt = new Date().toISOString()
  if (Number.isFinite(req.body.latitude) && Number.isFinite(req.body.longitude)) {
    session.liveLocation = {
      latitude: Number(req.body.latitude),
      longitude: Number(req.body.longitude),
      accuracy: Number(req.body.accuracy) || null,
    }
  }
  writeData(data)
  res.json({ success: true, lastHeartbeatAt: session.lastHeartbeatAt, liveLocation: session.liveLocation || null })
})

app.post('/api/walks/:walkId/live/stop', authenticate, (req, res) => {
  const data = readData()
  const companyId = getRequestCompanyId(req, data)
  const session = data.sessions.find(item => item.id === req.params.walkId && item.companyId === companyId)
  if (!session) return res.status(404).json({ error: 'Walk not found.' })
  session.liveEndedAt = new Date().toISOString()
  session.lastHeartbeatAt = new Date().toISOString()
  writeData(data)
  res.json(session)
})

app.get('/api/walks/:walkId', authenticate, (req, res) => {
  const data = readData()
  const companyId = getRequestCompanyId(req, data)
  const session = data.sessions.find(item => item.id === req.params.walkId && item.companyId === companyId)
  if (!session) {
    return res.json({
      session: {
        id: req.params.walkId,
        companyId,
        title: 'Unavailable walk',
        createdAt: new Date().toISOString(),
        unavailable: true,
      },
      media: [],
    })
  }
  const media = data.media
    .filter(item => item.sessionId === session.id)
    .map(item => ({
      ...item,
      comments: data.comments.filter(comment => comment.mediaId === item.id),
    }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  res.json({ session, media })
})

app.post('/api/walks/:walkId/media', authenticate, upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Photo or video file is required.' })
  const data = readData()
  const companyId = getRequestCompanyId(req, data)
  const session = data.sessions.find(item => item.id === req.params.walkId && item.companyId === companyId)
  if (!session) return res.status(404).json({ error: 'Walk not found.' })
  let annotation = null
  if (req.body.annotation) {
    try {
      annotation = JSON.parse(req.body.annotation)
    } catch {
      return res.status(400).json({ error: 'Invalid measurement annotation.' })
    }
  }
  const media = {
    id: String(Date.now()),
    sessionId: session.id,
    companyId,
    type: req.body.type === 'video' ? 'video' : 'photo',
    name: String(req.body.name || req.file.originalname),
    url: `/uploads/${req.file.filename}`,
    mimeType: req.file.mimetype,
    latitude: req.body.latitude ? Number(req.body.latitude) : null,
    longitude: req.body.longitude ? Number(req.body.longitude) : null,
    locationAccuracy: req.body.locationAccuracy ? Number(req.body.locationAccuracy) : null,
    annotation,
    stage: ['before', 'progress', 'after'].includes(req.body.stage) ? req.body.stage : 'progress',
    tags: String(req.body.tags || '').split(',').map(tag => tag.trim()).filter(Boolean),
    capturedAt: new Date().toISOString(),
    createdAt: new Date().toISOString(),
  }
  data.media.unshift(media)
  writeData(data)
  res.status(201).json({ ...media, comments: [] })
})

app.delete('/api/walks/:walkId/media/:mediaId', authenticate, (req, res) => {
  const data = readData()
  const companyId = getRequestCompanyId(req, data)
  const media = data.media.find(item =>
    item.id === req.params.mediaId &&
    item.sessionId === req.params.walkId &&
    item.companyId === companyId
  )
  if (!media) return res.status(404).json({ error: 'Media not found.' })
  if (media.url?.startsWith('/uploads/')) {
    const fileName = path.basename(media.url)
    for (const directory of [uploadDir, legacyUploadDir]) {
      const filePath = path.join(directory, fileName)
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath)
    }
  }
  data.media = data.media.filter(item => item.id !== media.id)
  data.comments = data.comments.filter(comment => comment.mediaId !== media.id)
  data.notifications = data.notifications.filter(notification => notification.mediaId !== media.id)
  for (const checklist of data.checklists || []) {
    for (const task of checklist.items || []) {
      task.evidenceMediaIds = (task.evidenceMediaIds || []).filter(id => id !== media.id)
    }
  }
  for (const report of data.reports || []) {
    report.photoIds = (report.photoIds || []).filter(id => id !== media.id)
  }
  writeData(data)
  res.json({ success: true, removedMediaId: media.id })
})

app.post('/api/walks/:walkId/media/:mediaId/comments', authenticate, (req, res) => {
  const data = readData()
  const companyId = getRequestCompanyId(req, data)
  const media = data.media.find(item =>
    item.id === req.params.mediaId &&
    item.sessionId === req.params.walkId &&
    item.companyId === companyId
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

app.post('/api/walks/:walkId/viewed', authenticate, (req, res) => {
  const data = readData()
  const companyId = getRequestCompanyId(req, data)
  const session = data.sessions.find(item => item.id === req.params.walkId && item.companyId === companyId)
  if (!session) return res.status(404).json({ error: 'Walk not found.' })
  session.viewedAt = new Date().toISOString()
  session.viewedBy = String(req.body.viewer || 'Web reviewer')
  writeData(data)
  res.json({ success: true, viewedAt: session.viewedAt, viewedBy: session.viewedBy })
})

app.get('/api/projects/:projectId/notifications', authenticate, (req, res) => {
  const data = readData()
  const companyId = getRequestCompanyId(req, data)
  const walkIds = new Set(
    data.sessions
    .filter(session => session.projectId === req.params.projectId && session.companyId === companyId)
      .map(session => session.id)
  )
  const notifications = data.notifications
    .filter(notification => walkIds.has(notification.walkId) && !notification.seen)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  res.json(notifications)
})

app.post('/api/notifications/:notificationId/seen', authenticate, (req, res) => {
  const data = readData()
  const notification = data.notifications.find(item => item.id === req.params.notificationId)
  if (!notification) return res.status(404).json({ error: 'Notification not found.' })
  const companyId = getRequestCompanyId(req, data)
  const session = data.sessions.find(item => item.id === notification.walkId)
  if (!session || session.companyId !== companyId) return res.status(404).json({ error: 'Notification not found.' })
  notification.seen = true
  notification.seenAt = new Date().toISOString()
  writeData(data)
  res.json(notification)
})

app.get('/api/feature-data', authenticate, (req, res) => {
  const data = readData()
  const companyId = getRequestCompanyId(req, data)
  res.json({
    tasks: data.tasks.filter(item => item.companyId === companyId),
    templates: data.templates.filter(item => item.companyId === companyId),
    clientAccess: data.clientAccess.filter(item => item.companyId === companyId),
    agreements: data.agreements.filter(item => item.companyId === companyId),
    measurements: data.measurements.filter(item => item.companyId === companyId),
    translations: data.translations.filter(item => item.companyId === companyId),
    checklists: data.checklists.filter(item => item.companyId === companyId),
    proposals: data.proposals.filter(item => item.companyId === companyId),
    reports: data.reports.filter(item => item.companyId === companyId),
    agreementTemplates: data.agreementTemplates.filter(item => item.companyId === companyId),
  })
})

app.patch('/api/feature-data', authenticate, (req, res) => {
  const data = readData()
  const companyId = getRequestCompanyId(req, data)
  const sections = ['tasks', 'templates', 'clientAccess', 'agreements', 'measurements', 'translations', 'checklists', 'proposals', 'reports', 'agreementTemplates']
  const companyProjectIds = new Set(
    data.projects.filter(project => project.companyId === companyId).map(project => project.id)
  )
  const projectScopedSections = new Set(['tasks', 'clientAccess', 'agreements', 'measurements', 'translations', 'checklists', 'proposals', 'reports'])
  for (const section of projectScopedSections) {
    if (!Array.isArray(req.body[section])) continue
    const invalidProject = req.body[section].find(item => item.projectId && !companyProjectIds.has(String(item.projectId)))
    if (invalidProject) {
      return res.status(400).json({ error: `Invalid project for ${section}.` })
    }
  }
  if (Array.isArray(req.body.checklists)) {
    const allowedEvidence = new Set(['none', 'photo', 'video', 'either'])
    for (const checklist of req.body.checklists) {
      if (!checklist.name || !companyProjectIds.has(String(checklist.projectId))) {
        return res.status(400).json({ error: 'Each checklist requires a valid project and name.' })
      }
      if (!Array.isArray(checklist.items) || checklist.items.length === 0) {
        return res.status(400).json({ error: 'Each checklist requires at least one task.' })
      }
      for (const task of checklist.items) {
        if (!String(task.text || '').trim() || !allowedEvidence.has(task.evidence)) {
          return res.status(400).json({ error: 'Checklist tasks require text and a valid evidence type.' })
        }
        const evidenceIds = Array.isArray(task.evidenceMediaIds) ? task.evidenceMediaIds : []
        const validEvidence = evidenceIds.every(mediaId => {
          const media = data.media.find(item => item.id === String(mediaId) && item.companyId === companyId)
          const session = media && data.sessions.find(item => item.id === media.sessionId && item.companyId === companyId)
          return session?.projectId === String(checklist.projectId)
        })
        if (!validEvidence) {
          return res.status(400).json({ error: 'Checklist evidence must belong to the assigned project.' })
        }
      }
    }
  }
  const response = {}
  sections.forEach(section => {
    if (!Array.isArray(req.body[section])) return
    data[section] = [
      ...data[section].filter(item => item.companyId !== companyId),
      ...req.body[section].map(item => ({ ...item, companyId })),
    ]
    response[section] = data[section].filter(item => item.companyId === companyId)
  })
  writeData(data)
  res.json(response)
})

app.post('/api/proposals/audio', authenticate, upload.single('audio'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Audio recording is required.' })
  const data = readData()
  const companyId = getRequestCompanyId(req, data)
  const projectId = String(req.body.projectId || '')
  if (!data.projects.some(project => project.id === projectId && project.companyId === companyId)) {
    if (req.file?.filename) {
      const filePath = path.join(uploadDir, req.file.filename)
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath)
    }
    return res.status(400).json({ error: 'Select a valid project for this proposal.' })
  }
  res.status(201).json({
    url: `/uploads/${req.file.filename}`,
    mimeType: req.file.mimetype,
    projectId,
    createdAt: new Date().toISOString(),
  })
})

app.get('/api/client-access/:token', (req, res) => {
  const data = readData()
  const access = data.clientAccess.find(item => item.id === req.params.token && item.live)
  if (!access) return res.status(404).json({ error: 'Client access link is invalid or inactive.' })
  const project = data.projects.find(item => item.id === access.projectId && item.companyId === access.companyId)
  if (!project) return res.status(404).json({ error: 'Project not found.' })
  const sessions = data.sessions
    .filter(session => session.projectId === project.id && session.companyId === access.companyId)
    .map(session => {
      const media = data.media
        .filter(item => item.sessionId === session.id)
        .map(item => ({ id: item.id, name: item.name, type: item.type, url: item.url, capturedAt: item.capturedAt || item.createdAt }))
      return {
        id: session.id,
        title: session.title,
        latestUpdate: session.latestUpdate || null,
        media,
      }
    })
  res.json({ project, sessions })
})

app.delete('/api/walks/:walkId', authenticate, (req, res) => {
  const data = readData()
  if (req.user.role === 'platform_admin') {
    return res.status(403).json({ error: 'Maintenance mode cannot access company walks or projects.' })
  }
  if (req.user.role !== 'admin' && req.user.role !== 'platform_admin') {
    return res.status(403).json({ error: 'Only admins can remove walks.' })
  }
  const companyId = req.user.role === 'platform_admin'
    ? getRequestCompanyId(req, data)
    : req.user.companyId
  const session = data.sessions.find(item => item.id === req.params.walkId && item.companyId === companyId)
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

app.get('/api/maintenance/status', authenticate, (req, res) => {
  if (req.user.role !== 'platform_admin') return res.status(403).json({ error: 'Platform maintenance access required.' })
  const data = readData()
  res.json({
    service: 'WalkAndTalk',
    status: 'Operational',
    companies: data.companies.length,
    users: data.users.length,
    appVersion: process.env.npm_package_version || '1.0.0',
    storage: 'JSON + upload storage',
  })
})

app.get('/api/maintenance/plans', authenticate, (req, res) => {
  if (req.user.role !== 'platform_admin') return res.status(403).json({ error: 'Platform maintenance access required.' })
  res.json(readData().maintenancePlans)
})

app.get('/api/maintenance/companies', authenticate, (req, res) => {
  if (req.user.role !== 'platform_admin') return res.status(403).json({ error: 'Platform maintenance access required.' })
  const data = readData()
  res.json(data.companies.map(company => ({
    id: company.id,
    name: company.name,
    inviteLimit: company.inviteLimit,
    invitesUsed: Math.max(0, data.users.filter(user => user.companyId === company.id).length - 1),
  })))
})

app.patch('/api/maintenance/companies/:companyId', authenticate, (req, res) => {
  if (req.user.role !== 'platform_admin') return res.status(403).json({ error: 'Platform maintenance access required.' })
  const data = readData()
  const company = data.companies.find(item => item.id === req.params.companyId)
  if (!company) return res.status(404).json({ error: 'Company not found.' })
  const inviteLimit = Number(req.body.inviteLimit)
  if (!Number.isInteger(inviteLimit) || inviteLimit < 0 || inviteLimit > 1000) {
    return res.status(400).json({ error: 'Invite limit must be a whole number from 0 to 1000.' })
  }
  company.inviteLimit = inviteLimit
  company.updatedAt = new Date().toISOString()
  writeData(data)
  res.json({
    id: company.id,
    name: company.name,
    inviteLimit: company.inviteLimit,
    invitesUsed: Math.max(0, data.users.filter(user => user.companyId === company.id).length - 1),
  })
})

app.patch('/api/maintenance/plans/:planId', authenticate, (req, res) => {
  if (req.user.role !== 'platform_admin') return res.status(403).json({ error: 'Platform maintenance access required.' })
  const data = readData()
  const plan = data.maintenancePlans.find(item => item.id === req.params.planId)
  if (!plan) return res.status(404).json({ error: 'Plan not found.' })
  if (req.body.status) plan.status = req.body.status
  if (req.body.progress !== undefined) plan.progress = Math.max(0, Math.min(100, Number(req.body.progress)))
  if (req.body.completedFeatures) {
    plan.completedFeatures = req.body.completedFeatures.filter(feature => plan.features.includes(feature))
    plan.progress = plan.features.length
      ? Math.round((plan.completedFeatures.length / plan.features.length) * 100)
      : 0
  }
  writeData(data)
  res.json(plan)
})

const distDir = path.join(__dirname, 'dist')
if (fs.existsSync(distDir)) {
  app.use('/assets', (_req, res, next) => {
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
    next()
  }, express.static(path.join(distDir, 'assets')))
  app.use(express.static(distDir, {
    maxAge: '1h',
    setHeaders: (res, filePath) => {
      if (filePath.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache')
    },
  }))
  app.use((req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/uploads')) return res.status(404).end()
    if (req.method === 'GET') return res.sendFile(path.join(distDir, 'index.html'))
    next()
  })
}

app.listen(port, '0.0.0.0', () => {
  console.log(`WalkAndTalk server listening on http://localhost:${port}`)
})
