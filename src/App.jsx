import { useEffect, useMemo, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import './App.css'

function openOfflineDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('walk-and-talk-offline', 1)
    request.onupgradeneeded = () => {
      const database = request.result
      if (!database.objectStoreNames.contains('captures')) {
        database.createObjectStore('captures', { keyPath: 'id' })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function saveOfflineCapture(capture) {
  const database = await openOfflineDatabase()
  await new Promise((resolve, reject) => {
    const transaction = database.transaction('captures', 'readwrite')
    transaction.objectStore('captures').put(capture)
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error)
  })
  database.close()
}

async function getOfflineCaptures() {
  const database = await openOfflineDatabase()
  const captures = await new Promise((resolve, reject) => {
    const transaction = database.transaction('captures', 'readonly')
    const request = transaction.objectStore('captures').getAll()
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  database.close()
  return captures
}

async function deleteOfflineCapture(id) {
  const database = await openOfflineDatabase()
  await new Promise((resolve, reject) => {
    const transaction = database.transaction('captures', 'readwrite')
    transaction.objectStore('captures').delete(id)
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error)
  })
  database.close()
}

function formatRecordedDate(dateValue) {
  const date = dateValue ? new Date(dateValue) : new Date()
  const month = new Intl.DateTimeFormat('en-US', { month: 'long' }).format(date)
  const day = String(date.getDate()).padStart(2, '0')
  const year = date.getFullYear()
  return `${month} ${day} ${year}`
}

function formatCaptureHour(dateValue) {
  const date = dateValue ? new Date(dateValue) : new Date()
  return new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  }).format(date)
}

function getCurrentLocation() {
  return new Promise(resolve => {
    if (!navigator.geolocation) {
      resolve(null)
      return
    }
    navigator.geolocation.getCurrentPosition(
      position => resolve({
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        accuracy: position.coords.accuracy,
      }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 },
    )
  })
}

function formatLocation(item) {
  if (item.latitude == null || item.longitude == null) return 'Location not recorded'
  return `${Number(item.latitude).toFixed(6)}, ${Number(item.longitude).toFixed(6)}`
}

function SatelliteProjectMap({ locations }) {
  const mapElementRef = useRef(null)

  useEffect(() => {
    if (!mapElementRef.current || locations.length === 0) return undefined

    const map = L.map(mapElementRef.current, {
      zoomControl: true,
      attributionControl: true,
    })

    L.tileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      {
        attribution: 'Tiles © Esri',
        maxZoom: 19,
      },
    ).addTo(map)

    const bounds = []
    locations.forEach(location => {
      const point = [location.latitude, location.longitude]
      bounds.push(point)
      L.circleMarker(point, {
        radius: 8,
        color: '#ffffff',
        weight: 2,
        fillColor: '#f59e0b',
        fillOpacity: 1,
      })
        .bindPopup(`<strong>${location.sessionTitle || 'Walk capture'}</strong><br>${location.name || 'Capture'}<br>${formatRecordedDate(location.capturedAt)}`)
        .addTo(map)
    })

    if (bounds.length === 1) {
      map.setView(bounds[0], 18)
    } else {
      map.fitBounds(bounds, { padding: [40, 40], maxZoom: 18 })
    }

    return () => map.remove()
  }, [locations])

  return <div ref={mapElementRef} className="location-map satellite-map" />
}

function enterFullscreen(element) {
  if (!element) return
  if (typeof element.requestFullscreen === 'function') {
    element.requestFullscreen().catch(() => {})
  } else if (typeof element.webkitEnterFullscreen === 'function') {
    element.webkitEnterFullscreen()
  }
}

function retryMediaLoad(event) {
  const image = event.currentTarget
  const retries = Number(image.dataset.retries || 0)
  if (retries >= 2) return
  image.dataset.retries = String(retries + 1)
  const baseUrl = image.dataset.originalSrc || image.src.split('?')[0]
  image.dataset.originalSrc = baseUrl
  window.setTimeout(() => {
    image.src = `${baseUrl}?retry=${Date.now()}`
  }, 700 * (retries + 1))
}

export default function App() {
  const videoRef = useRef(null)
  const streamRef = useRef(null)
  const recorderRef = useRef(null)
  const chunksRef = useRef([])
  const pendingCaptureSessionRef = useRef(null)

  const [projects, setProjects] = useState([])
  const [projectId, setProjectId] = useState('')
  const [sessions, setSessions] = useState([])
  const [sessionId, setSessionId] = useState('')
  const [captures, setCaptures] = useState([])
  const [selectedCapture, setSelectedCapture] = useState(null)
  const [cameraOn, setCameraOn] = useState(false)
  const [recording, setRecording] = useState(false)
  const [liveSharing, setLiveSharing] = useState(false)
  const [liveSessionId, setLiveSessionId] = useState('')
  const [savingCapture, setSavingCapture] = useState(false)
  const [captureReview, setCaptureReview] = useState(null)
  const [measurementMode, setMeasurementMode] = useState(false)
  const [measurementCalibrationMode, setMeasurementCalibrationMode] = useState(false)
  const [measurementPoints, setMeasurementPoints] = useState([])
  const [calibrationPoints, setCalibrationPoints] = useState([])
  const [calibrationLength, setCalibrationLength] = useState('')
  const [measurementCalibration, setMeasurementCalibration] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('walk-measurement-calibration') || 'null')
    } catch {
      return null
    }
  })
  const [measurementUnit, setMeasurementUnit] = useState('ft')
  const [devicePitch, setDevicePitch] = useState(65)
  const [nightVision, setNightVision] = useState(false)
  const [torchOn, setTorchOn] = useState(false)
  const [torchSupported, setTorchSupported] = useState(false)
  const [lidarAvailable, setLidarAvailable] = useState(false)
  const [cameraFocusDistance, setCameraFocusDistance] = useState(1)
  const [comment, setComment] = useState('')
  const [marker, setMarker] = useState(null)
  const [error, setError] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [captureStatus, setCaptureStatus] = useState('')
  const [showProjectModal, setShowProjectModal] = useState(false)
  const [newProject, setNewProject] = useState({ name: '', number: '', location: '', group: '', board: '', labels: '', startsAt: '' })
  const [captureStage, setCaptureStage] = useState('progress')
  const [captureTags, setCaptureTags] = useState('')
  const companyLogoInputRef = useRef(null)
  const [editingProjectId, setEditingProjectId] = useState('')
  const [installPrompt, setInstallPrompt] = useState(null)
  const [locationStatus, setLocationStatus] = useState('GPS location will be recorded with each capture')
  const [notifications, setNotifications] = useState([])
  const [showNotifications, setShowNotifications] = useState(false)
  const [showCommentDrawer, setShowCommentDrawer] = useState(true)
  const [pwaView, setPwaView] = useState('camera')
  const [pwaMenuOpen, setPwaMenuOpen] = useState(false)
  const [authToken, setAuthToken] = useState(() => {
    const savedToken = localStorage.getItem('walk-token') || ''
    if (!savedToken.includes('.')) {
      localStorage.removeItem('walk-token')
      localStorage.removeItem('walk-user')
      localStorage.removeItem('walk-company')
      return ''
    }
    return savedToken
  })
  const [authUser, setAuthUser] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('walk-user')) || null
    } catch {
      return null
    }
  })
  const [authCompany, setAuthCompany] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('walk-company')) || null
    } catch {
      return null
    }
  })
  const [authMode, setAuthMode] = useState('login')
  const [authForm, setAuthForm] = useState({ companyName: '', name: '', email: '', password: '' })
  const [companyInviteId, setCompanyInviteId] = useState(() => new URLSearchParams(window.location.search).get('company') || '')
  const [companyInviteName, setCompanyInviteName] = useState('')
  const [showUserModal, setShowUserModal] = useState(false)
  const [newUser, setNewUser] = useState({ name: '', email: '', password: '', role: 'member' })
  const [showFeatureHub, setShowFeatureHub] = useState(false)
  const [activeFeatureTool, setActiveFeatureTool] = useState('voice')
  const [showMaintenance, setShowMaintenance] = useState(false)
  const [maintenanceStatus, setMaintenanceStatus] = useState(null)
  const [maintenancePlans, setMaintenancePlans] = useState([])
  const [maintenanceCompanies, setMaintenanceCompanies] = useState([])
  const [proposalText, setProposalText] = useState(() => localStorage.getItem('walk-proposal') || '')
  const [proposals, setProposals] = useState([])
  const [reports, setReports] = useState([])
  const [showReportModal, setShowReportModal] = useState(false)
  const [reportDraft, setReportDraft] = useState({
    documentType: 'report',
    title: '',
    clientName: '',
    clientEmail: '',
    clientPhone: '',
    clientAddress: '',
    notes: '',
    taxPercent: 0,
    taxMode: 'automatic',
    manualTax: 0,
    manualTotal: 0,
    customFields: [{ id: 'report-field-1', label: '', value: '' }],
    lineItems: [{ id: 'report-item-1', description: '', quantity: 1, rate: 0 }],
    photoIds: [],
  })
  const [proposalRecording, setProposalRecording] = useState(false)
  const proposalRecorderRef = useRef(null)
  const proposalRecognitionRef = useRef(null)
  const proposalChunksRef = useRef([])
  const videoLimitRef = useRef(null)
  const reviewSwipeStartRef = useRef(null)
  const [proposalAudioUrl, setProposalAudioUrl] = useState('')
  const [featureTasks, setFeatureTasks] = useState([])
  const [featureTemplates, setFeatureTemplates] = useState([])
  const [showTemplateModal, setShowTemplateModal] = useState(false)
  const [templateDraft, setTemplateDraft] = useState({
    id: '',
    name: '',
    items: [{ id: 'template-task-1', text: '', evidence: 'none' }],
  })
  const [templateProjectIds, setTemplateProjectIds] = useState([])
  const [clientAccess, setClientAccess] = useState([])
  const [showClientShareModal, setShowClientShareModal] = useState(false)
  const [clientShareDraft, setClientShareDraft] = useState({ name: '', email: '' })
  const [agreements, setAgreements] = useState([])
  const [agreementTemplates, setAgreementTemplates] = useState([])
  const [showAgreementModal, setShowAgreementModal] = useState(false)
  const [agreementDraft, setAgreementDraft] = useState({
    title: '',
    projectId: '',
    clientName: '',
    clientEmail: '',
    clientPhone: '',
    clientAddress: '',
    companyName: '',
    companyEmail: '',
    companyPhone: '',
    companyAddress: '',
    terms: '',
    fields: [{ id: 'agreement-field-1', label: 'Scope', value: '' }],
    photoIds: [],
  })
  const [measurements, setMeasurements] = useState([])
  const [translations, setTranslations] = useState([])
  const [projectChecklists, setProjectChecklists] = useState([])
  const [showChecklistModal, setShowChecklistModal] = useState(false)
  const [checklistDraft, setChecklistDraft] = useState({
    name: '',
    projectId: '',
    items: [{ id: 'draft-task-1', text: '', evidence: 'none' }],
  })
  const [featureDraft, setFeatureDraft] = useState({ task: '', template: '', client: '', agreement: '', measurement: '', translation: '' })
  const [translationLanguage, setTranslationLanguage] = useState('English')
  const [clientAccessToken] = useState(() => new URLSearchParams(window.location.search).get('client') || '')
  const [clientAccessData, setClientAccessData] = useState(null)
  const [offlineQueue, setOfflineQueue] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('walk-offline-queue') || '[]')
    } catch {
      return []
    }
  })
  const [isOnline, setIsOnline] = useState(navigator.onLine)
  const [isInstalledApp, setIsInstalledApp] = useState(() =>
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: fullscreen)').matches ||
    window.navigator.standalone === true
  )
  const authHeaders = authToken ? { Authorization: `Bearer ${authToken}` } : {}
  const clearAuthSession = () => {
    streamRef.current?.getTracks().forEach(track => track.stop())
    streamRef.current = null
    setCameraOn(false)
    localStorage.removeItem('walk-token')
    localStorage.removeItem('walk-user')
    localStorage.removeItem('walk-company')
    setAuthToken('')
    setAuthUser(null)
    setAuthCompany(null)
    setProjects([])
    setProjectId('')
    setSessions([])
    setSessionId('')
    setCaptures([])
    setSelectedCapture(null)
    setIsLoading(false)
    setCompanyInviteId('')
    setAuthMode('login')
    const url = new URL(window.location.href)
    url.searchParams.delete('company')
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`)
  }
  useEffect(() => {
    if (!authToken) return undefined
    const refreshSession = async () => {
      try {
        const response = await fetch('/api/auth/refresh', {
          method: 'POST',
          headers: authHeaders,
        })
        if (response.status === 401 || response.status === 403) {
          clearAuthSession()
          return
        }
        const data = await response.json()
        if (data.token) {
          localStorage.setItem('walk-token', data.token)
        }
      } catch {
        // The next authenticated request will report connection or session status.
      }
    }
    refreshSession()
    const interval = window.setInterval(refreshSession, 15 * 60 * 1000)
    return () => window.clearInterval(interval)
  }, [authToken])
  useEffect(() => {
    if (!isLoading) return undefined
    const timeout = window.setTimeout(() => setIsLoading(false), 12 * 1000)
    return () => window.clearTimeout(timeout)
  }, [isLoading])
  useEffect(() => {
    if (!error) return undefined
    const timeout = window.setTimeout(() => setError(''), 6000)
    return () => window.clearTimeout(timeout)
  }, [error])
  useEffect(() => {
    const activeCompanyId = authUser?.companyId || authCompany?.id || companyInviteId
    if (!activeCompanyId) return
    setCompanyInviteId(activeCompanyId)
    const url = new URL(window.location.href)
    url.searchParams.set('company', activeCompanyId)
    window.history.replaceState({}, '', `${url.pathname}?${url.searchParams.toString()}${url.hash}`)
  }, [authUser?.companyId, authCompany?.id])
  useEffect(() => {
    if (!companyInviteId) return
    setAuthMode('join')
    fetch(`/api/auth/invite/${encodeURIComponent(companyInviteId)}`)
      .then(response => response.ok ? response.json() : Promise.reject(new Error('Invite is invalid')))
      .then(data => setCompanyInviteName(data.company.name))
      .catch(err => setError(err.message))
  }, [companyInviteId])

  const project = projects.find(item => item.id === projectId)
  const activeProjectChecklists = projectChecklists.filter(item => item.projectId === projectId)
  const activeLiveSession = sessions.find(session => session.isLive)
  const liveFollowerActive = !isInstalledApp && Boolean(activeLiveSession)
  const activeProjectTasks = featureTasks.filter(item => !item.projectId || item.projectId === projectId)
  const activeClientAccess = clientAccess.filter(item => !item.projectId || item.projectId === projectId)
  const activeProjectAgreements = agreements.filter(item => !item.projectId || item.projectId === projectId)
  const activeProjectMeasurements = measurements.filter(item => !item.projectId || item.projectId === projectId)
  const activeProjectTranslations = translations.filter(item => !item.projectId || item.projectId === projectId)
  const unitFactor = measurementUnit === 'ft' ? 3.28084 : measurementUnit === 'in' ? 39.3701 : measurementUnit === 'cm' ? 100 : 1
  const normalizedPointDistance = points => points.length === 2
    ? Math.hypot(points[1].x - points[0].x, points[1].y - points[0].y)
    : 0
  const calibratedMetersPerNormalizedUnit = measurementCalibration?.metersPerNormalizedUnit || 0
  const measuredDistance = normalizedPointDistance(measurementPoints) * calibratedMetersPerNormalizedUnit * unitFactor
  const videoCaptures = captures.filter(item => item.type === 'video')
  const photoCaptures = captures.filter(item => item.type === 'photo')
  const locationCaptures = useMemo(() => sessions.flatMap(session =>
    (session.mediaLocations || []).map(location => ({
      ...location,
      sessionId: session.id,
      sessionTitle: session.title,
    }))
  ), [sessions])
  const latestMedia = sessions
    .flatMap(session => (session.latestMedia || []).map(item => ({
      ...item,
      sessionId: session.id,
    })))
    .sort((a, b) => (b.capturedAt || '').localeCompare(a.capturedAt || ''))
    .slice(0, 6)
  const projectTimeline = sessions
    .flatMap(session => (session.latestMedia || []).map(item => ({
      ...item,
      sessionId: session.id,
      sessionTitle: session.title,
    })))
    .sort((a, b) => (a.capturedAt || '').localeCompare(b.capturedAt || ''))
  const knownProjectMediaById = new Map([
    ...captures,
    ...sessions.flatMap(session => session.latestMedia || []),
  ].map(item => [item.id, item]))
  const getTaskEvidenceMedia = item => item.evidenceMediaItems?.length
    ? item.evidenceMediaItems
    : (item.evidenceMediaIds || []).map(id => knownProjectMediaById.get(id)).filter(Boolean)
  const projectHasRecentUpdate = sessions.some(session => session.hasRecentUpdate)
  const latestProjectUpdate = sessions.reduce((latest, session) => {
    return session.latestUpdate && (!latest || session.latestUpdate > latest)
      ? session.latestUpdate
      : latest
  }, null)

  const locationMapUrl = (() => {
    if (locationCaptures.length === 0) return null
    const latitudes = locationCaptures.map(item => item.latitude)
    const longitudes = locationCaptures.map(item => item.longitude)
    const minLat = Math.min(...latitudes) - 0.01
    const maxLat = Math.max(...latitudes) + 0.01
    const minLon = Math.min(...longitudes) - 0.01
    const maxLon = Math.max(...longitudes) + 0.01
    const params = new URLSearchParams({
      bbox: `${minLon},${minLat},${maxLon},${maxLat}`,
      layer: 'mapnik',
    })
    locationCaptures.forEach(item => params.append('marker', `${item.latitude},${item.longitude}`))
    return `https://www.openstreetmap.org/export/embed.html?${params.toString()}`
  })()

  useEffect(() => {
    const loadProjects = async () => {
      if (!authToken) {
        setProjects([])
        setProjectId('')
        setIsLoading(false)
        return
      }
      try {
        const activeCompanyId = authUser?.companyId || authCompany?.id || companyInviteId
        const response = await fetch(`/api/projects${activeCompanyId ? `?company=${encodeURIComponent(activeCompanyId)}` : ''}`, { headers: authHeaders })
        if (response.status === 401) {
          clearAuthSession()
          setError('Session expired. Please sign in again.')
          return
        }
        if (!response.ok) return
        const loaded = await response.json()
        setProjects(loaded)
        setProjectId(current => loaded.some(project => project.id === current) ? current : (loaded[0]?.id || ''))
      } catch {
        setError('Could not load projects.')
      } finally {
        setIsLoading(false)
      }
    }
    loadProjects()
  }, [authToken])

  useEffect(() => {
    if (!projectId) {
      setSessions([])
      return undefined
    }
    let timer = null
    let stopped = false
    let delay = 5000
    const loadSessions = async () => {
      try {
        const companyId = companyInviteId || authUser?.companyId
        const response = await fetch(`/api/projects/${projectId}/walks${companyId ? `?company=${encodeURIComponent(companyId)}` : ''}`, { headers: authHeaders })
        if (response.status === 401) {
          clearAuthSession()
          setError('Session expired. Please sign in again.')
          return
        }
        if (response.ok) {
          const loaded = await response.json()
          delay = loaded.some(item => item.isLive) ? 5000 : 15000
          setSessions(loaded)
          setSessionId(current => current && loaded.some(item => item.id === current) ? current : '')
          const live = loaded.find(item => item.isLive)
          if (!isInstalledApp && live) {
            const liveCaptures = live.latestMedia || []
            setSessionId(live.id)
            setCaptures(liveCaptures)
            setSelectedCapture(current => liveCaptures[0] || current)
          }
        } else if ([502, 503, 504].includes(response.status)) {
          delay = Math.min(60000, delay * 2)
        }
      } catch {
        delay = Math.min(60000, delay * 2)
      } finally {
        if (!stopped && !isInstalledApp) timer = window.setTimeout(loadSessions, delay)
      }
    }
    loadSessions()
    return () => {
      stopped = true
      if (timer) window.clearTimeout(timer)
    }
  }, [projectId, authToken, isInstalledApp])

  useEffect(() => {
    if (!projectId) return undefined
    const loadNotifications = async () => {
      if (document.visibilityState === 'hidden' || activeLiveSession?.id) return
      try {
        const companyId = companyInviteId || authUser?.companyId
        const response = await fetch(`/api/projects/${projectId}/notifications${companyId ? `?company=${encodeURIComponent(companyId)}` : ''}`, { headers: authHeaders })
        if (response.status === 401) {
          clearAuthSession()
          setError('Session expired. Please sign in again.')
          return
        }
        if (response.ok) setNotifications(await response.json())
      } catch {
        // Notification polling will retry on the next interval.
      }
    }
    loadNotifications()
    const interval = window.setInterval(loadNotifications, 30000)
    return () => window.clearInterval(interval)
  }, [projectId, authToken, activeLiveSession?.id])

  useEffect(() => () => {
    streamRef.current?.getTracks().forEach(track => track.stop())
  }, [])

  useEffect(() => {
    const handleOrientation = event => {
      if (typeof event.beta === 'number') setDevicePitch(event.beta)
    }
    window.addEventListener('deviceorientation', handleOrientation)
    return () => window.removeEventListener('deviceorientation', handleOrientation)
  }, [])

  useEffect(() => {
    const handleInstallPrompt = event => {
      event.preventDefault()
      setInstallPrompt(event)
    }
    const handleAppInstalled = () => {
      setInstallPrompt(null)
      setIsInstalledApp(true)
    }
    window.addEventListener('beforeinstallprompt', handleInstallPrompt)
    window.addEventListener('appinstalled', handleAppInstalled)
    return () => {
      window.removeEventListener('beforeinstallprompt', handleInstallPrompt)
      window.removeEventListener('appinstalled', handleAppInstalled)
    }
  }, [])

  const refreshLocation = () => {
    if (!navigator.geolocation) {
      setLocationStatus('GPS unavailable in this browser')
      return
    }
    setLocationStatus('Requesting GPS location...')
    navigator.geolocation.getCurrentPosition(
      position => setLocationStatus(
        `GPS ready · ${position.coords.latitude.toFixed(6)}, ${position.coords.longitude.toFixed(6)}`
      ),
      error => setLocationStatus(
        error.code === 1
          ? 'Location permission denied — enable Location for WalkAndTalk'
          : 'GPS location unavailable'
      ),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 },
    )
  }

  useEffect(() => {
    if (isInstalledApp) refreshLocation()
  }, [isInstalledApp])

  const installApp = async () => {
    if (!installPrompt) return
    installPrompt.prompt()
    await installPrompt.userChoice
    setInstallPrompt(null)
  }

  const startCamera = async () => {
    setError('')
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: true,
      })
      streamRef.current = stream
      const videoTrack = stream.getVideoTracks()[0]
      setTorchSupported(Boolean(videoTrack?.getCapabilities?.()?.torch))
      const arSupported = await navigator.xr?.isSessionSupported?.('immersive-ar').catch(() => false)
      setLidarAvailable(Boolean(arSupported))
      const focusDistance = videoTrack?.getSettings?.()?.focusDistance
      if (Number.isFinite(focusDistance) && focusDistance > 0) {
        setCameraFocusDistance(focusDistance)
      }
      if (videoRef.current) {
        videoRef.current.srcObject = stream
        await videoRef.current.play()
      }
      setCameraOn(true)
    } catch (err) {
      setError(`Camera unavailable: ${err.message}`)
    }
  }

  useEffect(() => {
    if (!isInstalledApp || pwaView !== 'camera') return
    const existingStream = streamRef.current
    const hasLiveTracks = existingStream?.getTracks().some(track => track.readyState === 'live')
    if (existingStream && hasLiveTracks) {
      if (videoRef.current) {
        videoRef.current.srcObject = existingStream
        videoRef.current.play().catch(() => {})
      }
      setCameraOn(true)
      return
    }
    startCamera()
  }, [isInstalledApp, pwaView, cameraOn])

  const toggleTorch = async () => {
    const videoTrack = streamRef.current?.getVideoTracks()[0]
    if (!videoTrack || !videoTrack.getCapabilities?.().torch) {
      setError('Flashlight control is not available on this device.')
      return
    }
    const next = !torchOn
    try {
      await videoTrack.applyConstraints({ advanced: [{ torch: next }] })
      setTorchOn(next)
    } catch {
      setError('Could not control the camera flashlight.')
    }
  }

  const createProject = async event => {
    event.preventDefault()
    if (!newProject.name.trim()) return
    const activeCompanyId = authUser?.companyId || authCompany?.id || companyInviteId
    const endpoint = editingProjectId ? `/api/projects/${editingProjectId}` : '/api/projects'
    const response = await fetch(`${endpoint}${activeCompanyId ? `?company=${encodeURIComponent(activeCompanyId)}` : ''}`, {
      method: editingProjectId ? 'PATCH' : 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify(newProject),
    })
    if (!response.ok) {
      setError((await response.json()).error || 'Could not create project.')
      return
    }
    const created = await response.json()
    setProjects(current => editingProjectId
      ? current.map(item => item.id === editingProjectId ? created : item)
      : [...current, created])
    setProjectId(created.id)
    setNewProject({ name: '', number: '', location: '', group: '', board: '', labels: '', startsAt: '' })
    setEditingProjectId('')
    setShowProjectModal(false)
  }

  const editSelectedProject = () => {
    if (!project) return
    setNewProject({
      name: project.name || '',
      number: project.number || '',
      location: project.location || '',
      group: project.group || '',
      board: project.board || '',
      labels: (project.labels || []).join(', '),
      startsAt: project.startsAt ? project.startsAt.slice(0, 10) : '',
    })
    setEditingProjectId(project.id)
    setShowProjectModal(true)
  }

  const openNewProject = () => {
    setEditingProjectId('')
    setNewProject({ name: '', number: '', location: '', group: '', board: '', labels: '', startsAt: '' })
    setShowProjectModal(true)
  }

  const openWalk = async (walkId, captureId = '') => {
    setIsLoading(true)
    const companyId = companyInviteId || authUser?.companyId
    try {
    const response = await fetch(`/api/walks/${walkId}${companyId ? `?company=${encodeURIComponent(companyId)}` : ''}`, { headers: authHeaders })
    if (response.status === 401) {
      clearAuthSession()
      setError('Session expired. Please sign in again.')
      return
    }
    if (response.status === 404) {
      setSessions(current => current.filter(item => item.id !== walkId))
      setSessionId('')
      setCaptures([])
      setSelectedCapture(null)
      setError('This walk is no longer available.')
      return
    }
    if (!response.ok) return
    const data = await response.json()
    setSessionId(walkId)
    setCaptures(data.media || [])
    setSelectedCapture((data.media || []).find(item => item.id === captureId) || (data.media || [])[0] || null)
    if (isInstalledApp) setPwaView('captures')
    setShowCommentDrawer(true)
    if (!isInstalledApp) {
      const activeCompanyId = authUser?.companyId || authCompany?.id || companyInviteId
      await fetch(`/api/walks/${walkId}/viewed${activeCompanyId ? `?company=${encodeURIComponent(activeCompanyId)}` : ''}`, {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ viewer: 'Web reviewer' }),
      })
      setSessions(current => current.map(session =>
        session.id === walkId
          ? { ...session, viewedAt: new Date().toISOString(), viewedBy: 'Web reviewer' }
          : session
      ))
    }
    } catch {
      setError('Could not load this walk.')
    } finally {
      setIsLoading(false)
    }
  }

  const deleteWalk = async walkId => {
    if (!window.confirm('Remove this walk and all of its photos, videos, and comments?')) return
    const activeCompanyId = authUser?.companyId || authCompany?.id || companyInviteId
    const response = await fetch(`/api/walks/${walkId}${activeCompanyId ? `?company=${encodeURIComponent(activeCompanyId)}` : ''}`, { method: 'DELETE', headers: authHeaders })
    if (!response.ok) {
      setError((await response.json()).error || 'Could not remove walk.')
      return
    }
    setSessions(current => current.filter(item => item.id !== walkId))
    setSessionId(current => current === walkId ? '' : current)
    setCaptures([])
    setSelectedCapture(null)
  }

  const removeCaptureReview = async () => {
    if (!captureReview) return
    const activeCompanyId = authUser?.companyId || authCompany?.id || companyInviteId
    const response = await fetch(`/api/walks/${captureReview.sessionId}/media/${captureReview.id}${activeCompanyId ? `?company=${encodeURIComponent(activeCompanyId)}` : ''}`, {
      method: 'DELETE',
      headers: authHeaders,
    })
    if (!response.ok) {
      setError((await response.json().catch(() => null))?.error || 'Could not remove photo.')
      return
    }
    setCaptures(current => current.filter(item => item.id !== captureReview.id))
    setCaptureReview(null)
    setCaptureStatus('Photo removed.')
    window.setTimeout(() => setCaptureStatus(''), 2200)
  }

  const finishCaptureReviewSwipe = event => {
    if (reviewSwipeStartRef.current == null) return
    const delta = event.changedTouches[0].clientX - reviewSwipeStartRef.current
    reviewSwipeStartRef.current = null
    if (delta < -55) {
      removeCaptureReview()
    } else if (delta > 55) {
      setCaptureReview(null)
      setCaptureStatus('Photo kept in project.')
      window.setTimeout(() => setCaptureStatus(''), 2200)
    }
  }

  const createSession = async () => {
    if (!project) {
      setError('Select or add a project first.')
      return null
    }
    const activeCompanyId = authUser?.companyId || authCompany?.id || companyInviteId
    const response = await fetch(`/api/projects/${project.id}/walks${activeCompanyId ? `?company=${encodeURIComponent(activeCompanyId)}` : ''}`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: `Walk recorded ${formatRecordedDate(new Date())}`,
      }),
    })
    if (!response.ok) {
      setError((await response.json()).error || 'Could not create walk.')
      return null
    }
    const created = await response.json()
    setSessions(current => [created, ...current])
    setSessionId(created.id)
    setCaptures([])
    setSelectedCapture(null)
    return created
  }

  const toggleLiveWalk = async () => {
    if (liveSharing && liveSessionId) {
      const activeCompanyId = authUser?.companyId || authCompany?.id || companyInviteId
      await fetch(`/api/walks/${liveSessionId}/live/stop${activeCompanyId ? `?company=${encodeURIComponent(activeCompanyId)}` : ''}`, {
        method: 'POST',
        headers: authHeaders,
      })
      setLiveSharing(false)
      setLiveSessionId('')
      setCaptureStatus('Live walk ended.')
      window.setTimeout(() => setCaptureStatus(''), 2200)
      return
    }
    let targetId = sessionId
    if (!targetId) {
      const created = await createSession()
      targetId = created?.id
    }
    if (!targetId) return
    const activeCompanyId = authUser?.companyId || authCompany?.id || companyInviteId
    const location = await getCurrentLocation()
    const startLiveRequest = async walkId => {
      let response
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          response = await fetch(`/api/walks/${walkId}/live/start${activeCompanyId ? `?company=${encodeURIComponent(activeCompanyId)}` : ''}`, {
            method: 'POST',
            headers: { ...authHeaders, 'Content-Type': 'application/json' },
            body: JSON.stringify(location || {}),
          })
          if (![502, 503, 504].includes(response.status)) return response
        } catch {
          response = null
        }
        if (attempt < 2) await new Promise(resolve => window.setTimeout(resolve, 900 * (attempt + 1)))
      }
      if (!response) {
        setError('Could not reach the server to start live walk. Tap Go live again.')
      }
      return response
    }
    let response = await startLiveRequest(targetId)
    if (!response) return
    if (response.status === 404) {
      const created = await createSession()
      targetId = created?.id
      if (!targetId) return
      response = await startLiveRequest(targetId)
      if (!response) return
    }
    if (!response.ok) {
      setError((await response.json().catch(() => null))?.error || `Could not start live walk (${response.status}).`)
      return
    }
    setLiveSessionId(targetId)
    setLiveSharing(true)
    setCaptureStatus('Live walk started — project managers can follow now.')
    window.setTimeout(() => setCaptureStatus(''), 3200)
  }

  useEffect(() => {
    if (!liveSharing || !liveSessionId) return undefined
    const heartbeat = async () => {
      const activeCompanyId = authUser?.companyId || authCompany?.id || companyInviteId
      const location = await getCurrentLocation()
      await fetch(`/api/walks/${liveSessionId}/live/heartbeat${activeCompanyId ? `?company=${encodeURIComponent(activeCompanyId)}` : ''}`, {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify(location || {}),
      }).catch(() => {})
    }
    heartbeat()
    const interval = window.setInterval(heartbeat, 12000)
    return () => window.clearInterval(interval)
  }, [liveSharing, liveSessionId, authToken])

  const addCapture = async (blob, type, annotation = null) => {
    setSavingCapture(true)
    let targetSessionId = sessionId
    if (!targetSessionId) {
      if (!pendingCaptureSessionRef.current) {
        pendingCaptureSessionRef.current = (async () => {
      const activeCompanyId = authUser?.companyId || authCompany?.id || companyInviteId
      let targetProject = project || (projectId ? projects.find(item => item.id === projectId) || { id: projectId } : null)
      if (!targetProject) {
        const projectResponse = await fetch(`/api/projects${activeCompanyId ? `?company=${encodeURIComponent(activeCompanyId)}` : ''}`, {
          method: 'POST',
          headers: { ...authHeaders, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: `Field Project ${formatRecordedDate(new Date())}`,
            number: '',
            location: '',
          }),
        })
        if (!projectResponse.ok) {
          setError('Could not create a project for this capture.')
          return
        }
        targetProject = await projectResponse.json()
        setProjects(current => [targetProject, ...current])
        setProjectId(targetProject.id)
      }
      let walkResponse = await fetch(`/api/projects/${targetProject.id}/walks${activeCompanyId ? `?company=${encodeURIComponent(activeCompanyId)}` : ''}`, {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: `Walk recorded ${formatRecordedDate(new Date())}` }),
      })
      if (walkResponse.status === 404 && targetProject.name) {
        const replacementProjectResponse = await fetch(`/api/projects${activeCompanyId ? `?company=${encodeURIComponent(activeCompanyId)}` : ''}`, {
          method: 'POST',
          headers: { ...authHeaders, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: targetProject.name,
            number: targetProject.number || '',
            location: targetProject.location || '',
          }),
        })
        if (replacementProjectResponse.ok) {
          targetProject = await replacementProjectResponse.json()
          setProjects(current => [targetProject, ...current.filter(item => item.id !== targetProject.id)])
          setProjectId(targetProject.id)
          walkResponse = await fetch(`/api/projects/${targetProject.id}/walks${activeCompanyId ? `?company=${encodeURIComponent(activeCompanyId)}` : ''}`, {
            method: 'POST',
            headers: { ...authHeaders, 'Content-Type': 'application/json' },
            body: JSON.stringify({ title: `Walk recorded ${formatRecordedDate(new Date())}` }),
          })
        }
      }
      if (!walkResponse.ok) {
        if (walkResponse.status === 401) {
          clearAuthSession()
          setError('Session expired. Please sign in again.')
          return
        }
        const details = await walkResponse.json().catch(() => null)
        setError(details?.error ? `Could not create a walk: ${details.error}` : 'Could not create a walk for this capture.')
        return
      }
      const createdWalk = await walkResponse.json()
      setSessions(current => [createdWalk, ...current])
      setSessionId(createdWalk.id)
      setCaptures([])
      setSelectedCapture(null)
      return createdWalk.id
        })()
      }
      try {
        targetSessionId = await pendingCaptureSessionRef.current
      } finally {
        pendingCaptureSessionRef.current = null
      }
      if (!targetSessionId) {
        setSavingCapture(false)
        return
      }
    }
    const form = new FormData()
    form.append('file', blob, `${type}-${Date.now()}.${type === 'video' ? 'webm' : 'jpg'}`)
    form.append('type', type)
    form.append('name', type === 'photo' ? `Photo ${new Date().toLocaleTimeString()}` : `Video ${new Date().toLocaleTimeString()}`)
    form.append('stage', captureStage)
    form.append('tags', captureTags)
    if (annotation) {
      form.append('annotation', JSON.stringify(annotation))
    }
    const location = await getCurrentLocation()
    if (location) {
      form.append('latitude', String(location.latitude))
      form.append('longitude', String(location.longitude))
      form.append('locationAccuracy', String(location.accuracy))
      setLocationStatus(`GPS recorded · ${location.latitude.toFixed(6)}, ${location.longitude.toFixed(6)}`)
    } else {
      setLocationStatus('Location permission denied or unavailable')
    }
    if (!navigator.onLine) {
      const offlineCapture = {
        id: `offline-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        sessionId: targetSessionId,
        blob,
        type,
        name: type === 'photo' ? `Photo ${new Date().toLocaleTimeString()}` : `Video ${new Date().toLocaleTimeString()}`,
        location,
        annotation,
        stage: captureStage,
        tags: captureTags.split(',').map(tag => tag.trim()).filter(Boolean),
        capturedAt: new Date().toISOString(),
      }
      await saveOfflineCapture(offlineCapture)
      setOfflineQueue(current => {
        const next = [...current, offlineCapture]
        localStorage.setItem('walk-offline-queue', JSON.stringify(next.map(item => ({ ...item, blob: null }))))
        return next
      })
      setCaptureStatus(type === 'video' ? 'Video captured offline. It will sync.' : 'Photo taken offline. It will sync.')
      window.setTimeout(() => setCaptureStatus(''), 2600)
      setSavingCapture(false)
      setError('Captured offline. It will sync automatically when connection returns.')
      return
    }
    const activeCompanyId = authUser?.companyId || authCompany?.id || companyInviteId
    let response
    try {
      response = await fetch(`/api/walks/${targetSessionId}/media${activeCompanyId ? `?company=${encodeURIComponent(activeCompanyId)}` : ''}`, {
        method: 'POST',
        headers: authHeaders,
        body: form,
      })
    } catch {
      const retryCapture = {
        id: `offline-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        sessionId: targetSessionId,
        blob,
        type,
        name: type === 'photo' ? `Photo retry ${new Date().toLocaleTimeString()}` : `Video retry ${new Date().toLocaleTimeString()}`,
        annotation,
        capturedAt: new Date().toISOString(),
      }
      await saveOfflineCapture(retryCapture)
      setOfflineQueue(current => {
        const next = [...current, retryCapture]
        localStorage.setItem('walk-offline-queue', JSON.stringify(next.map(item => ({ ...item, blob: null }))))
        return next
      })
      setSavingCapture(false)
      setError('Upload interrupted. Capture queued safely and will retry automatically.')
      return
    }
    if (!response.ok) {
      if (response.status === 401) {
        clearAuthSession()
        setError('Session expired. Please sign in again.')
        setSavingCapture(false)
        return
      }
      setError((await response.json()).error || 'Could not submit media.')
      const retryCapture = {
        id: `offline-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        sessionId: targetSessionId,
        blob,
        type,
        name: type === 'photo' ? `Photo retry ${new Date().toLocaleTimeString()}` : `Video retry ${new Date().toLocaleTimeString()}`,
        annotation,
        capturedAt: new Date().toISOString(),
      }
      await saveOfflineCapture(retryCapture)
      setOfflineQueue(current => {
        const next = [...current, retryCapture]
        localStorage.setItem('walk-offline-queue', JSON.stringify(next.map(item => ({ ...item, blob: null }))))
        return next
      })
      setSavingCapture(false)
      return
    }
    const savedMedia = await response.json().catch(() => null)
    setCaptures(current => savedMedia ? [savedMedia, ...current.filter(item => item.id !== savedMedia.id)] : current)
    setCaptureStatus(type === 'video' ? 'Video captured and saved to project.' : 'Photo taken and saved to project.')
    window.setTimeout(() => setCaptureStatus(''), 3200)
    setSavingCapture(false)
    if (isInstalledApp) {
      setSelectedCapture(savedMedia || null)
      if (savedMedia) {
        setCaptureReview({ ...savedMedia, sessionId: targetSessionId })
      }
      setPwaView('camera')
    } else {
      await openWalk(targetSessionId)
    }
  }

  const takePhoto = () => {
    if (!cameraOn || !videoRef.current || savingCapture) return
    setCaptureStatus('Photo taken. Saving to project…')
    const canvas = document.createElement('canvas')
    canvas.width = videoRef.current.videoWidth || 1280
    canvas.height = videoRef.current.videoHeight || 720
    const context = canvas.getContext('2d')
    context.drawImage(videoRef.current, 0, 0, canvas.width, canvas.height)
    const annotation = measurementMode && measurementPoints.length === 2
      ? {
          kind: 'camera-measurement',
          points: measurementPoints,
          distance: Number(measuredDistance.toFixed(2)),
          unit: measurementUnit,
          calibrated: Boolean(measurementCalibration),
        }
      : null
    if (annotation) {
      const [first, second] = annotation.points
      const x1 = first.x * canvas.width
      const y1 = first.y * canvas.height
      const x2 = second.x * canvas.width
      const y2 = second.y * canvas.height
      context.save()
      context.strokeStyle = '#22d3ee'
      context.fillStyle = '#22d3ee'
      context.lineWidth = Math.max(4, canvas.width / 260)
      context.beginPath()
      context.moveTo(x1, y1)
      context.lineTo(x2, y2)
      context.stroke()
      const radius = Math.max(7, canvas.width / 150)
      for (const point of [first, second]) {
        context.beginPath()
        context.arc(point.x * canvas.width, point.y * canvas.height, radius, 0, Math.PI * 2)
        context.fill()
        context.strokeStyle = '#fff'
        context.stroke()
      }
      const label = `${annotation.distance.toFixed(2)} ${annotation.unit}`
      context.font = `700 ${Math.max(22, canvas.width / 42)}px Inter, sans-serif`
      const metrics = context.measureText(label)
      const labelX = (x1 + x2) / 2
      const labelY = (y1 + y2) / 2 - radius * 2
      context.fillStyle = 'rgba(8,145,178,.92)'
      context.fillRect(labelX - metrics.width / 2 - 12, labelY - 28, metrics.width + 24, 36)
      context.fillStyle = '#fff'
      context.textAlign = 'center'
      context.textBaseline = 'middle'
      context.fillText(label, labelX, labelY - 10)
      context.restore()
    }
    canvas.toBlob(blob => {
      if (!blob) {
        setError('Could not create the photo. Please try again.')
        return
      }
      addCapture(blob, 'photo', annotation)
    }, 'image/jpeg', 0.92)
  }

  const scanCameraText = async () => {
    if (!videoRef.current) return
    const TextDetector = window.TextDetector
    if (!TextDetector) {
      setCaptureStatus('Text scan unavailable — type a photo tag instead.')
      window.setTimeout(() => setCaptureStatus(''), 3000)
      return
    }
    try {
      const results = await new TextDetector().detect(videoRef.current)
      const text = results.map(item => item.rawValue || '').filter(Boolean).join(' ')
      if (!text.trim()) {
        setCaptureStatus('No readable text found. Move closer and try again.')
        return
      }
      setCaptureTags(current => [current, text.trim()].filter(Boolean).join(', '))
      setCaptureStatus(`Text added as photo tag: ${text.trim()}`)
      window.setTimeout(() => setCaptureStatus(''), 3000)
    } catch {
      setError('Could not scan this camera frame.')
    }
  }

  const uploadCompanyLogo = async event => {
    const file = event.target.files?.[0]
    if (!file) return
    const form = new FormData()
    form.append('logo', file)
    const response = await fetch('/api/company/logo', {
      method: 'POST',
      headers: authHeaders,
      body: form,
    })
    if (!response.ok) {
      setError((await response.json().catch(() => null))?.error || 'Could not save company logo.')
      return
    }
    const company = await response.json()
    setAuthCompany(company)
    localStorage.setItem('walk-company', JSON.stringify(company))
    setCaptureStatus('Company logo saved.')
    window.setTimeout(() => setCaptureStatus(''), 2500)
  }

  const startRecording = () => {
    if (!cameraOn || !streamRef.current) return
    const mimeType = ['video/mp4', 'video/webm'].find(type => MediaRecorder.isTypeSupported(type))
    const recorder = new MediaRecorder(streamRef.current, mimeType ? { mimeType } : undefined)
    chunksRef.current = []
    recorder.ondataavailable = event => event.data.size && chunksRef.current.push(event.data)
    recorder.onstop = () => {
      setCaptureStatus('Video stopped. Saving to project…')
      const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'video/webm' })
      addCapture(blob, 'video')
    }
    recorder.start(1000)
    recorderRef.current = recorder
    setRecording(true)
    window.clearTimeout(videoLimitRef.current)
    videoLimitRef.current = window.setTimeout(() => {
      if (recorder.state === 'recording') recorder.stop()
      recorderRef.current = null
      setRecording(false)
      setCaptureStatus('10-minute video limit reached. Video saved.')
    }, 10 * 60 * 1000)
  }

  const handleMeasurementTap = event => {
    if (!measurementMode) return
    const rect = event.currentTarget.getBoundingClientRect()
    const point = {
      x: (event.clientX - rect.left) / rect.width,
      y: (event.clientY - rect.top) / rect.height,
    }
    if (measurementCalibrationMode) {
      setCalibrationPoints(current => current.length >= 2 ? [point] : [...current, point])
      return
    }
    setMeasurementPoints(current => current.length >= 2 ? [point] : [...current, point])
    const focusDistance = streamRef.current?.getVideoTracks()[0]?.getSettings?.()?.focusDistance
    if (Number.isFinite(focusDistance) && focusDistance > 0) {
      setCameraFocusDistance(focusDistance)
    }
  }

  const resetCameraMeasurement = () => {
    setMeasurementPoints([])
    setCalibrationPoints([])
    setCalibrationLength('')
  }

  const saveMeasurementCalibration = () => {
    const screenDistance = normalizedPointDistance(calibrationPoints)
    const trueLength = Number(calibrationLength)
    if (screenDistance <= 0 || trueLength <= 0) {
      setError('Mark both ends of a known object and enter its real length.')
      return
    }
    const meters = measurementUnit === 'ft'
      ? trueLength / 3.28084
      : measurementUnit === 'in'
        ? trueLength / 39.3701
        : measurementUnit === 'cm'
          ? trueLength / 100
          : trueLength
    const calibration = {
      metersPerNormalizedUnit: meters / screenDistance,
      unit: measurementUnit,
      screenDistance,
      realLength: trueLength,
      createdAt: new Date().toISOString(),
    }
    localStorage.setItem('walk-measurement-calibration', JSON.stringify(calibration))
    setMeasurementCalibration(calibration)
    setMeasurementCalibrationMode(false)
    resetCameraMeasurement()
    setCaptureStatus(`Calibration saved for ${trueLength} ${measurementUnit}.`)
    window.setTimeout(() => setCaptureStatus(''), 2600)
  }

  const saveCameraMeasurement = async () => {
    if (!measurementCalibration || !projectId || !measuredDistance) {
      setError('Calibrate the camera first, then tap both ends of the measurement.')
      return
    }
    const next = [...measurements, {
      id: String(Date.now()),
      label: `Camera measurement ${activeProjectMeasurements.length + 1}`,
      distance: Number(measuredDistance.toFixed(2)),
      unit: measurementUnit,
      referencePoints: [],
      measurementPoints,
      cameraPitch: devicePitch,
      cameraFocusDistance,
      confidence: 'calibrated',
      calibration: measurementCalibration,
      projectId,
      createdAt: new Date().toISOString(),
    }]
    try {
      const saved = await saveFeatureData({ measurements: next })
      setMeasurements(saved.measurements || next)
      setCaptureStatus(`Calibrated measurement saved: ${measuredDistance.toFixed(2)} ${measurementUnit}`)
      window.setTimeout(() => setCaptureStatus(''), 2600)
      setMeasurementMode(false)
      resetCameraMeasurement()
    } catch (err) {
      setError(err.message || 'Could not save measurement.')
    }
  }

  const stopRecording = () => {
    window.clearTimeout(videoLimitRef.current)
    recorderRef.current?.stop()
    recorderRef.current = null
    setRecording(false)
    setCaptureStatus('Video stopped. Saving to project…')
  }

  const markMedia = event => {
    const rect = event.currentTarget.getBoundingClientRect()
    setMarker({
      x: (event.clientX - rect.left) / rect.width,
      y: (event.clientY - rect.top) / rect.height,
      videoTime: event.currentTarget.tagName === 'VIDEO' ? event.currentTarget.currentTime : null,
    })
  }

  const submitAuth = async event => {
    event.preventDefault()
    setIsLoading(true)
    try {
    const endpoint = authMode === 'register'
      ? '/api/auth/register-company'
      : authMode === 'join'
        ? '/api/auth/join-company'
        : '/api/auth/login'
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify(authMode === 'join'
        ? { ...authForm, companyId: companyInviteId }
        : authForm),
    })
    const data = await response.json()
    if (!response.ok) {
      setError(data.error || 'Sign-in failed.')
      return
    }
    localStorage.setItem('walk-token', data.token)
    localStorage.setItem('walk-user', JSON.stringify(data.user))
    localStorage.setItem('walk-company', JSON.stringify(data.company))
    setAuthToken(data.token)
    setAuthUser(data.user)
    setAuthCompany(data.company)
    setError('')
    } catch {
      setError('Could not connect. Check your connection and try again.')
    } finally {
      setIsLoading(false)
    }
  }

  const logout = () => {
    clearAuthSession()
  }

  const addUser = async event => {
    event.preventDefault()
    const response = await fetch('/api/auth/users', {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify(newUser),
    })
    const data = await response.json()
    if (!response.ok) {
      setError(data.error || 'Could not add user.')
      return
    }
    setShowUserModal(false)
    setNewUser({ name: '', email: '', password: '', role: 'member' })
  }

  const openMaintenance = async () => {
    setShowMaintenance(true)
    try {
      const [statusRes, plansRes, companiesRes] = await Promise.all([
        fetch('/api/maintenance/status', { headers: authHeaders }),
        fetch('/api/maintenance/plans', { headers: authHeaders }),
        fetch('/api/maintenance/companies', { headers: authHeaders }),
      ])
      if (statusRes.ok) setMaintenanceStatus(await statusRes.json())
      if (plansRes.ok) setMaintenancePlans(await plansRes.json())
      if (companiesRes.ok) setMaintenanceCompanies(await companiesRes.json())
    } catch {
      setError('Could not load maintenance control.')
    }
  }

  const updateMaintenancePlan = async (planId, patch) => {
    const response = await fetch(`/api/maintenance/plans/${planId}`, {
      method: 'PATCH',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    })
    if (response.ok) {
      const updated = await response.json()
      setMaintenancePlans(current => current.map(plan => plan.id === planId ? updated : plan))
    }
  }

  const updateCompanyInviteLimit = async (companyId, inviteLimit) => {
    const response = await fetch(`/api/maintenance/companies/${companyId}`, {
      method: 'PATCH',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ inviteLimit }),
    })
    if (!response.ok) {
      setError((await response.json().catch(() => null))?.error || 'Could not update invite limit.')
      return
    }
    const updated = await response.json()
    setMaintenanceCompanies(current => current.map(company => company.id === companyId ? updated : company))
  }

  const saveFeatureData = async patch => {
    const activeCompanyId = authUser?.companyId || authCompany?.id || companyInviteId
    const response = await fetch(`/api/feature-data${activeCompanyId ? `?company=${encodeURIComponent(activeCompanyId)}` : ''}`, {
      method: 'PATCH',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    })
    if (response.status === 401) {
      clearAuthSession()
      throw new Error('Session expired. Please sign in again.')
    }
    if (!response.ok) {
      const details = await response.json().catch(() => null)
      throw new Error(details?.error || 'Could not save field tool data')
    }
    return response.json()
  }

  const openChecklistSetup = (checklist = null) => {
    setChecklistDraft(checklist ? {
      ...checklist,
      items: (checklist.items || []).map(item => ({ ...item, link: item.link || '' })),
    } : {
      name: '',
      projectId: projectId || '',
      items: [{ id: String(Date.now()), text: '', evidence: 'none', link: '' }],
    })
    setShowChecklistModal(true)
  }

  const openFeatureTool = tool => {
    setActiveFeatureTool(tool)
    setShowFeatureHub(true)
  }

  const openTemplateEditor = template => {
    setTemplateDraft(template
      ? {
          ...template,
          items: (template.items || []).map((item, index) => typeof item === 'string'
            ? { id: `${template.id}-${index}`, text: item, evidence: 'none' }
            : item),
        }
      : {
          id: '',
          name: '',
          items: [{ id: `template-task-${Date.now()}`, text: '', evidence: 'none' }],
        })
    setTemplateProjectIds(projectId ? [projectId] : [])
    setShowTemplateModal(true)
  }

  const saveWorkflowTemplate = async event => {
    event.preventDefault()
    const items = templateDraft.items.filter(item => item.text.trim()).map(item => ({
      ...item,
      text: item.text.trim(),
    }))
    if (!templateDraft.name.trim() || items.length === 0) {
      setError('Template name and at least one task are required.')
      return
    }

    const template = {
      id: templateDraft.id || String(Date.now()),
      name: templateDraft.name.trim(),
      description: `${items.length} task${items.length === 1 ? '' : 's'}`,
      items,
      updatedAt: new Date().toISOString(),
    }
    const nextTemplates = templateDraft.id
      ? featureTemplates.map(item => item.id === templateDraft.id ? template : item)
      : [...featureTemplates, template]
    const saved = await saveFeatureData({ templates: nextTemplates })
    setFeatureTemplates(saved.templates || nextTemplates)
    setShowTemplateModal(false)
  }

  const startProposalRecording = async () => {
      if (!projectId) {
        setError('Select a project before recording a proposal.')
        return
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
        const recorder = new MediaRecorder(stream)
        proposalChunksRef.current = []
        recorder.ondataavailable = event => event.data.size && proposalChunksRef.current.push(event.data)
        recorder.onstop = async () => {
          stream.getTracks().forEach(track => track.stop())
          const blob = new Blob(proposalChunksRef.current, { type: recorder.mimeType || 'audio/webm' })
          const form = new FormData()
          form.append('audio', blob, `proposal-${Date.now()}.webm`)
          form.append('projectId', projectId)
          const activeCompanyId = authUser?.companyId || authCompany?.id || companyInviteId
          const response = await fetch(`/api/proposals/audio${activeCompanyId ? `?company=${encodeURIComponent(activeCompanyId)}` : ''}`, {
            method: 'POST',
            headers: authHeaders,
            body: form,
          })
          if (!response.ok) {
            setError((await response.json().catch(() => null))?.error || 'Could not save voice recording.')
            return
          }
          const audio = await response.json()
          setProposalAudioUrl(audio.url)
          setCaptureStatus('Voice recording saved to project.')
          window.setTimeout(() => setCaptureStatus(''), 2600)
        }
        recorder.start(1000)
        proposalRecorderRef.current = recorder
        setProposalRecording(true)

        const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition
        if (SpeechRecognition) {
          const recognition = new SpeechRecognition()
          recognition.lang = 'en-US'
          recognition.continuous = true
          recognition.interimResults = true
          let finalizedTranscript = proposalText
          recognition.onresult = event => {
            let live = ''
            for (let index = event.resultIndex; index < event.results.length; index += 1) {
              live += event.results[index][0].transcript
            }
            setProposalText(`${finalizedTranscript}${finalizedTranscript ? ' ' : ''}${live}`.trim())
            if (event.results[event.results.length - 1].isFinal) {
              finalizedTranscript = `${finalizedTranscript}${finalizedTranscript ? ' ' : ''}${live}`.trim()
            }
          }
          recognition.start()
          proposalRecognitionRef.current = recognition
        }
      } catch (err) {
        setError(`Could not start voice recording: ${err.message}`)
      }
    }

    const stopProposalRecording = () => {
      proposalRecorderRef.current?.stop()
      proposalRecorderRef.current = null
      proposalRecognitionRef.current?.stop()
      proposalRecognitionRef.current = null
      setProposalRecording(false)
    }

    const saveVoiceProposal = async () => {
      if (!projectId || !proposalText.trim()) {
        setError('Select a project and add proposal text before saving.')
        return
      }
      const proposal = {
        id: String(Date.now()),
        projectId,
        title: `Proposal ${new Date().toLocaleDateString()}`,
        transcript: proposalText.trim(),
        audioUrl: proposalAudioUrl,
        createdAt: new Date().toISOString(),
      }
      const next = [...proposals, proposal]
      const saved = await saveFeatureData({ proposals: next })
      setProposals(saved.proposals || next)
      setCaptureStatus('Voice proposal saved.')
      window.setTimeout(() => setCaptureStatus(''), 2600)
    }

  const assignWorkflowTemplate = async template => {
    if (templateProjectIds.length === 0) {
      setError('Select at least one project for this workflow template.')
      return
    }
    const additions = templateProjectIds.map(selectedProjectId => ({
      id: `${template.id}-${selectedProjectId}-${Date.now()}`,
      name: template.name,
      templateId: template.id,
      projectId: selectedProjectId,
      items: (template.items || []).map((item, index) => ({
        id: `${template.id}-${selectedProjectId}-${index}-${Date.now()}`,
        text: typeof item === 'string' ? item : item.text,
        evidence: typeof item === 'string' ? 'none' : (item.evidence || 'none'),
        link: typeof item === 'string' ? '' : (item.link || ''),
        completed: false,
        completedAt: null,
        evidenceMediaIds: [],
      })),
      createdAt: new Date().toISOString(),
    }))
    const next = [...projectChecklists, ...additions]
    const saved = await saveFeatureData({ checklists: next })
    setProjectChecklists(saved.checklists || next)
    setCaptureStatus(`Assigned ${template.name} to ${templateProjectIds.length} project${templateProjectIds.length === 1 ? '' : 's'}.`)
    window.setTimeout(() => setCaptureStatus(''), 3000)
    setShowTemplateModal(false)
  }

  const openAgreementBuilder = (agreement = null) => {
    const linkedClient = clientAccess.find(item => item.projectId === (agreement?.projectId || projectId) && item.live)
    setAgreementDraft(agreement ? {
      companyName: authCompany?.name || '',
      companyEmail: authCompany?.email || '',
      companyPhone: authCompany?.phone || '',
      companyAddress: authCompany?.address || '',
      clientPhone: '',
      clientAddress: '',
      photoIds: [],
      ...agreement,
      fields: Array.isArray(agreement?.fields) ? agreement.fields : [],
      photoIds: Array.isArray(agreement?.photoIds) ? agreement.photoIds : [],
    } : {
      title: '',
      projectId: projectId || '',
      clientName: linkedClient?.name || '',
      clientEmail: linkedClient?.email || '',
      clientPhone: linkedClient?.phone || '',
      clientAddress: linkedClient?.address || '',
      companyName: authCompany?.name || '',
      companyEmail: authCompany?.email || '',
      companyPhone: authCompany?.phone || '',
      companyAddress: authCompany?.address || '',
      terms: '',
      fields: [{ id: 'agreement-field-1', label: 'Scope', value: '' }],
      photoIds: captures.filter(item => item.type === 'photo').map(item => item.id),
    })
    setShowAgreementModal(true)
  }

  const applyAgreementTemplate = templateId => {
    const template = agreementTemplates.find(item => item.id === templateId)
    if (!template) return
    setAgreementDraft(current => ({
      ...current,
      title: template.title || template.name,
      terms: template.terms || '',
      fields: (template.fields || []).map(field => ({ ...field })),
    }))
  }

  const saveAgreementTemplate = async () => {
    if (!agreementDraft.title.trim()) {
      setError('Enter an agreement title before saving a template.')
      return
    }
    const template = {
      id: String(Date.now()),
      name: agreementDraft.title.trim(),
      title: agreementDraft.title.trim(),
      terms: agreementDraft.terms,
      fields: agreementDraft.fields,
      createdAt: new Date().toISOString(),
    }
    const next = [...agreementTemplates, template]
    const saved = await saveFeatureData({ agreementTemplates: next })
    setAgreementTemplates(saved.agreementTemplates || next)
    setCaptureStatus('Agreement form template saved.')
    window.setTimeout(() => setCaptureStatus(''), 2600)
  }

  const saveAgreement = async event => {
    event.preventDefault()
    if (!agreementDraft.title.trim() || !agreementDraft.projectId) {
      setError('Agreement title and project are required.')
      return
    }
    const agreement = {
      ...agreementDraft,
      id: agreementDraft.id || String(Date.now()),
      title: agreementDraft.title.trim(),
      status: agreementDraft.status || 'Draft',
      updatedAt: new Date().toISOString(),
      createdAt: agreementDraft.createdAt || new Date().toISOString(),
    }
    const next = agreementDraft.id
      ? agreements.map(item => item.id === agreementDraft.id ? agreement : item)
      : [...agreements, agreement]
    const saved = await saveFeatureData({ agreements: next })
    setAgreements(saved.agreements || next)
    setShowAgreementModal(false)
    setCaptureStatus('Agreement saved.')
    window.setTimeout(() => setCaptureStatus(''), 2500)
  }

  const emailAgreement = agreement => {
    if (!agreement.clientEmail) {
      setError('Enter a client email before sending the agreement.')
      return
    }
    const subject = encodeURIComponent(`Agreement: ${agreement.title}`)
    const fields = (agreement.fields || []).map(field => `${field.label}: ${field.value}`).join('\n')
    const body = encodeURIComponent(`Hi ${agreement.clientName || ''},\n\n${agreement.terms || ''}\n\n${fields}\n\nProject: ${projects.find(item => item.id === agreement.projectId)?.name || ''}`)
    window.location.href = `mailto:${encodeURIComponent(agreement.clientEmail)}?subject=${subject}&body=${body}`
  }

  const agreementHtml = agreement => {
    const escaped = value => String(value || '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    const fields = (agreement.fields || []).map(field => `<tr><th>${escaped(field.label)}</th><td>${escaped(field.value)}</td></tr>`).join('')
    const logo = authCompany?.logoUrl ? `<img src="${authCompany.logoUrl}" style="width:64px;height:64px;object-fit:contain">` : ''
    const selectedPhotos = captures.filter(item => item.type === 'photo' && (agreement.photoIds || []).includes(item.id))
    const photoRows = selectedPhotos.map(item => `<img src="${item.url}" alt="${escaped(item.name)}" style="width:100%;max-height:300px;object-fit:contain;margin:8px 0;border-radius:8px;background:#0f172a">`).join('')
    return `<!doctype html><html><head><meta charset="utf-8"><title>${escaped(agreement.title)}</title><style>@page{margin:18mm}body{font-family:Arial,sans-serif;color:#172033}.head{display:flex;align-items:center;gap:16px;border-bottom:3px solid #f59e0b;padding-bottom:14px}.parties{display:grid;grid-template-columns:1fr 1fr;gap:12px}.client{margin:20px 0;background:#f8fafc;padding:14px;border:1px solid #dfe4ea;border-radius:10px}table{width:100%;border-collapse:collapse}th,td{border:1px solid #dfe4ea;padding:10px;text-align:left}th{width:180px}.terms{white-space:pre-wrap;line-height:1.55}.sign{display:grid;grid-template-columns:1fr 1fr;gap:50px;margin-top:60px}.sign div{border-top:1px solid #172033;padding-top:7px}</style></head><body><div class="head">${logo}<div><h1>${escaped(agreement.title)}</h1><span>${escaped(projects.find(item => item.id === agreement.projectId)?.name || '')}</span></div></div><div class="parties"><div class="client"><strong>Company</strong><br>${escaped(agreement.companyName || authCompany?.name)}<br>${escaped(agreement.companyEmail || authCompany?.email)}<br>${escaped(agreement.companyPhone || '')}<br>${escaped(agreement.companyAddress || '')}</div><div class="client"><strong>Client</strong><br>${escaped(agreement.clientName)}<br>${escaped(agreement.clientEmail)}<br>${escaped(agreement.clientPhone)}<br>${escaped(agreement.clientAddress)}</div></div><h2>Agreement details</h2><table>${fields}</table><h2>Terms</h2><div class="terms">${escaped(agreement.terms)}</div>${photoRows}<div class="sign"><div>Client signature / date</div><div>Company signature / date</div></div></body></html>`
  }

  const printAgreement = agreement => {
    const html = agreementHtml(agreement)
    const printWindow = window.open('', '_blank')
    if (!printWindow) return
    printWindow.document.open()
    printWindow.document.write(html)
    printWindow.document.close()
    printWindow.setTimeout(() => printWindow.print(), 500)
  }

  const createClientShare = async event => {
    event.preventDefault()
    if (!projectId || !clientShareDraft.name.trim()) {
      setError('Select a project and enter a client name.')
      return
    }
    const token = crypto.randomUUID()
    const share = {
      id: token,
      name: clientShareDraft.name.trim(),
      email: clientShareDraft.email.trim(),
      projectId,
      live: true,
      createdAt: new Date().toISOString(),
    }
    const next = [...clientAccess, share]
    const saved = await saveFeatureData({ clientAccess: next })
    setClientAccess(saved.clientAccess || next)
    setClientShareDraft({ name: '', email: '' })
    const link = `${window.location.origin}/?client=${encodeURIComponent(token)}`
    await navigator.clipboard?.writeText(link)
    setCaptureStatus('Client share created and link copied.')
    window.setTimeout(() => setCaptureStatus(''), 3000)
  }

  const toggleClientShare = async share => {
    const next = clientAccess.map(item => item.id === share.id ? { ...item, live: !item.live } : item)
    const saved = await saveFeatureData({ clientAccess: next })
    setClientAccess(saved.clientAccess || next)
  }

  const copyClientShareLink = async token => {
    const link = `${window.location.origin}/?client=${encodeURIComponent(token)}`
    await navigator.clipboard?.writeText(link)
    setCaptureStatus('Client link copied.')
    window.setTimeout(() => setCaptureStatus(''), 2200)
  }

  const saveChecklist = async event => {
    event.preventDefault()
    const items = checklistDraft.items
      .filter(item => item.text.trim())
      .map(item => ({
        ...item,
        text: item.text.trim(),
        completed: Boolean(item.completed),
        completedAt: item.completedAt || null,
        evidenceMediaIds: item.evidenceMediaIds || [],
        link: String(item.link || '').trim(),
      }))
    if (!checklistDraft.name.trim() || !checklistDraft.projectId || items.length === 0) {
      setError('Checklist name, project, and at least one task are required.')
      return
    }
    const created = {
      id: checklistDraft.id || String(Date.now()),
      name: checklistDraft.name.trim(),
      projectId: checklistDraft.projectId,
      items,
      createdAt: checklistDraft.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }
    const next = checklistDraft.id
      ? projectChecklists.map(item => item.id === checklistDraft.id ? created : item)
      : [...projectChecklists, created]
    setProjectChecklists(next)
    try {
      const saved = await saveFeatureData({ checklists: next })
      setProjectChecklists(saved.checklists || next)
      setCaptureStatus('Checklist saved to this project.')
      window.setTimeout(() => setCaptureStatus(''), 2600)
      setShowChecklistModal(false)
    } catch (err) {
      setProjectChecklists(current => current.filter(item => item.id !== created.id))
      setError(err.message || 'Could not save checklist.')
    }
  }

  const toggleProjectChecklistItem = async (checklistId, itemId) => {
    const checklist = projectChecklists.find(item => item.id === checklistId)
    const task = checklist?.items.find(item => item.id === itemId)
    if (!task) return
    if (!task.completed && task.evidence !== 'none') {
      if (!selectedCapture) {
        setError(`Select a ${task.evidence === 'either' ? 'photo or video' : task.evidence} as evidence before completing this task.`)
        return
      }
      if (task.evidence !== 'either' && selectedCapture.type !== task.evidence) {
        setError(`This task requires a ${task.evidence}.`)
        return
      }
    }
    const next = projectChecklists.map(list => list.id !== checklistId ? list : {
      ...list,
      items: list.items.map(item => item.id !== itemId ? item : {
        ...item,
        completed: !item.completed,
        completedAt: item.completed ? null : new Date().toISOString(),
        evidenceMediaItems: item.completed
          ? []
          : selectedCapture ? [
              ...(item.evidenceMediaItems || []).filter(media => media.id !== selectedCapture.id),
              { id: selectedCapture.id, url: selectedCapture.url, name: selectedCapture.name },
            ] : (item.evidenceMediaItems || []),
        evidenceMediaIds: item.completed
          ? []
          : selectedCapture ? [...new Set([...(item.evidenceMediaIds || []), selectedCapture.id])] : (item.evidenceMediaIds || []),
      }),
    })
    setProjectChecklists(next)
    await saveFeatureData({ checklists: next })
  }

  const deleteProjectChecklist = async checklistId => {
    if (!window.confirm('Delete this task list?')) return
    const next = projectChecklists.filter(item => item.id !== checklistId)
    const saved = await saveFeatureData({ checklists: next })
    setProjectChecklists(saved.checklists || next)
  }

  const attachPhotoToChecklistTask = async (checklistId, itemId) => {
    if (!selectedCapture || selectedCapture.type !== 'photo') {
      setError('Select a photo capture first, then attach it to the task.')
      return
    }
    const next = projectChecklists.map(list => list.id !== checklistId ? list : {
      ...list,
      items: list.items.map(item => item.id !== itemId ? item : {
        ...item,
        evidenceMediaItems: [
          ...(item.evidenceMediaItems || []).filter(media => media.id !== selectedCapture.id),
          { id: selectedCapture.id, url: selectedCapture.url, name: selectedCapture.name },
        ],
        evidenceMediaIds: [...new Set([...(item.evidenceMediaIds || []), selectedCapture.id])],
      }),
    })
    try {
      const saved = await saveFeatureData({ checklists: next })
      setProjectChecklists(saved.checklists || next)
      setCaptureStatus('Photo attached to task.')
      window.setTimeout(() => setCaptureStatus(''), 2200)
    } catch (err) {
      setError(err.message || 'Could not attach photo.')
    }
  }

  const syncOfflineCaptures = async () => {
    if (!navigator.onLine || !authToken) return
    const queued = await getOfflineCaptures()
    if (queued.length === 0) return
    const activeCompanyId = authUser?.companyId || authCompany?.id || companyInviteId
    for (const item of queued) {
      const form = new FormData()
      form.append('file', item.blob, `${item.type}-${Date.now()}.${item.type === 'video' ? 'webm' : 'jpg'}`)
      form.append('type', item.type)
      form.append('name', item.name)
      if (item.stage) form.append('stage', item.stage)
      if (item.tags) form.append('tags', item.tags.join(','))
      if (item.annotation) form.append('annotation', JSON.stringify(item.annotation))
      if (item.location) {
        form.append('latitude', String(item.location.latitude))
        form.append('longitude', String(item.location.longitude))
        form.append('locationAccuracy', String(item.location.accuracy))
      }
      try {
        const response = await fetch(`/api/walks/${item.sessionId}/media${activeCompanyId ? `?company=${encodeURIComponent(activeCompanyId)}` : ''}`, {
          method: 'POST',
          headers: authHeaders,
          body: form,
        })
        if (response.status === 401) {
          clearAuthSession()
          setError('Session expired. Please sign in again.')
          break
        }
        if (response.ok) {
          await deleteOfflineCapture(item.id)
        } else {
          setError(`Offline capture sync will retry: ${(await response.json().catch(() => null))?.error || 'upload failed'}`)
        }
      } catch {
        setError('Offline capture sync will retry when the connection is stable.')
      }
    }
    const remaining = await getOfflineCaptures()
    setOfflineQueue(remaining)
    localStorage.setItem('walk-offline-queue', JSON.stringify(remaining.map(item => ({ ...item, blob: null }))))
    if (remaining.length === 0) setError('Offline captures synced successfully.')
  }

  useEffect(() => {
    if (!authToken) return
    const activeCompanyId = authUser?.companyId || authCompany?.id || companyInviteId
    fetch(`/api/feature-data${activeCompanyId ? `?company=${encodeURIComponent(activeCompanyId)}` : ''}`, { headers: authHeaders })
      .then(response => {
        if (response.status === 401) {
          clearAuthSession()
          throw new Error('Session expired. Please sign in again.')
        }
        return response.ok ? response.json() : Promise.reject(new Error('Could not load field tools'))
      })
      .then(data => {
        setFeatureTasks(data.tasks || [])
        setFeatureTemplates((data.templates || []).map(item => ({ ...item, items: Array.isArray(item.items) ? item.items : [] })))
        setClientAccess(data.clientAccess || [])
        setAgreements((data.agreements || []).map(item => ({ ...item, fields: Array.isArray(item.fields) ? item.fields : [], photoIds: Array.isArray(item.photoIds) ? item.photoIds : [] })))
        setMeasurements(data.measurements || [])
        setTranslations(data.translations || [])
        setProjectChecklists((data.checklists || []).map(item => ({ ...item, items: Array.isArray(item.items) ? item.items : [] })))
        setProposals(data.proposals || [])
        setReports(data.reports || [])
        setAgreementTemplates(data.agreementTemplates || [])
      })
      .catch(err => {
        if (err.message === 'Session expired. Please sign in again.') {
          setError(err.message)
        }
      })
  }, [authToken, authUser?.companyId, authCompany?.id, companyInviteId])

  useEffect(() => {
    if (!clientAccessToken) return
    fetch(`/api/client-access/${encodeURIComponent(clientAccessToken)}`)
      .then(response => response.ok ? response.json() : Promise.reject(new Error('Client access link is invalid or inactive')))
      .then(setClientAccessData)
      .catch(err => setError(err.message))
  }, [clientAccessToken])

  useEffect(() => {
    const handleOnline = () => setIsOnline(true)
    const handleOffline = () => setIsOnline(false)
    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
    }
  }, [])

  useEffect(() => {
    if (isOnline) syncOfflineCaptures()
  }, [isOnline, authToken])

  useEffect(() => {
    if (authUser?.platformRole !== 'platform_admin') return
    openMaintenance()
  }, [authUser?.platformRole])

  const reportSubtotal = reportDraft.lineItems.reduce((total, item) =>
    total + (Number(item.quantity) || 0) * (Number(item.rate) || 0), 0)
  const reportTax = reportDraft.taxMode === 'manual'
    ? Number(reportDraft.manualTax) || 0
    : reportSubtotal * ((Number(reportDraft.taxPercent) || 0) / 100)
  const reportTotal = reportDraft.taxMode === 'manual' && Number(reportDraft.manualTotal) > 0
    ? Number(reportDraft.manualTotal)
    : reportSubtotal + reportTax
  const currency = value => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(value || 0)

  const openReportBuilder = () => {
    setReportDraft(current => ({
      ...current,
      title: current.title || `${project?.name || 'Job'} Report`,
      clientName: current.clientName || '',
      photoIds: captures.filter(item => item.type === 'photo').map(item => item.id),
    }))
    setShowFeatureHub(false)
    setShowReportModal(true)
  }

  const generateWalkReport = async () => {
    const reportDate = new Date().toLocaleString()
    const escaped = value => String(value)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
    const selectedPhotos = captures.filter(item => reportDraft.photoIds.includes(item.id) && item.type === 'photo')
    const captureRows = selectedPhotos.map((item, index) => {
      const comments = (item.comments || []).map(comment => `<li>${escaped(comment.text)}</li>`).join('')
      return `<article><h3>${index + 1}. ${escaped(item.name)}</h3><img src="${item.url}" alt="${escaped(item.name)}"><p>${escaped(formatLocation(item))}</p>${comments ? `<ul>${comments}</ul>` : ''}</article>`
    }).join('')
    const checklistRows = activeProjectChecklists.map(list => {
      const rows = list.items.map(item => {
        const evidenceNames = (item.evidenceMediaIds || [])
          .map(mediaId => captures.find(capture => capture.id === mediaId)?.name)
          .filter(Boolean)
        return `<li>[${item.completed ? 'x' : ' '}] ${escaped(item.text)}${evidenceNames.length ? ` — Evidence: ${evidenceNames.map(escaped).join(', ')}` : ''}</li>`
      }).join('')
      return `<section><h2>${escaped(list.name)}</h2><ul>${rows}</ul></section>`
    }).join('')
    const measurementRows = activeProjectMeasurements.length
      ? `<section><h2>Camera measurements</h2><ul>${activeProjectMeasurements.map(item => `<li>${escaped(item.label)} — ${item.distance ?? item.label} ${escaped(item.unit || '')}</li>`).join('')}</ul></section>`
      : ''
    const customRows = reportDraft.customFields
      .filter(field => field.label.trim() || field.value.trim())
      .map(field => `<p><strong>${escaped(field.label)}:</strong> ${escaped(field.value)}</p>`).join('')
    const lineItemRows = reportDraft.lineItems
      .filter(item => item.description.trim())
      .map(item => `<tr><td>${escaped(item.description)}</td><td>${Number(item.quantity) || 0}</td><td>${currency(Number(item.rate) || 0)}</td><td>${currency((Number(item.quantity) || 0) * (Number(item.rate) || 0))}</td></tr>`).join('')
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>${escaped(reportDraft.title || 'Job Report')}</title><style>@page{size:auto;margin:16mm}body{font-family:Arial,sans-serif;color:#172033;margin:0}header{display:flex;justify-content:space-between;border-bottom:3px solid #f59e0b;padding-bottom:16px}h1{margin:0 0 4px;font-size:26px}.client{background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;margin:18px 0;padding:14px}.meta{color:#64748b}.totals{margin-left:auto;width:310px;border-collapse:collapse}.totals td{padding:6px 0}.totals td:last-child{text-align:right}.price-table{width:100%;border-collapse:collapse;margin:18px 0}.price-table th,.price-table td{border:1px solid #dfe4ea;padding:9px;text-align:left}.price-table th{background:#0f172a;color:white}article,section{break-inside:avoid;border-bottom:1px solid #edf1f6;padding:12px 0}article img{max-width:100%;max-height:340px;object-fit:contain;border-radius:8px;background:#0f172a}li{margin:6px 0}.grand-total{font-size:18px;font-weight:900;border-top:2px solid #172033!important}@media print{button{display:none}}</style></head><body><header><div><h1>${escaped(reportDraft.title || 'Job Report')}</h1><div class="meta">${escaped(project?.name || 'Unknown project')} · ${escaped(project?.number || 'No project number')}</div></div><div class="meta">${escaped(reportDate)}</div></header><section class="client"><strong>Client</strong><p>${escaped(reportDraft.clientName || 'Not provided')}<br>${escaped(reportDraft.clientEmail)} ${escaped(reportDraft.clientPhone)}<br>${escaped(reportDraft.clientAddress)}</p>${customRows}<p>${escaped(reportDraft.notes)}</p></section><table class="price-table"><thead><tr><th>Description</th><th>Qty</th><th>Rate</th><th>Amount</th></tr></thead><tbody>${lineItemRows || '<tr><td colspan="4">No line items</td></tr>'}</tbody></table><table class="totals"><tr><td>Subtotal</td><td>${currency(reportSubtotal)}</td></tr><tr><td>Tax${reportDraft.taxMode === 'automatic' ? ` (${Number(reportDraft.taxPercent) || 0}%)` : ' (manual)'}</td><td>${currency(reportTax)}</td></tr><tr class="grand-total"><td>Total</td><td>${currency(reportTotal)}</td></tr></table>${checklistRows}${measurementRows}<section><h2>Photos</h2>${captureRows || '<p>No photos selected.</p>'}</section></body></html>`
    const reportHtml = authCompany?.logoUrl
      ? html.replace('<header><div>', `<header><div style="display:flex;align-items:center;gap:14px"><img src="${authCompany.logoUrl}" alt="Company logo" style="width:64px;height:64px;object-fit:contain"><div>`)
        .replace('</div><div class="meta">', '</div></div><div class="meta">')
      : html
    const printWindow = window.open('', '_blank')
    if (printWindow) {
      printWindow.document.open()
      printWindow.document.write(reportHtml)
      printWindow.document.close()
      printWindow.focus()
      printWindow.setTimeout(() => printWindow.print(), 500)
    }

    const report = {
      id: String(Date.now()),
      projectId,
      ...reportDraft,
      subtotal: reportSubtotal,
      tax: reportTax,
      total: reportTotal,
      createdAt: new Date().toISOString(),
    }
    const next = [...reports, report]
    const saved = await saveFeatureData({ reports: next })
    setReports(saved.reports || next)
    setShowReportModal(false)
    setCaptureStatus('Report ready — choose Save as PDF in the print dialog.')
    window.setTimeout(() => setCaptureStatus(''), 4000)
  }

  const emailReport = () => {
    if (!reportDraft.clientEmail) {
      setError('Enter the client email before sending the report.')
      return
    }
    const subject = encodeURIComponent(`${reportDraft.documentType || 'report'}: ${reportDraft.title || project?.name || 'Project update'}`)
    const body = encodeURIComponent(
      `Hi ${reportDraft.clientName || ''},\n\nAttached is the ${reportDraft.documentType || 'report'} for ${project?.name || 'your project'}.\n\nTotal: ${currency(reportTotal)}\n\n${reportDraft.notes || ''}`,
    )
    window.location.href = `mailto:${encodeURIComponent(reportDraft.clientEmail)}?subject=${subject}&body=${body}`
  }

  const addComment = async event => {
    event.preventDefault()
    if (!selectedCapture || !comment.trim()) return
    const activeCompanyId = authUser?.companyId || authCompany?.id || companyInviteId
    const response = await fetch(`/api/walks/${sessionId}/media/${selectedCapture.id}/comments${activeCompanyId ? `?company=${encodeURIComponent(activeCompanyId)}` : ''}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
      text: comment.trim(),
      x: marker?.x ?? null,
      y: marker?.y ?? null,
      videoTime: marker?.videoTime ?? null,
      }),
    })
    if (!response.ok) {
      const data = await response.json()
      if (response.status === 401) {
        clearAuthSession()
        setError('Please sign in again.')
        return
      }
      setError(data.error || 'Could not add comment.')
      return
    }
    setComment('')
    setMarker(null)
    await openWalk(sessionId)
  }

  if (clientAccessToken) {
    return (
      <div className="client-access-screen">
        <header className="client-access-header">
          <div className="auth-hero-mark">W</div>
          <div><span>Client project access</span><strong>{clientAccessData?.project?.name || 'Loading live project…'}</strong></div>
        </header>
        {error && <div className="client-access-error">{error}</div>}
        {clientAccessData && (
          <main className="client-access-main">
            <div className="client-access-meta">
              <strong>{clientAccessData.project.name}</strong>
              <span>{clientAccessData.project.number || 'No project number'} · {clientAccessData.project.location || 'No location'}</span>
            </div>
            {activeLiveSession && (
              <button type="button" className="live-walk-banner" onClick={async () => openWalk(activeLiveSession.id)}>
                <span>LIVE</span>
                <strong>{activeLiveSession.title}</strong>
                <small>Following captures in real time</small>
              </button>
            )}
            <div className="client-access-walks">
              {(clientAccessData.sessions || []).map(session => (
                <article key={session.id}>
                  <h2>{session.title}</h2>
                  {session.latestUpdate && <p>Last update {formatRecordedDate(session.latestUpdate)}</p>}
                  <div className="client-access-media">
                    {(session.media || []).map(media => media.type === 'photo'
                      ? <img key={media.id} src={media.url} alt={media.name} onError={retryMediaLoad} />
                      : <video key={media.id} src={media.url} controls onError={retryMediaLoad} />)}
                  </div>
                </article>
              ))}
              {(clientAccessData.sessions || []).length === 0 && <p>No project updates have been shared yet.</p>}
            </div>
          </main>
        )}
      </div>
    )
  }

  if (authToken && authUser?.platformRole === 'platform_admin') {
    return (
      <div className="platform-maintenance">
        <header className="maintenance-topbar">
          <div className="maintenance-brand"><div>W</div><strong>WalkAndTalk Maintenance</strong></div>
          <button type="button" onClick={logout}>Sign out</button>
        </header>
        <main className="maintenance-console">
          <aside className="maintenance-nav">
            <strong>Platform</strong>
            <button className="active">Overview</button>
            <button>Companies</button>
            <button>Users</button>
            <button>Feature plans</button>
          </aside>
          <section className="maintenance-content">
            <h1>Platform maintenance</h1>
            {maintenanceStatus && (
              <div className="maintenance-status-grid">
                <div><span>Status</span><strong>{maintenanceStatus.status}</strong></div>
                <div><span>Companies</span><strong>{maintenanceStatus.companies}</strong></div>
                <div><span>Users</span><strong>{maintenanceStatus.users}</strong></div>
                <div><span>Storage</span><strong>{maintenanceStatus.storage || 'JSON files'}</strong></div>
              </div>
            )}
            <h2>Company invite limits</h2>
            <div className="maintenance-company-list">
              {maintenanceCompanies.map(company => (
                <div key={company.id}>
                  <div>
                    <strong>{company.name}</strong>
                    <span>{company.invitesUsed} invited of {company.inviteLimit}</span>
                  </div>
                  <label>
                    Max invites
                    <input
                      type="number"
                      min="0"
                      max="1000"
                      value={company.inviteLimit}
                      onChange={event => setMaintenanceCompanies(current => current.map(item =>
                        item.id === company.id ? { ...item, inviteLimit: Number(event.target.value) } : item
                      ))}
                      onBlur={event => updateCompanyInviteLimit(company.id, Number(event.target.value))}
                    />
                  </label>
                </div>
              ))}
            </div>
            <h2>Implementation plans</h2>
            <div className="maintenance-plan-list">
              {maintenancePlans.map(plan => {
                const completedFeatures = plan.completedFeatures || []
                return (
                  <div className="maintenance-plan" key={plan.id}>
                    <div>
                      <strong>{plan.name}</strong>
                      <select value={plan.status} onChange={event => updateMaintenancePlan(plan.id, { status: event.target.value })}>
                        <option value="available">Available</option>
                        <option value="testing">Testing</option>
                        <option value="planned">Planned</option>
                      </select>
                    </div>
                    <div className="maintenance-progress">
                      <div className="maintenance-progress-track">
                        <div className="maintenance-progress-fill" style={{ width: `${plan.progress}%` }} />
                      </div>
                      <span>{plan.progress}% complete</span>
                    </div>
                    <ul>
                      {plan.features.map(feature => {
                        const checked = completedFeatures.includes(feature)
                        return (
                          <li key={feature}>
                            <label>
                              <input type="checkbox" checked={checked} onChange={() => {
                                const next = checked
                                  ? completedFeatures.filter(item => item !== feature)
                                  : [...completedFeatures, feature]
                                updateMaintenancePlan(plan.id, { completedFeatures: next })
                              }} />
                              <span>{feature}</span>
                            </label>
                          </li>
                        )
                      })}
                    </ul>
                  </div>
                )
              })}
            </div>
          </section>
        </main>
      </div>
    )
  }

  if (!authToken) {
    return (
      <div className="auth-screen">
        {captureStatus && <div className="capture-status" role="status">{captureStatus}</div>}
        <div className="auth-orb auth-orb-one" />
        <div className="auth-orb auth-orb-two" />
        <div className="auth-hero">
          <div className="auth-hero-mark">W</div>
          <div className="auth-hero-copy">
            <span>Walk. Capture. Review.</span>
            <h1>Bring the field back to your team.</h1>
            <p>Photos, videos, GPS locations, and marked comments in one beautiful work-site timeline.</p>
          </div>
          <div className="auth-feature-row">
            <span>GPS locations</span>
            <span>Photo timeline</span>
            <span>Video captures</span>
          </div>
          <div className="auth-feature-grid tier-grid">
            <div>
              <span className="tier-status available">Available</span>
              <strong>Starter</strong>
              <ul>
                <li>Timestamped photos and videos</li>
                <li>Auto-organized project history</li>
                <li>GPS work-site locations</li>
                <li>Offline capture with auto-sync</li>
              </ul>
            </div>
            <div>
              <span className="tier-status testing">Testing</span>
              <strong>Professional</strong>
              <ul>
                <li>Real-time job tracking</li>
                <li>Standard team checklists</li>
                <li>Assign tasks across crews</li>
                <li>Multiple jobs on one map</li>
                <li>Live job updates and comments</li>
              </ul>
            </div>
            <div>
              <span className="tier-status planned">Planned</span>
              <strong>Enterprise</strong>
              <ul>
                <li>Unlimited workflow templates</li>
                <li>Unlimited job reports</li>
                <li>Room measurement tools</li>
                <li>Agreements to sign and store</li>
                <li>Auto-translated communication</li>
              </ul>
            </div>
          </div>
        </div>
        <form className="auth-card" onSubmit={submitAuth}>
          <div className="auth-card-brand">
            <div className="auth-logo">W</div>
            <div>
              <strong>WalkAndTalk</strong>
              <span>{authMode === 'join' ? companyInviteName || 'Company invite' : 'Secure company access'}</span>
            </div>
          </div>
          <h2>{authMode === 'register' ? 'Create your company' : authMode === 'join' ? 'Join the team' : 'Welcome back'}</h2>
          <p className="auth-subtitle">
            {authMode === 'register'
              ? 'Create your company and admin account.'
              : authMode === 'join'
                ? `Join ${companyInviteName || 'your company'}`
                : 'Sign in to your company.'}
          </p>
          {authMode === 'register' && (
            <label>Company name<input required value={authForm.companyName} onChange={event => setAuthForm({ ...authForm, companyName: event.target.value })} /></label>
          )}
          {(authMode === 'register' || authMode === 'join') && (
            <label>Your name<input required value={authForm.name} onChange={event => setAuthForm({ ...authForm, name: event.target.value })} /></label>
          )}
          <label>Email<input required type="email" value={authForm.email} onChange={event => setAuthForm({ ...authForm, email: event.target.value })} /></label>
          <label>Password<input required type="password" minLength={8} value={authForm.password} onChange={event => setAuthForm({ ...authForm, password: event.target.value })} /></label>
          {error && <div className="auth-error">{error}</div>}
          <button className="primary auth-submit" type="submit">
            {authMode === 'register' ? 'Create company' : authMode === 'join' ? 'Join company' : 'Sign in'}
          </button>
          {authMode !== 'join' && (
            <button type="button" className="auth-switch" onClick={() => {
              setAuthMode(current => current === 'login' ? 'register' : 'login')
              setError('')
            }}>
              {authMode === 'register' ? 'Already have an account? Sign in' : 'New company? Create an account'}
            </button>
          )}
        </form>
      </div>
    )
  }

  return (
    <div className={`app-shell ${isInstalledApp ? 'pwa-shell' : 'browser-shell'} ${isInstalledApp ? `pwa-view-${pwaView}` : ''} ${isInstalledApp && pwaView === 'camera' ? 'pwa-camera-active' : ''} ${isInstalledApp && pwaMenuOpen ? 'pwa-menu-open' : ''} ${!isInstalledApp && !sessionId ? 'map-active' : ''}`}>
      {isLoading && (
        <div className="loading-overlay" role="status" aria-label="Loading">
          <div className="loading-w">W</div>
        </div>
      )}
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">{authCompany?.logoUrl ? <img src={authCompany.logoUrl} alt={authCompany.name || 'Company'} onError={retryMediaLoad} /> : 'W'}</div>
          <div>
            <strong>WalkAndTalk</strong>
            <span>Work-site field capture</span>
          </div>
        </div>
        <div className="topbar-actions">
          {isInstalledApp && (
            <button
              type="button"
              className="pwa-mode-button"
              onClick={() => setPwaView(current =>
                current === 'map' ? 'camera' : current === 'camera' ? 'captures' : 'map'
              )}
            >
              {pwaView === 'map' ? 'Camera' : pwaView === 'camera' ? 'Captures' : 'Map'}
            </button>
          )}
          <div className="current-account">
            <strong>{authCompany?.name || 'Company'}</strong>
            <span>{authUser?.name || authUser?.email}</span>
          </div>
          {authUser?.role === 'admin' && authUser?.companyId && (
            <button
              type="button"
              className="invite-button"
              onClick={async () => {
                const inviteUrl = `${window.location.origin}/?company=${encodeURIComponent(authUser.companyId)}`
                try {
                  await navigator.clipboard.writeText(inviteUrl)
                  setError('')
                } catch {
                  window.prompt('Copy this company invite link:', inviteUrl)
                }
              }}
            >
              Copy invite link
            </button>
          )}
          {project && <button type="button" className="report-button" onClick={openReportBuilder}>Report</button>}
          <button
            type="button"
            className={`notification-button ${notifications.length > 0 ? 'unread' : ''}`}
            onClick={() => setShowNotifications(current => !current)}
            title="Comment notifications"
          >
            Notifications
            {notifications.length > 0 && <span>{notifications.length}</span>}
          </button>
          <button className="primary" onClick={openNewProject}>+ New project</button>
          {authUser?.role === 'admin' && (
            <button type="button" className="add-user-button" onClick={() => setShowUserModal(true)}>+ User</button>
          )}
          {authUser?.platformRole === 'platform_admin' && (
            <button type="button" className="maintenance-button" onClick={openMaintenance}>Maintenance</button>
          )}
          <button type="button" className="logout-button" onClick={logout}>Sign out</button>
        </div>
        {showNotifications && (
          <div className="notification-panel">
            <h3>Comment notifications</h3>
            {notifications.length === 0 ? (
              <p>No unread comments.</p>
            ) : notifications.map(notification => (
              <button
                type="button"
                key={notification.id}
                onClick={async () => {
                  const activeCompanyId = authUser?.companyId || authCompany?.id || companyInviteId
                  await fetch(`/api/notifications/${notification.id}/seen${activeCompanyId ? `?company=${encodeURIComponent(activeCompanyId)}` : ''}`, { method: 'POST', headers: authHeaders })
                  setNotifications(current => current.filter(item => item.id !== notification.id))
                  openWalk(notification.walkId)
                  setShowNotifications(false)
                }}
              >
                <strong>{notification.text}</strong>
                <span>{formatRecordedDate(notification.createdAt)}</span>
              </button>
            ))}
          </div>
        )}
      </header>

      <nav className="projectbar">
        <label>Project</label>
        <select value={projectId} onChange={event => {
          setProjectId(event.target.value)
          setSessionId('')
          setCaptures([])
          setSelectedCapture(null)
        }}>
          {projects.map(item => <option key={item.id} value={item.id}>{item.number ? `${item.number} — ` : ''}{item.name}</option>)}
        </select>
        {project?.location && <span className="location">{project.location}</span>}
        {activeLiveSession && <span className="project-live-indicator"><i />Live walk in progress</span>}
        {project?.group && <span className="project-chip">Group: {project.group}</span>}
        {project?.board && <span className="project-chip">Board: {project.board}</span>}
        {(project?.labels || []).map(label => <span className="project-label" key={label}>{label}</span>)}
        {project && <button type="button" className="project-edit-button" onClick={editSelectedProject}>Edit project</button>}
      </nav>

      {error && <div className="error">{error}</div>}

      {liveFollowerActive && (
        <div className="live-manager-view">
          <div className="live-manager-pulse">LIVE</div>
          <div>
            <strong>{activeLiveSession.title}</strong>
            <span>{activeLiveSession.liveLocation
              ? `GPS ${activeLiveSession.liveLocation.latitude.toFixed(5)}, ${activeLiveSession.liveLocation.longitude.toFixed(5)}`
              : 'Crew is broadcasting live'}</span>
          </div>
          <button type="button" onClick={() => openWalk(activeLiveSession.id)}>
            Following live · opens latest capture
          </button>
        </div>
      )}

      {isInstalledApp && pwaMenuOpen && (
        <div className="pwa-menu" onMouseDown={event => event.target === event.currentTarget && setPwaMenuOpen(false)}>
          <div className="pwa-menu-sheet">
            <div className="pwa-menu-heading">
              <div>
                <span>{authCompany?.name || 'WalkAndTalk'}</span>
                <strong>{authUser?.name || authUser?.email}</strong>
              </div>
              <button type="button" onClick={() => setPwaMenuOpen(false)}>Close</button>
            </div>
            <div className="pwa-menu-project">
              <label>Project</label>
              <select value={projectId} onChange={event => {
                setProjectId(event.target.value)
                setSessionId('')
                setCaptures([])
                setSelectedCapture(null)
              }}>
                {projects.map(item => <option key={item.id} value={item.id}>{item.number ? `${item.number} — ` : ''}{item.name}</option>)}
              </select>
              {project && (
                <div className="pwa-project-meta">
                  {project.group && <span>{project.group}</span>}
                  {project.board && <span>{project.board}</span>}
                  {(project.labels || []).map(label => <span key={label}>{label}</span>)}
                </div>
              )}
            </div>
            <div className="pwa-menu-actions">
              <button type="button" onClick={() => { setPwaView('camera'); setPwaMenuOpen(false) }}><span>C</span>Camera</button>
              <button type="button" onClick={() => { setPwaView('captures'); setPwaMenuOpen(false) }}><span>P</span>Captures</button>
              <button type="button" onClick={() => { setPwaView('map'); setPwaMenuOpen(false) }}><span>M</span>Map</button>
              <button type="button" onClick={() => { openFeatureTool('voice'); setPwaMenuOpen(false) }}><span>V</span>Voice</button>
              <button type="button" onClick={() => { openFeatureTool('tasks'); setPwaMenuOpen(false) }}><span>T</span>Tasks</button>
              <button type="button" onClick={() => { openFeatureTool('measurements'); setPwaMenuOpen(false) }}><span>M</span>Measure</button>
              <button type="button" onClick={() => { setShowClientShareModal(true); setPwaMenuOpen(false) }}><span>S</span>Client share</button>
              <button type="button" onClick={() => { openChecklistSetup(); setPwaMenuOpen(false) }}><span>C</span>Checklist</button>
              <button type="button" onClick={() => { openNewProject(); setPwaMenuOpen(false) }}><span>+</span>New project</button>
              {project && <button type="button" onClick={() => { openReportBuilder(); setPwaMenuOpen(false) }}><span>R</span>Report</button>}
              {authUser?.role === 'admin' && <button type="button" onClick={() => { setShowUserModal(true); setPwaMenuOpen(false) }}><span>U</span>Add user</button>}
              <button type="button" onClick={logout}><span>X</span>Sign out</button>
            </div>
            <div className="pwa-menu-walks">
              <div><strong>Walks</strong><button type="button" onClick={createSession} disabled={!project}>+ New</button></div>
              {sessions.map(item => (
                <button type="button" key={item.id} className={sessionId === item.id ? 'active' : ''} onClick={() => { openWalk(item.id); setPwaMenuOpen(false) }}>
                  <strong>{item.title}</strong>
                  <span>{item.mediaCount || 0} captures</span>
                </button>
              ))}
            </div>
            {activeProjectChecklists.length > 0 && (
              <div className="pwa-menu-checklists">
                <div><strong>Project checklists</strong><span>Saved</span></div>
                {activeProjectChecklists.map(list => (
                  <article key={list.id}>
                    <div><strong>{list.name}</strong><button type="button" onClick={() => { openChecklistSetup(list); setPwaMenuOpen(false) }}>Edit</button><button type="button" onClick={() => deleteProjectChecklist(list.id)}>Delete</button></div>
                    {list.items.map(item => (
                      <div className="pwa-menu-checklist-task" key={item.id}>
                        <label>
                          <input type="checkbox" checked={item.completed} onChange={() => toggleProjectChecklistItem(list.id, item.id)} />
                          <span>{item.text}{item.evidence !== 'none' && <small>{item.evidence}</small>}</span>
                        </label>
                        {item.link && <a href={item.link} target="_blank" rel="noreferrer">Open task link</a>}
                        {getTaskEvidenceMedia(item).length > 0 && (
                          <div className="checklist-evidence-thumbs">
                            {getTaskEvidenceMedia(item).map(media => (
                              <img key={media.id} src={media.url} alt={media.name || 'Attached task photo'} onError={retryMediaLoad} />
                            ))}
                          </div>
                        )}
                        <button type="button" disabled={!selectedCapture || selectedCapture.type !== 'photo'} onClick={() => attachPhotoToChecklistTask(list.id, item.id)}>Attach photo</button>
                      </div>
                    ))}
                  </article>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      <main className="workspace">
        <aside className="feature-sidebar">
          <div className="feature-sidebar-heading">
            <span>Field tools</span>
            <strong>Features</strong>
          </div>
          <button type="button" onClick={openReportBuilder}><span>R</span>Job reports</button>
          <button type="button" onClick={() => openChecklistSetup()}><span>C</span>Checklists</button>
          <button type="button" onClick={() => openFeatureTool('voice')}><span>V</span>Voice proposals</button>
          <button type="button" onClick={() => openFeatureTool('tasks')}><span>T</span>Crew tasks</button>
          <button type="button" onClick={() => openTemplateEditor()}><span>W</span>Workflow templates</button>
          <button type="button" onClick={() => setShowClientShareModal(true)}><span>A</span>Client access</button>
          <button type="button" onClick={() => openFeatureTool('measurements')}><span>M</span>Measurements</button>
          <button type="button" onClick={() => openAgreementBuilder()}><span>S</span>Agreements</button>
          <button type="button" onClick={() => openFeatureTool('translation')}><span>L</span>Translation</button>
          <button type="button" onClick={() => openFeatureTool('offline')}><span>O</span>Offline sync</button>
          <button type="button" onClick={() => openFeatureTool('branding')}><span>B</span>Branding</button>
        </aside>

        <aside className="sessions">
          <div className="section-heading">
            <h2>Walks</h2>
            {selectedCapture && (
              <button type="button" onClick={() => setShowCommentDrawer(true)}>Comments</button>
            )}
            <button onClick={createSession} disabled={!project}>+ New walk</button>
          </div>
          {sessions.map(item => (
            <div key={item.id} className={`session-row ${sessionId === item.id ? 'active' : ''}`}>
              <button
                className="session-item"
                onClick={() => openWalk(item.id)}
              >
                <strong>{item.title}</strong>
                <span>{formatRecordedDate(item.createdAt)} · {item.mediaCount || 0} captures · {item.viewedAt ? 'Viewed' : 'Not viewed'}</span>
              </button>
              <button
                type="button"
                className="remove-walk"
                title="Remove walk"
                onClick={() => deleteWalk(item.id)}
              >
                Remove
              </button>
            </div>
          ))}
          {sessions.length === 0 && <p className="empty">No walks yet. Start a new walk for this project.</p>}
          <div className="saved-checklists">
            <div className="saved-checklists-heading">
              <strong>Project checklists</strong>
              <button type="button" onClick={() => openChecklistSetup()}>+ New</button>
            </div>
            {activeProjectChecklists.length === 0 ? (
              <p>No checklists assigned to this project.</p>
            ) : activeProjectChecklists.map(list => (
              <article key={list.id}>
                <div>
                  <strong>{list.name}</strong>
                  <span>{list.items.filter(item => item.completed).length}/{list.items.length}</span>
                </div>
                <div className="saved-checklist-actions">
                  <button type="button" onClick={() => openChecklistSetup(list)}>Edit</button>
                  <button type="button" onClick={() => deleteProjectChecklist(list.id)}>Delete</button>
                </div>
                {list.items.map(item => (
                  <div className="saved-checklist-task" key={item.id}>
                    <label>
                      <input type="checkbox" checked={item.completed} onChange={() => toggleProjectChecklistItem(list.id, item.id)} />
                      <span className={item.completed ? 'done' : ''}>{item.text}</span>
                    </label>
                    {item.evidence !== 'none' && <small>{item.evidence === 'either' ? 'Photo/video required' : `${item.evidence} required`}</small>}
                    {item.link && <a href={item.link} target="_blank" rel="noreferrer">Open task link</a>}
                    {(item.evidenceMediaIds || []).length > 0 && <small>{item.evidenceMediaIds.length} photo/video attached</small>}
                    {getTaskEvidenceMedia(item).length > 0 && (
                      <div className="checklist-evidence-thumbs">
                        {getTaskEvidenceMedia(item).map(media => (
                          <img key={media.id} src={media.url} alt={media.name || 'Attached task photo'} onError={retryMediaLoad} />
                        ))}
                      </div>
                    )}
                    <button type="button" disabled={!selectedCapture || selectedCapture.type !== 'photo'} onClick={() => attachPhotoToChecklistTask(list.id, item.id)}>Attach selected photo</button>
                  </div>
                ))}
              </article>
            ))}
          </div>
          {isInstalledApp && captures.length > 0 && (
            <div className="pwa-capture-list">
              <h3>Selected walk captures</h3>
              {captures.map(item => (
                <button
                  type="button"
                  key={item.id}
                  className={`pwa-capture-thumb ${selectedCapture?.id === item.id ? 'active' : ''}`}
                  onClick={() => { setSelectedCapture(item); setMarker(null); setShowCommentDrawer(true); setPwaView('captures') }}
                >
                  {item.type === 'photo'
                    ? <img src={item.url} alt={item.name} onError={retryMediaLoad} />
                    : <video src={item.url} muted preload="metadata" onError={retryMediaLoad} />}
                  <span>{item.type === 'photo' ? 'Photo' : 'Video'}</span>
                </button>
              ))}
            </div>
          )}
        </aside>

        <section className="capture">
          {isInstalledApp && pwaView === 'camera' ? (
            <>
              <div className="location-status" role="status">
                <span>{locationStatus}</span>
                <button type="button" onClick={refreshLocation}>Refresh GPS</button>
              </div>
              <div className="capture-context-bar">
                <select value={captureStage} onChange={event => setCaptureStage(event.target.value)} aria-label="Capture stage">
                  <option value="before">Before</option>
                  <option value="progress">Progress</option>
                  <option value="after">After</option>
                </select>
                <input value={captureTags} onChange={event => setCaptureTags(event.target.value)} placeholder="Photo tags, comma separated" />
                <button type="button" onClick={scanCameraText}>Scan text</button>
              </div>
              {captureReview && (
                <div
                  className="capture-review-card"
                  onTouchStart={event => { reviewSwipeStartRef.current = event.touches[0].clientX }}
                  onTouchEnd={finishCaptureReviewSwipe}
                >
                  <button type="button" className="capture-review-preview" onClick={async () => {
                    await openWalk(captureReview.sessionId)
                    setSelectedCapture(captureReview)
                    setPwaView('captures')
                    setCaptureReview(null)
                  }}>
                    {captureReview.type === 'photo'
                      ? <img src={captureReview.url} alt={captureReview.name} onError={retryMediaLoad} />
                      : <video src={captureReview.url} muted playsInline preload="metadata" onError={retryMediaLoad} />}
                  </button>
                  <div>
                    <strong>{captureReview.type === 'video' ? 'Video saved' : 'Photo saved'}</strong>
                    <span>Swipe ← remove · → keep · tap to view</span>
                  </div>
                  <button type="button" onClick={() => setCaptureReview(null)} aria-label="Keep photo">✓</button>
                </div>
              )}
              <div className="camera">
                <video ref={videoRef} className={nightVision ? 'night-vision' : ''} muted playsInline />
                {measurementMode && (
                  <div className="measurement-overlay" onClick={handleMeasurementTap}>
                    <svg viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">
                      {(measurementCalibrationMode ? calibrationPoints : measurementPoints).length === 2 && (
                        <line className="measurement-target-line" x1={(measurementCalibrationMode ? calibrationPoints : measurementPoints)[0].x} y1={(measurementCalibrationMode ? calibrationPoints : measurementPoints)[0].y} x2={(measurementCalibrationMode ? calibrationPoints : measurementPoints)[1].x} y2={(measurementCalibrationMode ? calibrationPoints : measurementPoints)[1].y} />
                      )}
                    </svg>
                    {(measurementCalibrationMode ? calibrationPoints : measurementPoints).map((point, index) => ({ ...point, key: `m-${index}`, kind: 'target' })).map(point => (
                      <span key={point.key} className={`measurement-point ${point.kind}`} style={{ left: `${point.x * 100}%`, top: `${point.y * 100}%` }} />
                    ))}
                    {!measurementCalibrationMode && measurementPoints.length === 2 && (
                      <span
                        className="measurement-line-label"
                        style={{
                          left: `${((measurementPoints[0].x + measurementPoints[1].x) / 2) * 100}%`,
                          top: `${((measurementPoints[0].y + measurementPoints[1].y) / 2) * 100}%`,
                        }}
                      >
                        ≈ {measuredDistance.toFixed(2)} {measurementUnit}
                      </span>
                    )}
                    <div className="measurement-prompt">
                      {measurementCalibrationMode
                        ? calibrationPoints.length < 2
                          ? 'Tap both ends of a known object'
                          : 'Enter the real length below'
                        : measurementPoints.length < 2
                          ? measurementCalibration ? 'Tap both ends to measure' : 'Calibrate first for accurate measurements'
                          : measurementCalibration
                            ? `${measuredDistance.toFixed(2)} ${measurementUnit}`
                            : 'Calibration required'}
                    </div>
                  </div>
                )}
                {cameraOn && (
                  <button className="camera-fullscreen" type="button" onClick={() => enterFullscreen(videoRef.current)}>
                    Full screen
                  </button>
                )}
                {!cameraOn && (
                  <button className="start-camera" onClick={startCamera}>Start camera</button>
                )}
                {recording && <span className="recording">● Recording</span>}
                {recording && (
                  <span className="walk-mode-hint">Walk mode · tap photo anytime</span>
                )}
              </div>

              <div className="controls">
                <button className="capture-photo" onClick={takePhoto} disabled={!cameraOn || savingCapture} aria-label="Take photo">{savingCapture ? '…' : '●'}</button>
                <button
                  type="button"
                  className={`live-walk-button ${liveSharing ? 'active' : ''}`}
                  onClick={toggleLiveWalk}
                  aria-label={liveSharing ? 'Stop live walk' : 'Start live walk'}
                >
                  {liveSharing ? 'LIVE' : 'Go live'}
                </button>
                <button
                  type="button"
                  className={`camera-light-button ${nightVision ? 'active' : ''}`}
                  onClick={() => setNightVision(current => !current)}
                  disabled={!cameraOn}
                  aria-label="Toggle night vision"
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M20.2 14.4A8.5 8.5 0 0 1 9.6 3.8 8.6 8.6 0 1 0 20.2 14.4Z" />
                  </svg>
                </button>
                {torchSupported && (
                  <button
                    type="button"
                    className={`camera-light-button ${torchOn ? 'active' : ''}`}
                    onClick={toggleTorch}
                    aria-label="Toggle flashlight"
                  >
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M9 2h6l1 5-2 3v11a2 2 0 0 1-4 0V10L8 7l1-5Z" />
                      <path d="M5 6h3M16 6h3M4 2l3 3M20 2l-3 3" />
                    </svg>
                  </button>
                )}
                <button
                  type="button"
                  className={`camera-measure-button ${measurementMode ? 'active' : ''}`}
                  onClick={async () => {
                    if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
                      try {
                        await DeviceOrientationEvent.requestPermission()
                      } catch {
                        // Orientation remains optional; measurement reports an estimate without it.
                      }
                    }
                    setMeasurementMode(current => !current)
                    resetCameraMeasurement()
                  }}
                  disabled={!cameraOn}
                  aria-label="Measure with camera"
                >↔</button>
                {recording
                  ? <button className="stop-video" onClick={stopRecording}>■</button>
                  : <button className="capture-video" onClick={startRecording} disabled={!cameraOn || savingCapture}>●</button>}
              </div>
              {measurementMode && (
                <div className="measurement-panel">
                  <select value={measurementUnit} onChange={event => setMeasurementUnit(event.target.value)}>
                    <option value="ft">ft</option>
                    <option value="in">in</option>
                    <option value="m">m</option>
                    <option value="cm">cm</option>
                  </select>
                  {measurementCalibrationMode ? (
                    <>
                      <input type="number" min="0.01" step="0.01" value={calibrationLength} onChange={event => setCalibrationLength(event.target.value)} placeholder={`Known length (${measurementUnit})`} />
                      <button type="button" disabled={calibrationPoints.length !== 2 || Number(calibrationLength) <= 0} onClick={saveMeasurementCalibration}>Save scale</button>
                    </>
                  ) : (
                    <>
                      <span className="measurement-result">{measuredDistance ? `${measuredDistance.toFixed(2)} ${measurementUnit}` : measurementCalibration ? 'Tap two points' : 'Not calibrated'}</span>
                      <span className="lidar-status">{lidarAvailable ? 'AR depth device' : 'Calibration mode'}</span>
                      <button type="button" disabled={!measuredDistance || !measurementCalibration} onClick={saveCameraMeasurement}>Save</button>
                    </>
                  )}
                  <button type="button" onClick={resetCameraMeasurement}>Reset</button>
                  <button type="button" onClick={() => { setMeasurementCalibrationMode(current => !current); resetCameraMeasurement() }}>
                    {measurementCalibrationMode ? 'Measure' : 'Calibrate'}
                  </button>
                </div>
              )}

              {captures.length > 0 && (
                <div className="captures">
                  <h2>Captured media</h2>
                  {videoCaptures.length > 0 && (
                    <div className="media-group">
                      <h3>Videos</h3>
                      <div className="video-grid">
                        {videoCaptures.map(item => (
                          <div
                            key={item.id}
                            className={`submitted-video ${selectedCapture?.id === item.id ? 'active' : ''}`}
                            onClick={() => { setSelectedCapture(item); setMarker(null); setShowCommentDrawer(true) }}
                          >
                            <video src={item.url} controls preload="metadata" onError={retryMediaLoad} onDoubleClick={event => enterFullscreen(event.currentTarget)} />
                            <button type="button" className="video-fullscreen" onClick={event => {
                              event.stopPropagation()
                              enterFullscreen(event.currentTarget.previousElementSibling)
                            }}>Full screen</button>
                            <span>{item.name} · {item.comments?.length || 0}</span>
                            <small className="media-location">{formatLocation(item)} · {formatRecordedDate(item.capturedAt || item.createdAt)}</small>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  {photoCaptures.length > 0 && (
                    <div className="media-group">
                      <h3>Photos</h3>
                      <div className="photo-grid">
                        {photoCaptures.map(item => (
                          <button
                            key={item.id}
                            className={`submitted-photo ${selectedCapture?.id === item.id ? 'active' : ''}`}
                            onClick={() => { setSelectedCapture(item); setMarker(null); setShowCommentDrawer(true) }}
                          >
                            <img src={item.url} alt={item.name} onError={retryMediaLoad} />
                            <span>{item.name} · {item.comments?.length || 0}</span>
                            <small className="media-location">{formatLocation(item)} · {formatRecordedDate(item.capturedAt || item.createdAt)}</small>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          ) : isInstalledApp && pwaView === 'captures' ? (
            <div className="pwa-selected-media">
              {selectedCapture ? (
                <>
                  <div className="pwa-selected-toolbar">
                    <strong>{selectedCapture.name}</strong>
                    <button type="button" onClick={event => {
                      const element = event.currentTarget.closest('.pwa-selected-media')?.querySelector('img,video')
                      enterFullscreen(element)
                    }}>Full screen</button>
                  </div>
                  {selectedCapture.type === 'photo'
                    ? <img src={selectedCapture.url} alt={selectedCapture.name} onClick={markMedia} onError={retryMediaLoad} />
                    : <video src={selectedCapture.url} controls preload="metadata" onError={retryMediaLoad} />}
                </>
              ) : (
                <div className="empty-comment">Select a capture from the left menu.</div>
              )}
            </div>
          ) : isInstalledApp && pwaView === 'map' ? (
            <div className="project-map pwa-project-map">
              <div className="map-header">
                <div>
                  <h2>Project locations</h2>
                  <span>{project?.name || 'Select a project'}</span>
                </div>
              </div>
              {locationCaptures.length > 0
                ? <SatelliteProjectMap locations={locationCaptures} />
                : <div className="map-empty"><strong>{project?.name || 'No project selected'}</strong><span>No submitted GPS locations yet</span></div>}
              {latestMedia.length > 0 && (
                <div className="latest-media-strip">
                  <strong>Latest captures</strong>
                  <div className="latest-media-grid">
                    {latestMedia.slice(0, 6).map(item => (
                      <button type="button" key={item.id} className="latest-media-thumb" onClick={() => openWalk(item.sessionId)}>
                        {item.type === 'photo'
                          ? <img src={item.url} alt={item.name} onError={retryMediaLoad} />
                          : <video src={item.url} muted preload="metadata" onError={retryMediaLoad} />}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            projectTimeline.length > 0 ? (
              <div className="submitted-media timeline-view">
                <div className="project-timeline-heading">
                  <h2>Project timeline</h2>
                  <span>{sessions.length} walks · {projectTimeline.length} captures</span>
                </div>
                <div className="hour-timeline">
                  {projectTimeline.map((item, index) => (
                      <div key={item.id} className={`hour-timeline-row ${index % 2 === 1 ? 'reverse' : ''}`}>
                        <time>{formatCaptureHour(item.capturedAt || item.createdAt)}</time>
                        <span className="hour-timeline-dot" />
                        {index < projectTimeline.length - 1 && <span className="hour-timeline-line" />}
                        {item.type === 'video'
                          ? (
                            <button
                              type="button"
                              className={`hour-timeline-card submitted-video ${selectedCapture?.id === item.id ? 'active' : ''}`}
                              onClick={async () => openWalk(item.sessionId, item.id)}
                            >
                              <video src={item.url} controls preload="metadata" onError={retryMediaLoad} />
                              <span>{item.name} · {item.sessionTitle}</span>
                            </button>
                          )
                          : (
                            <button
                              type="button"
                              className={`hour-timeline-card submitted-photo ${selectedCapture?.id === item.id ? 'active' : ''}`}
                              onClick={async () => openWalk(item.sessionId, item.id)}
                            >
                              <img src={item.url} alt={item.name} onError={retryMediaLoad} />
                              <span>{item.name} · {item.sessionTitle}</span>
                            </button>
                          )}
                      </div>
                    ))}
                </div>
              </div>
            ) : (
              <div className="install-view">
                <div className="project-map">
                  <div className="map-header">
                    <div>
                      <h2>Project locations</h2>
                      <span>{project?.name || 'Select a project'}</span>
                    </div>
                    {installPrompt && (
                      <button className="primary install-button" onClick={installApp}>Install app</button>
                    )}
                  </div>
                  {locationMapUrl ? (
                    <SatelliteProjectMap locations={locationCaptures} />
                  ) : (
                    <div className="map-empty">
                      <span className="map-pin">●</span>
                      <strong>{project?.name || 'No project selected'}</strong>
                      <span>{locationCaptures.length === 0 ? 'No submitted GPS locations yet' : 'Location unavailable'}</span>
                    </div>
                  )}
                  {latestMedia.length > 0 && (
                    <div className="latest-media-strip">
                      <strong>Latest captures</strong>
                      <div className="latest-media-grid">
                        {latestMedia.map(item => (
                          <button
                            type="button"
                            key={item.id}
                            className="latest-media-thumb"
                            onClick={async () => {
                              await openWalk(item.sessionId)
                            }}
                            title={`${item.name} · ${formatRecordedDate(item.capturedAt)}`}
                          >
                            {item.type === 'photo'
                              ? <img src={item.url} alt={item.name} onError={retryMediaLoad} />
                              : <video src={item.url} muted preload="metadata" onError={retryMediaLoad} />}
                            {item.type === 'video' && <span className="latest-video-label">Video</span>}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  <div className="project-status-card">
                    <div>
                      <strong>{project?.name || 'No project'}</strong>
                      {project?.number && <span>{project.number}</span>}
                    </div>
                    <div className={`update-status ${projectHasRecentUpdate ? 'updated' : 'stale'}`}>
                      <span />
                      {projectHasRecentUpdate ? 'Updated' : 'No recent update'}
                    </div>
                  </div>
                  {latestProjectUpdate && (
                    <div className="latest-update">
                      Last captured {formatRecordedDate(latestProjectUpdate)}
                    </div>
                  )}
                </div>
              </div>
            )
          )}
        </section>

        <aside className={`comments ${showCommentDrawer && (!isInstalledApp || pwaView === 'captures') ? 'open' : 'closed'}`}>
          {selectedCapture ? (
            <>
              <div className="comment-heading">
                <h2>Mark and comment</h2>
                <button type="button" onClick={() => setShowCommentDrawer(false)}>Close</button>
              </div>
              <div className="media-preview">
                {selectedCapture.type === 'photo'
                  ? <img src={selectedCapture.url} alt={selectedCapture.name} onClick={markMedia} onError={retryMediaLoad} />
                  : <video src={selectedCapture.url} controls onError={retryMediaLoad} onClick={markMedia} onDoubleClick={event => enterFullscreen(event.currentTarget)} />}
                {(selectedCapture.comments || []).map((item, index) => item.x != null && item.y != null && (
                  <span key={item.id} className="marker" style={{ left: `${item.x * 100}%`, top: `${item.y * 100}%` }}>{index + 1}</span>
                ))}
                {marker && <span className="marker pending" style={{ left: `${marker.x * 100}%`, top: `${marker.y * 100}%` }} />}
              </div>
              <div className="capture-details">
                <strong>{formatRecordedDate(selectedCapture.capturedAt || selectedCapture.createdAt)}</strong>
                <span>{formatLocation(selectedCapture)}</span>
                {selectedCapture.stage && <span className="capture-stage-badge">{selectedCapture.stage}</span>}
                {(selectedCapture.tags || []).map(tag => <span className="capture-photo-tag" key={tag}>{tag}</span>)}
              </div>

              <form onSubmit={addComment} className="comment-form">
                <textarea value={comment} onChange={event => setComment(event.target.value)} placeholder="Comment on the selected item…" />
                {marker && <small>{marker.videoTime != null ? `Video marker: ${marker.videoTime.toFixed(1)}s` : 'Item marked on photo'}</small>}
                <button className="primary" type="submit" disabled={!comment.trim()}>Add comment</button>
              </form>

              <div className="comment-list">
                {(selectedCapture.comments || []).map((item, index) => (
                  <div key={item.id} className="comment-item">
                    <span>{index + 1}</span>
                    <div>
                      <strong>{item.text}</strong>
                      {item.videoTime != null && <small>{item.videoTime.toFixed(1)} seconds</small>}
                    </div>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <div className="empty-comment">Capture or select media to add marked comments.</div>
          )}
        </aside>
      </main>

      {showProjectModal && (
        <div className="modal-backdrop" onMouseDown={() => { setShowProjectModal(false); setEditingProjectId(''); setNewProject({ name: '', number: '', location: '', group: '', board: '', labels: '', startsAt: '' }) }}>
          <form className="modal" onSubmit={createProject} onMouseDown={event => event.stopPropagation()}>
            <h2>{editingProjectId ? 'Edit project' : 'Add project'}</h2>
            <label>Project name<input required value={newProject.name} onChange={event => setNewProject({ ...newProject, name: event.target.value })} /></label>
            <label>Project number<input value={newProject.number} onChange={event => setNewProject({ ...newProject, number: event.target.value })} /></label>
            <label>Location<input value={newProject.location} onChange={event => setNewProject({ ...newProject, location: event.target.value })} /></label>
            <label>Project group<input value={newProject.group} onChange={event => setNewProject({ ...newProject, group: event.target.value })} placeholder="Residential, Insurance, Retail…" /></label>
            <label>Board<input value={newProject.board} onChange={event => setNewProject({ ...newProject, board: event.target.value })} placeholder="Active jobs, estimating, complete…" /></label>
            <label>Labels<input value={newProject.labels} onChange={event => setNewProject({ ...newProject, labels: event.target.value })} placeholder="urgent, exterior, client review" /></label>
            <label>Start date<input type="date" value={newProject.startsAt} onChange={event => setNewProject({ ...newProject, startsAt: event.target.value })} /></label>
            <div className="modal-actions">
              <button type="button" onClick={() => { setShowProjectModal(false); setEditingProjectId(''); setNewProject({ name: '', number: '', location: '', group: '', board: '', labels: '', startsAt: '' }) }}>Cancel</button>
              <button className="primary" type="submit">{editingProjectId ? 'Save project' : 'Add project'}</button>
            </div>
          </form>
        </div>
      )}
      {showMaintenance && (
        <div className="modal-backdrop" onMouseDown={() => setShowMaintenance(false)}>
          <div className="maintenance-modal" onMouseDown={event => event.stopPropagation()}>
            <div className="maintenance-header">
              <div>
                <span>WalkAndTalk platform</span>
                <h2>Maintenance control</h2>
              </div>
              <button type="button" onClick={() => setShowMaintenance(false)}>Close</button>
            </div>
            {maintenanceStatus && (
              <div className="maintenance-status-grid">
                <div><span>Status</span><strong>{maintenanceStatus.status}</strong></div>
                <div><span>Companies</span><strong>{maintenanceStatus.companies}</strong></div>
                <div><span>Users</span><strong>{maintenanceStatus.users}</strong></div>
                <div><span>Storage</span><strong>{maintenanceStatus.storage || 'JSON files'}</strong></div>
              </div>
            )}
            <div className="maintenance-plan-list">
              {maintenancePlans.map(plan => (
                <div className="maintenance-plan" key={plan.id}>
                  <div>
                    <strong>{plan.name}</strong>
                    <select value={plan.status} onChange={event => updateMaintenancePlan(plan.id, { status: event.target.value })}>
                      <option value="available">Available</option>
                      <option value="testing">Testing</option>
                      <option value="planned">Planned</option>
                    </select>
                  </div>
                  <div className="maintenance-progress">
                    <div className="maintenance-progress-track">
                      <div className="maintenance-progress-fill" style={{ width: `${plan.progress}%` }} />
                    </div>
                    <span>{plan.progress}% complete</span>
                  </div>
                  <ul>
                    {plan.features.map(feature => {
                      const completedFeatures = plan.completedFeatures || []
                      const checked = completedFeatures.includes(feature)
                      return (
                        <li key={feature}>
                          <label>
                            <input type="checkbox" checked={checked} onChange={() => {
                              const next = checked
                                ? completedFeatures.filter(item => item !== feature)
                                : [...completedFeatures, feature]
                              updateMaintenancePlan(plan.id, { completedFeatures: next })
                            }} />
                            <span>{feature}</span>
                          </label>
                        </li>
                      )
                    })}
                  </ul>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
      {showFeatureHub && (
        <div className="modal-backdrop" onMouseDown={() => setShowFeatureHub(false)}>
          <div className={`feature-modal single-tool feature-${activeFeatureTool}`} onMouseDown={event => event.stopPropagation()}>
            <div className="feature-modal-header">
              <div>
                <span>WalkAndTalk tool</span>
                <h2>{{branding:'Company branding',voice:'Voice proposal',tasks:'Crew tasks',measurements:'Measurements',translation:'Translation',offline:'Offline sync'}[activeFeatureTool]}</h2>
              </div>
              <button type="button" onClick={() => setShowFeatureHub(false)}>Close</button>
            </div>
            <div className="feature-modal-grid">
              <div className="feature-card" data-tool="branding">
                <span className="feature-status available">Available</span>
                <h3>Company branding</h3>
                <p>Add your logo to reports and the desktop workspace.</p>
                <input ref={companyLogoInputRef} hidden type="file" accept="image/*" onChange={uploadCompanyLogo} />
                <button type="button" onClick={() => companyLogoInputRef.current?.click()}>Upload logo</button>
              </div>
              <div className="feature-card" data-tool="reports">
                <span className="feature-status available">Available</span>
                <h3>Job reports</h3>
                <p>Create a downloadable report from the selected walk and all marked comments.</p>
                <button type="button" className="primary" onClick={openReportBuilder} disabled={!project}>Build report</button>
              </div>
              <div className="feature-card" data-tool="voice">
                <span className="feature-status available">Available</span>
                <h3>Voice proposal</h3>
                <p>Record the conversation and edit the live transcript before saving it to this project.</p>
                <textarea value={proposalText} onChange={event => {
                  setProposalText(event.target.value)
                  localStorage.setItem('walk-proposal', event.target.value)
                }} placeholder="Speak or type proposal notes…" />
                <div className="voice-proposal-actions">
                  {proposalRecording
                    ? <button type="button" className="voice-stop" onClick={stopProposalRecording}>Stop recording</button>
                    : <button type="button" onClick={startProposalRecording}>Record proposal</button>}
                  <button type="button" onClick={saveVoiceProposal} disabled={!proposalText.trim() || proposalRecording}>Save proposal</button>
                </div>
                {proposalAudioUrl && <audio className="proposal-audio" src={proposalAudioUrl} controls />}
                {proposals.filter(item => item.projectId === projectId).map(item => (
                  <article className="proposal-record" key={item.id}>
                    <strong>{item.title}</strong>
                    <span>{item.transcript}</span>
                    {item.audioUrl && <audio src={item.audioUrl} controls />}
                  </article>
                ))}
              </div>
              <div className="feature-card" data-tool="tasks">
                <span className="feature-status testing">Testing</span>
                <h3>Crew tasks</h3>
                <form className="feature-inline-form" onSubmit={async event => {
                  event.preventDefault()
                  if (!featureDraft.task.trim()) return
                  const next = [...featureTasks, { id: String(Date.now()), title: featureDraft.task.trim(), done: false, projectId }]
                  setFeatureTasks(next)
                  setFeatureDraft(current => ({ ...current, task: '' }))
                  await saveFeatureData({ tasks: next })
                }}>
                  <input value={featureDraft.task} onChange={event => setFeatureDraft({ ...featureDraft, task: event.target.value })} placeholder="Assign a crew task…" />
                  <button type="submit">Add</button>
                </form>
                <div className="feature-checklist">
                  {activeProjectTasks.map(task => (
                    <label key={task.id}>
                      <input type="checkbox" checked={task.done} onChange={async () => {
                        const next = featureTasks.map(item => item.id === task.id ? { ...item, done: !item.done } : item)
                        setFeatureTasks(next)
                        await saveFeatureData({ tasks: next })
                      }} />
                      <span className={task.done ? 'done' : ''}>{task.title}</span>
                    </label>
                  ))}
                </div>
              </div>
              <div className="feature-card" data-tool="templates">
                <span className="feature-status available">Available</span>
                <h3>Workflow templates</h3>
                <p>Create reusable task lists, then assign one template to multiple projects.</p>
                <button type="button" onClick={() => openTemplateEditor()}>Create template</button>
                {featureTemplates.map(template => (
                  <div className="feature-list-row" key={template.id}>
                    <span>{template.name}</span>
                    <button type="button" onClick={() => openTemplateEditor(template)}>Open</button>
                  </div>
                ))}
              </div>
              <div className="feature-card" data-tool="clients">
                <span className="feature-status testing">Testing</span>
                <h3>Client access</h3>
                <p>Create a secure project link for a client and revoke it at any time.</p>
                <button type="button" onClick={() => setShowClientShareModal(true)}>Create client share</button>
                {activeClientAccess.map(client => (
                  <div className="feature-list-row" key={client.id}>
                    <span>{client.name}</span>
                    <button type="button" onClick={() => copyClientShareLink(client.id)}>Copy link</button>
                  </div>
                ))}
              </div>
              <div className="feature-card" data-tool="measurements">
                <span className="feature-status testing">Testing</span>
                <h3>Room measurement</h3>
                <form className="feature-inline-form" onSubmit={async event => {
                  event.preventDefault()
                  if (!featureDraft.measurement.trim()) return
                  const dimensions = featureDraft.measurement.split(/[x×]/i).map(value => Number(value.trim()))
                  const area = dimensions.length === 2 && dimensions.every(Number.isFinite) ? dimensions[0] * dimensions[1] : null
                  const next = [...measurements, { id: String(Date.now()), label: featureDraft.measurement.trim(), area, projectId, createdAt: new Date().toISOString() }]
                  setMeasurements(next)
                  setFeatureDraft(current => ({ ...current, measurement: '' }))
                  await saveFeatureData({ measurements: next })
                }}>
                  <input value={featureDraft.measurement} onChange={event => setFeatureDraft({ ...featureDraft, measurement: event.target.value })} placeholder="Width x length (ft)…" />
                  <button type="submit">Add</button>
                </form>
                <button type="button" onClick={() => {
                  if (!isInstalledApp) {
                    setError('Open the installed WalkAndTalk PWA on your phone to use camera measurements.')
                    return
                  }
                  setShowFeatureHub(false)
                  setPwaView('camera')
                  setMeasurementMode(true)
                  resetCameraMeasurement()
                }}>Measure with camera</button>
                {activeProjectMeasurements.map(item => (
                  <div className="feature-list-row" key={item.id}>
                    <span>{item.label}</span>
                    {item.distance != null ? <strong>{item.distance} {item.unit}</strong> : item.area != null && <strong>{item.area} sq ft</strong>}
                  </div>
                ))}
              </div>
              <div className="feature-card" data-tool="agreements">
                <span className="feature-status testing">Testing</span>
                <h3>Agreements</h3>
                <p>Create custom client agreements, save as PDF, and send by email.</p>
                <button type="button" onClick={() => openAgreementBuilder()}>Create agreement</button>
                {activeProjectAgreements.map(item => (
                  <div className="feature-list-row" key={item.id}>
                    <span>{item.title}</span>
                    <select value={item.status} onChange={async event => {
                      const next = agreements.map(entry => entry.id === item.id ? { ...entry, status: event.target.value } : entry)
                      setAgreements(next)
                      await saveFeatureData({ agreements: next })
                    }}>
                      <option>Draft</option>
                      <option>Sent</option>
                      <option>Signed</option>
                      <option>Stored</option>
                    </select>
                    <button type="button" onClick={() => openAgreementBuilder(item)}>Open</button>
                  </div>
                ))}
              </div>
              <div className="feature-card" data-tool="translation">
                <span className="feature-status testing">Testing</span>
                <h3>Translation</h3>
                <form className="feature-inline-form" onSubmit={async event => {
                  event.preventDefault()
                  if (!featureDraft.translation.trim()) return
                  const next = [...translations, { id: String(Date.now()), projectId, text: featureDraft.translation.trim(), translated: featureDraft.translation.trim(), language: translationLanguage }]
                  setTranslations(next)
                  setFeatureDraft(current => ({ ...current, translation: '' }))
                  await saveFeatureData({ translations: next })
                }}>
                  <input value={featureDraft.translation} onChange={event => setFeatureDraft({ ...featureDraft, translation: event.target.value })} placeholder="Team note or phrase…" />
                  <select className="feature-language" value={translationLanguage} onChange={event => setTranslationLanguage(event.target.value)}>
                    <option>English</option>
                    <option>Spanish</option>
                    <option>French</option>
                    <option>German</option>
                    <option>Portuguese</option>
                  </select>
                  <button type="submit">Save</button>
                </form>
                {activeProjectTranslations.map(item => <div className="feature-list-row" key={item.id}><span>{item.text}</span><strong>{item.language}</strong></div>)}
              </div>
              <div className="feature-card" data-tool="offline">
                <span className={isOnline ? 'feature-status available' : 'feature-status testing'}>{isOnline ? 'Synced' : 'Offline'}</span>
                <h3>Offline sync</h3>
                <p>{offlineQueue.length ? `${offlineQueue.length} capture(s) waiting to sync` : 'No captures waiting. New media syncs automatically.'}</p>
                <button type="button" onClick={syncOfflineCaptures}>Sync now</button>
              </div>
            </div>
          </div>
        </div>
      )}
      {showReportModal && (
        <div className="modal-backdrop report-backdrop" onMouseDown={() => setShowReportModal(false)}>
          <form className="report-modal" onSubmit={event => { event.preventDefault(); generateWalkReport() }} onMouseDown={event => event.stopPropagation()}>
            <div className="checklist-modal-header">
              <div className="report-builder-title"><span>PDF document builder</span><h2>Build a professional report</h2><small>{project?.name || 'Select a project'} · {captures.filter(item => item.type === 'photo').length} photos available</small></div>
              <button type="button" onClick={() => setShowReportModal(false)}>Close</button>
            </div>
            <div className="report-builder-body">
              <main className="report-builder-main">
                <section className="report-builder-section client-section">
                  <div className="report-builder-section-title"><span>01</span><div><strong>Client & document</strong><small>Who this document is for</small></div></div>
            <div className="report-form-grid">
              <fieldset className="document-type-control">
                <legend>Document type</legend>
                <div>
                  {[
                    ['report', 'Job report', 'R'],
                    ['quote', 'Quote', 'Q'],
                    ['invoice', 'Invoice', 'I'],
                  ].map(([value, label, icon]) => (
                    <button
                      type="button"
                      key={value}
                      className={reportDraft.documentType === value ? 'active' : ''}
                      onClick={() => setReportDraft({ ...reportDraft, documentType: value })}
                    >
                      <span>{icon}</span>
                      {label}
                    </button>
                  ))}
                </div>
              </fieldset>
              <label className="report-span">Report title<input required value={reportDraft.title} onChange={event => setReportDraft({ ...reportDraft, title: event.target.value })} /></label>
              <label>Client name<input value={reportDraft.clientName} onChange={event => setReportDraft({ ...reportDraft, clientName: event.target.value })} /></label>
              <label>Client email<input type="email" value={reportDraft.clientEmail} onChange={event => setReportDraft({ ...reportDraft, clientEmail: event.target.value })} /></label>
              <label>Client phone<input value={reportDraft.clientPhone} onChange={event => setReportDraft({ ...reportDraft, clientPhone: event.target.value })} /></label>
              <label>Client address<input value={reportDraft.clientAddress} onChange={event => setReportDraft({ ...reportDraft, clientAddress: event.target.value })} /></label>
              <label className="report-span">Notes<textarea value={reportDraft.notes} onChange={event => setReportDraft({ ...reportDraft, notes: event.target.value })} placeholder="Scope, terms, job notes…" /></label>
            </div>
                </section>
                <section className="report-builder-section">
                  <div className="report-builder-section-title"><span>02</span><div><strong>Custom information</strong><small>Company-specific report fields</small></div></div>
            <div className="report-section-head"><strong>Custom fields</strong><button type="button" onClick={() => setReportDraft(current => ({ ...current, customFields: [...current.customFields, { id: String(Date.now()), label: '', value: '' }] }))}>+ Add field</button></div>
            <div className="report-custom-fields">
              {reportDraft.customFields.map((field, index) => (
                <div key={field.id}>
                  <input value={field.label} placeholder="Field name" onChange={event => setReportDraft(current => ({ ...current, customFields: current.customFields.map((item, itemIndex) => itemIndex === index ? { ...item, label: event.target.value } : item) }))} />
                  <input value={field.value} placeholder="Value" onChange={event => setReportDraft(current => ({ ...current, customFields: current.customFields.map((item, itemIndex) => itemIndex === index ? { ...item, value: event.target.value } : item) }))} />
                </div>
              ))}
            </div>
                </section>
                <section className="report-builder-section">
                  <div className="report-builder-section-title"><span>03</span><div><strong>Price breakdown</strong><small>Quantities, rates, and line totals</small></div></div>
            <div className="report-section-head"><strong>Price breakdown</strong><button type="button" onClick={() => setReportDraft(current => ({ ...current, lineItems: [...current.lineItems, { id: String(Date.now()), description: '', quantity: 1, rate: 0 }] }))}>+ Add line</button></div>
            <div className="report-line-items">
              {reportDraft.lineItems.map((item, index) => (
                <div key={item.id}>
                  <input value={item.description} placeholder="Description" onChange={event => setReportDraft(current => ({ ...current, lineItems: current.lineItems.map((line, lineIndex) => lineIndex === index ? { ...line, description: event.target.value } : line) }))} />
                  <input type="number" min="0" step="0.01" value={item.quantity} aria-label="Quantity" onChange={event => setReportDraft(current => ({ ...current, lineItems: current.lineItems.map((line, lineIndex) => lineIndex === index ? { ...line, quantity: Number(event.target.value) } : line) }))} />
                  <input type="number" min="0" step="0.01" value={item.rate} aria-label="Rate" onChange={event => setReportDraft(current => ({ ...current, lineItems: current.lineItems.map((line, lineIndex) => lineIndex === index ? { ...line, rate: Number(event.target.value) } : line) }))} />
                  <strong>{currency((Number(item.quantity) || 0) * (Number(item.rate) || 0))}</strong>
                </div>
              ))}
            </div>
                </section>
              </main>
              <aside className="report-builder-summary">
                <strong>Document summary</strong>
                <span>{reportDraft.documentType === 'invoice' ? 'Invoice' : reportDraft.documentType === 'quote' ? 'Quote' : 'Job report'}</span>
            <div className="report-tax-controls">
              <label>Totals<select value={reportDraft.taxMode} onChange={event => setReportDraft({ ...reportDraft, taxMode: event.target.value })}><option value="automatic">Calculate automatically</option><option value="manual">Use manual tax and total</option></select></label>
              {reportDraft.taxMode === 'automatic'
                ? <label>Tax percent<input type="number" min="0" step="0.01" value={reportDraft.taxPercent} onChange={event => setReportDraft({ ...reportDraft, taxPercent: Number(event.target.value) })} /></label>
                : <><label>Manual tax<input type="number" min="0" step="0.01" value={reportDraft.manualTax} onChange={event => setReportDraft({ ...reportDraft, manualTax: Number(event.target.value) })} /></label><label>Manual total<input type="number" min="0" step="0.01" value={reportDraft.manualTotal} onChange={event => setReportDraft({ ...reportDraft, manualTotal: Number(event.target.value) })} /></label></>}
              <div className="report-total-preview"><span>Subtotal {currency(reportSubtotal)}</span><span>Tax {currency(reportTax)}</span><strong>Total {currency(reportTotal)}</strong></div>
            </div>
            <div className="report-photo-picker">
              <strong>Photos to include</strong>
              <div>
                {captures.filter(item => item.type === 'photo').map(item => (
                  <label key={item.id} className={reportDraft.photoIds.includes(item.id) ? 'selected' : ''}>
                    <input type="checkbox" checked={reportDraft.photoIds.includes(item.id)} onChange={event => setReportDraft(current => ({ ...current, photoIds: event.target.checked ? [...current.photoIds, item.id] : current.photoIds.filter(id => id !== item.id) }))} />
                    <img src={item.url} alt={item.name} onError={retryMediaLoad} />
                    <span>{item.name}</span>
                  </label>
                ))}
                {captures.filter(item => item.type === 'photo').length === 0 && <p>No photos in the selected walk.</p>}
              </div>
            </div>
              </aside>
            </div>
            <div className="modal-actions">
              <button type="button" onClick={() => setShowReportModal(false)}>Cancel</button>
              <button type="button" onClick={emailReport} disabled={!reportDraft.clientEmail}>Email client</button>
              <button type="submit" className="primary">Print / Save PDF</button>
            </div>
          </form>
        </div>
      )}
      {showClientShareModal && (
        <div className="modal-backdrop" onMouseDown={() => setShowClientShareModal(false)}>
          <div className="client-share-modal" onMouseDown={event => event.stopPropagation()}>
            <div className="checklist-modal-header">
              <div><span>Project portal</span><h2>Client shares</h2></div>
              <button type="button" onClick={() => setShowClientShareModal(false)}>Close</button>
            </div>
            <p className="client-share-project">Sharing <strong>{project?.name || 'Select a project'}</strong></p>
            <form className="client-share-create" onSubmit={createClientShare}>
              <input required value={clientShareDraft.name} onChange={event => setClientShareDraft({ ...clientShareDraft, name: event.target.value })} placeholder="Client name" />
              <input type="email" value={clientShareDraft.email} onChange={event => setClientShareDraft({ ...clientShareDraft, email: event.target.value })} placeholder="Client email (optional)" />
              <button className="primary" type="submit" disabled={!project}>Create & copy link</button>
            </form>
            <div className="client-share-list">
              {clientAccess.filter(item => item.projectId === projectId).map(item => (
                <article key={item.id}>
                  <div>
                    <strong>{item.name}</strong>
                    <span>{item.email || 'Project-only access'} · {item.live ? 'Active' : 'Revoked'}</span>
                  </div>
                  <div className="client-share-controls">
                    <button type="button" onClick={() => copyClientShareLink(item.id)} disabled={!item.live}>Copy</button>
                    <button type="button" className={item.live ? 'revoke' : ''} onClick={() => toggleClientShare(item)}>{item.live ? 'Revoke' : 'Restore'}</button>
                  </div>
                </article>
              ))}
              {clientAccess.filter(item => item.projectId === projectId).length === 0 && <p>No client links for this project yet.</p>}
            </div>
          </div>
        </div>
      )}
      {showAgreementModal && (
        <div className="modal-backdrop" onMouseDown={() => setShowAgreementModal(false)}>
          <form className="agreement-modal" onSubmit={saveAgreement} onMouseDown={event => event.stopPropagation()}>
            <div className="checklist-modal-header">
              <div><span>Custom agreement</span><h2>{agreementDraft.id ? 'Edit agreement' : 'Create agreement'}</h2></div>
              <button type="button" onClick={() => setShowAgreementModal(false)}>Close</button>
            </div>
            <div className="agreement-fields">
              <label>Use saved form template<select value="" onChange={event => applyAgreementTemplate(event.target.value)}><option value="">Select template</option>{agreementTemplates.map(template => <option key={template.id} value={template.id}>{template.name}</option>)}</select></label>
              <label>Title<input required value={agreementDraft.title} onChange={event => setAgreementDraft({ ...agreementDraft, title: event.target.value })} /></label>
              <label>Project<select required value={agreementDraft.projectId} onChange={event => setAgreementDraft({ ...agreementDraft, projectId: event.target.value })}><option value="">Select project</option>{projects.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
              <label>Client name<input value={agreementDraft.clientName} onChange={event => setAgreementDraft({ ...agreementDraft, clientName: event.target.value })} /></label>
              <label>Client email<input type="email" value={agreementDraft.clientEmail} onChange={event => setAgreementDraft({ ...agreementDraft, clientEmail: event.target.value })} /></label>
              <label>Client phone<input value={agreementDraft.clientPhone} onChange={event => setAgreementDraft({ ...agreementDraft, clientPhone: event.target.value })} /></label>
              <label>Client mailing address<input value={agreementDraft.clientAddress} onChange={event => setAgreementDraft({ ...agreementDraft, clientAddress: event.target.value })} /></label>
              <label>Company name<input value={agreementDraft.companyName} onChange={event => setAgreementDraft({ ...agreementDraft, companyName: event.target.value })} /></label>
              <label>Company email<input type="email" value={agreementDraft.companyEmail} onChange={event => setAgreementDraft({ ...agreementDraft, companyEmail: event.target.value })} /></label>
              <label>Company phone<input value={agreementDraft.companyPhone} onChange={event => setAgreementDraft({ ...agreementDraft, companyPhone: event.target.value })} /></label>
              <label>Company mailing address<input value={agreementDraft.companyAddress} onChange={event => setAgreementDraft({ ...agreementDraft, companyAddress: event.target.value })} /></label>
            </div>
            <div className="report-section-head"><strong>Custom fields</strong><button type="button" onClick={() => setAgreementDraft(current => ({ ...current, fields: [...current.fields, { id: String(Date.now()), label: '', value: '' }] }))}>+ Add field</button></div>
            <div className="report-custom-fields">
              {(agreementDraft.fields || []).map((field, index) => (
                <div key={field.id}>
                  <input value={field.label} placeholder="Field name" onChange={event => setAgreementDraft(current => ({ ...current, fields: current.fields.map((item, itemIndex) => itemIndex === index ? { ...item, label: event.target.value } : item) }))} />
                  <input value={field.value} placeholder="Value" onChange={event => setAgreementDraft(current => ({ ...current, fields: current.fields.map((item, itemIndex) => itemIndex === index ? { ...item, value: event.target.value } : item) }))} />
                </div>
              ))}
            </div>
            <label className="agreement-terms">Terms<textarea value={agreementDraft.terms} onChange={event => setAgreementDraft({ ...agreementDraft, terms: event.target.value })} placeholder="Write the agreement terms…" /></label>
            <div className="agreement-photo-picker">
              <strong>Agreement photos</strong>
              <div>{captures.filter(item => item.type === 'photo').map(item => (
                <label key={item.id} className={agreementDraft.photoIds?.includes(item.id) ? 'selected' : ''}>
                  <input type="checkbox" checked={agreementDraft.photoIds?.includes(item.id) || false} onChange={event => setAgreementDraft(current => ({ ...current, photoIds: event.target.checked ? [...(current.photoIds || []), item.id] : (current.photoIds || []).filter(id => id !== item.id) }))} />
                  <img src={item.url} alt={item.name} onError={retryMediaLoad} />
                </label>
              ))}</div>
            </div>
            <div className="agreement-preview"><strong>Agreement preview</strong><iframe title="Agreement preview" srcDoc={agreementHtml(agreementDraft)} /></div>
            <div className="agreement-actions">
              <button type="button" onClick={saveAgreementTemplate}>Save as form template</button>
              {agreementDraft.id && <button type="button" onClick={() => printAgreement(agreementDraft)}>Print / Save PDF</button>}
              {agreementDraft.id && <button type="button" onClick={() => emailAgreement(agreementDraft)} disabled={!agreementDraft.clientEmail}>Email client</button>}
            </div>
            <div className="modal-actions">
              <button type="button" onClick={() => setShowAgreementModal(false)}>Cancel</button>
              <button className="primary" type="submit">Save agreement</button>
            </div>
          </form>
        </div>
      )}
      {showChecklistModal && (
        <div className="modal-backdrop checklist-backdrop" onMouseDown={() => setShowChecklistModal(false)}>
          <form className="checklist-modal" onSubmit={saveChecklist} onMouseDown={event => event.stopPropagation()}>
            <div className="checklist-modal-header">
              <div>
                <span>Project checklist</span>
                <h2>Set up task list</h2>
              </div>
              <button type="button" onClick={() => setShowChecklistModal(false)}>Close</button>
            </div>
            <div className="checklist-modal-fields">
              <label>Checklist name<input required value={checklistDraft.name} onChange={event => setChecklistDraft({ ...checklistDraft, name: event.target.value })} placeholder="Pre-start safety check" /></label>
              <label>Assign to project<select required value={checklistDraft.projectId} onChange={event => setChecklistDraft({ ...checklistDraft, projectId: event.target.value })}>
                <option value="">Select project</option>
                {projects.map(item => <option key={item.id} value={item.id}>{item.number ? `${item.number} — ` : ''}{item.name}</option>)}
              </select></label>
            </div>
            <div className="current-checklist-lists">
              <strong>Current task lists for this project</strong>
              {projectChecklists.filter(list => list.projectId === checklistDraft.projectId).length === 0
                ? <span>No task lists assigned yet.</span>
                : projectChecklists.filter(list => list.projectId === checklistDraft.projectId).map(list => (
                    <button type="button" key={list.id} onClick={() => openChecklistSetup(list)}>
                      <span>{list.name}</span>
                      <small>{list.items.filter(item => item.completed).length}/{list.items.length} complete · Edit</small>
                    </button>
                  ))}
            </div>
            <div className="checklist-task-head"><strong>Tasks</strong><span>Add photo/video evidence rules when needed.</span></div>
            <div className="checklist-task-list">
              {checklistDraft.items.map((item, index) => (
                <div className="checklist-task-row" key={item.id}>
                  <input required value={item.text} onChange={event => setChecklistDraft(current => ({
                    ...current,
                    items: current.items.map((task, taskIndex) => taskIndex === index ? { ...task, text: event.target.value } : task),
                  }))} placeholder={`Task ${index + 1}`} />
                  <input type="url" value={item.link || ''} onChange={event => setChecklistDraft(current => ({
                    ...current,
                    items: current.items.map((task, taskIndex) => taskIndex === index ? { ...task, link: event.target.value } : task),
                  }))} placeholder="Task link (optional)" />
                  <select value={item.evidence} onChange={event => setChecklistDraft(current => ({
                    ...current,
                    items: current.items.map((task, taskIndex) => taskIndex === index ? { ...task, evidence: event.target.value } : task),
                  }))}>
                    <option value="none">No evidence</option>
                    <option value="photo">Photo required</option>
                    <option value="video">Video required</option>
                    <option value="either">Photo/video required</option>
                  </select>
                  <button type="button" disabled={checklistDraft.items.length === 1} onClick={() => setChecklistDraft(current => ({
                    ...current,
                    items: current.items.filter((_task, taskIndex) => taskIndex !== index),
                  }))}>Remove</button>
                </div>
              ))}
            </div>
            <button type="button" className="checklist-add-task" onClick={() => setChecklistDraft(current => ({
              ...current,
              items: [...current.items, { id: String(Date.now()), text: '', evidence: 'none', link: '' }],
            }))}>+ Add task</button>
            <div className="modal-actions">
              <button type="button" onClick={() => setShowChecklistModal(false)}>Cancel</button>
              <button className="primary" type="submit">Save checklist</button>
            </div>
          </form>
        </div>
      )}
      {showTemplateModal && (
        <div className="modal-backdrop template-backdrop" onMouseDown={() => setShowTemplateModal(false)}>
          <form className="template-modal" onSubmit={saveWorkflowTemplate} onMouseDown={event => event.stopPropagation()}>
            <div className="checklist-modal-header">
              <div>
                <span>Reusable workflow</span>
                <h2>{templateDraft.id ? 'Edit template' : 'Create workflow template'}</h2>
              </div>
              <button type="button" onClick={() => setShowTemplateModal(false)}>Close</button>
            </div>
            <label className="template-name-field">Template name
              <input required value={templateDraft.name} onChange={event => setTemplateDraft(current => ({ ...current, name: event.target.value }))} placeholder="Roof inspection workflow" />
            </label>
            <div className="checklist-task-head"><strong>Workflow tasks</strong><span>Choose evidence requirements per task.</span></div>
            <div className="checklist-task-list">
              {templateDraft.items.map((item, index) => (
                <div className="checklist-task-row" key={item.id}>
                  <input required value={item.text} onChange={event => setTemplateDraft(current => ({
                    ...current,
                    items: current.items.map((task, taskIndex) => taskIndex === index ? { ...task, text: event.target.value } : task),
                  }))} placeholder={`Task ${index + 1}`} />
                  <select value={item.evidence || 'none'} onChange={event => setTemplateDraft(current => ({
                    ...current,
                    items: current.items.map((task, taskIndex) => taskIndex === index ? { ...task, evidence: event.target.value } : task),
                  }))}>
                    <option value="none">No evidence</option>
                    <option value="photo">Photo required</option>
                    <option value="video">Video required</option>
                    <option value="either">Photo/video required</option>
                  </select>
                  <button type="button" disabled={templateDraft.items.length === 1} onClick={() => setTemplateDraft(current => ({
                    ...current,
                    items: current.items.filter((_task, taskIndex) => taskIndex !== index),
                  }))}>Remove</button>
                </div>
              ))}
            </div>
            <button type="button" className="checklist-add-task" onClick={() => setTemplateDraft(current => ({
              ...current,
              items: [...current.items, { id: `template-task-${Date.now()}`, text: '', evidence: 'none' }],
            }))}>+ Add workflow task</button>
            {templateDraft.id && (
              <section className="template-assignments">
                <div><strong>Assign saved template</strong><span>Select one or more jobs.</span></div>
                <div className="template-projects">
                  {projects.map(item => (
                    <label key={item.id}>
                      <input
                        type="checkbox"
                        checked={templateProjectIds.includes(item.id)}
                        onChange={event => setTemplateProjectIds(current => event.target.checked
                          ? [...current, item.id]
                          : current.filter(id => id !== item.id))}
                      />
                      <span>{item.number ? `${item.number} — ` : ''}{item.name}</span>
                    </label>
                  ))}
                </div>
                <button type="button" onClick={() => assignWorkflowTemplate(templateDraft)} disabled={templateProjectIds.length === 0}>Assign to selected jobs</button>
              </section>
            )}
            <div className="modal-actions">
              <button type="button" onClick={() => setShowTemplateModal(false)}>Cancel</button>
              <button className="primary" type="submit">{templateDraft.id ? 'Save changes' : 'Save template'}</button>
            </div>
          </form>
        </div>
      )}
      {showUserModal && (
        <div className="modal-backdrop" onMouseDown={() => setShowUserModal(false)}>
          <form className="modal" onSubmit={addUser} onMouseDown={event => event.stopPropagation()}>
            <h2>Add company user</h2>
            <label>Name<input required value={newUser.name} onChange={event => setNewUser({ ...newUser, name: event.target.value })} /></label>
            <label>Email<input required type="email" value={newUser.email} onChange={event => setNewUser({ ...newUser, email: event.target.value })} /></label>
            <label>Password<input required type="password" minLength={8} value={newUser.password} onChange={event => setNewUser({ ...newUser, password: event.target.value })} /></label>
            <label>Role<select value={newUser.role} onChange={event => setNewUser({ ...newUser, role: event.target.value })}><option value="member">Member</option><option value="admin">Admin</option></select></label>
            <div className="modal-actions">
              <button type="button" onClick={() => setShowUserModal(false)}>Cancel</button>
              <button className="primary" type="submit">Add user</button>
            </div>
          </form>
        </div>
      )}
      {isInstalledApp && (
        <button
          type="button"
          className="pwa-bottom-menu"
          onClick={() => setPwaMenuOpen(current => !current)}
          aria-label="Open WalkAndTalk menu"
        >
          W
        </button>
      )}
    </div>
  )
}
