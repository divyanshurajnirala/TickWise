import { useEffect, useRef, useState } from 'react'
import { supabase } from './lib/supabase'
import './App.css'

const STORAGE_KEY = 'tickwise-guilt-tracker'
const THEME_KEY = 'tickwise-theme'
const DEFAULT_USERNAME = 'Divya'

const initialSchedules = [
  {
    id: 'day-type-1',
    name: 'Day Type 1',
    tone: 'Deep work day',
    description: 'Built for focused days with fewer switches and cleaner output.',
    tasks: [
      { id: 't1', title: 'No phone until first work block', history: {} },
      { id: 't2', title: 'Ship one meaningful deliverable', history: {} },
      { id: 't3', title: '45 minutes of exercise', history: {} },
    ],
  },
  {
    id: 'day-type-2',
    name: 'Day Type 2',
    tone: 'Recovery and admin day',
    description:
      'Lighter structure for reset days without pretending the day does not count.',
    tasks: [
      { id: 't4', title: 'Inbox to zero for urgent items', history: {} },
      { id: 't5', title: '30 minute walk outside', history: {} },
      { id: 't6', title: 'Plan tomorrow before logging off', history: {} },
    ],
  },
]

function getDateKey(date) {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function formatLongDate(dateKey) {
  const date = new Date(`${dateKey}T00:00:00`)
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  }).format(date)
}

function formatShortDate(dateKey) {
  const date = new Date(`${dateKey}T00:00:00`)
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
  }).format(date)
}

function buildRecentDays(baseDate, total = 7) {
  return Array.from({ length: total }, (_, index) => {
    const date = new Date(baseDate)
    date.setDate(date.getDate() - index)
    return getDateKey(date)
  })
}

function getLocalBackup() {
  try {
    const rawState = window.localStorage.getItem(STORAGE_KEY)

    if (!rawState) {
      return null
    }

    const parsedState = JSON.parse(rawState)

    if (!Array.isArray(parsedState.schedules)) {
      return null
    }

    return parsedState
  } catch (error) {
    console.error('Failed to parse local TickWise backup', error)
    return null
  }
}

function getDisplayName(user) {
  if (!user) {
    return DEFAULT_USERNAME
  }

  return (
    user.user_metadata?.full_name ??
    user.user_metadata?.name ??
    user.user_metadata?.user_name ??
    user.email?.split('@')[0] ??
    DEFAULT_USERNAME
  )
}

function mapRemoteSchedules(dayTypeRows, taskRows, completionRows) {
  const historyByTaskId = completionRows.reduce((historyMap, row) => {
    if (!historyMap[row.task_id]) {
      historyMap[row.task_id] = {}
    }

    historyMap[row.task_id][row.completed_on] = row.completed
    return historyMap
  }, {})

  return dayTypeRows.map((dayType) => ({
    id: dayType.id,
    name: dayType.name,
    tone: dayType.tone ?? 'Custom day',
    description:
      dayType.description ?? 'A custom routine shaped around this kind of day.',
    tasks: taskRows
      .filter((task) => task.day_type_id === dayType.id)
      .map((task) => ({
        id: task.id,
        title: task.title,
        history: historyByTaskId[task.id] ?? {},
      })),
  }))
}

function isMissingToneColumnError(error) {
  const message = error?.message?.toLowerCase() ?? ''
  return message.includes("'tone'") && message.includes('day_types')
}

async function createDayTypeRecord(userId, schedule) {
  const basePayload = {
    user_id: userId,
    name: schedule.name,
    description: schedule.description,
  }

  const payloadWithTone = {
    ...basePayload,
    tone: schedule.tone,
  }

  let result = await supabase
    .from('day_types')
    .insert(payloadWithTone)
    .select()
    .single()

  if (result.error && isMissingToneColumnError(result.error)) {
    result = await supabase.from('day_types').insert(basePayload).select().single()
  }

  return result
}

async function updateDayTypeRecord(scheduleId, schedule) {
  const basePayload = {
    name: schedule.name,
    description: schedule.description,
  }

  const payloadWithTone = {
    ...basePayload,
    tone: schedule.tone,
  }

  let result = await supabase
    .from('day_types')
    .update(payloadWithTone)
    .eq('id', scheduleId)

  if (result.error && isMissingToneColumnError(result.error)) {
    result = await supabase.from('day_types').update(basePayload).eq('id', scheduleId)
  }

  return result
}

async function ensureProfile(user) {
  const username = getDisplayName(user)

  const { error } = await supabase.from('profiles').upsert(
    {
      id: user.id,
      username,
    },
    {
      onConflict: 'id',
    },
  )

  if (error) {
    throw error
  }
}

async function fetchRemoteSchedules() {
  const [dayTypeResult, taskResult, completionResult] = await Promise.all([
    supabase.from('day_types').select('*').order('created_at', { ascending: true }),
    supabase.from('tasks').select('*').order('created_at', { ascending: true }),
    supabase
      .from('task_completions')
      .select('*')
      .order('completed_on', { ascending: false }),
  ])

  if (dayTypeResult.error) {
    throw dayTypeResult.error
  }

  if (taskResult.error) {
    throw taskResult.error
  }

  if (completionResult.error) {
    throw completionResult.error
  }

  return mapRemoteSchedules(
    dayTypeResult.data ?? [],
    taskResult.data ?? [],
    completionResult.data ?? [],
  )
}

async function seedSchedulesIntoDatabase(userId, schedules) {
  for (const schedule of schedules) {
    const { data: createdDayType, error: dayTypeError } = await createDayTypeRecord(
      userId,
      schedule,
    )

    if (dayTypeError) {
      throw dayTypeError
    }

    for (const task of schedule.tasks) {
      const { data: createdTask, error: taskError } = await supabase
        .from('tasks')
        .insert({
          user_id: userId,
          day_type_id: createdDayType.id,
          title: task.title,
        })
        .select()
        .single()

      if (taskError) {
        throw taskError
      }

      const completionEntries = Object.entries(task.history ?? {})

      if (!completionEntries.length) {
        continue
      }

      const { error: completionError } = await supabase
        .from('task_completions')
        .insert(
          completionEntries.map(([completedOn, completed]) => ({
            user_id: userId,
            task_id: createdTask.id,
            completed_on: completedOn,
            completed,
          })),
        )

      if (completionError) {
        throw completionError
      }
    }
  }
}

function ThemeToggle({ theme, onToggle }) {
  return (
    <button
      type="button"
      className="theme-toggle"
      onClick={onToggle}
      aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} mode`}
      aria-pressed={theme === 'dark'}
    >
      <span className="theme-toggle-label">
        {theme === 'light' ? 'Light' : 'Dark'} mode
      </span>
      <span className="theme-toggle-track" aria-hidden="true">
        <span className="theme-toggle-thumb" />
      </span>
    </button>
  )
}

function ProfileMenu({
  theme,
  onToggleTheme,
  user,
  onSignOut,
  isOpen,
  onToggleMenu,
  onViewProfile,
  menuRef,
  embedded = false,
}) {
  const displayName = getDisplayName(user)
  const initials = displayName
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('')

  return (
    <div
      className={`profile-menu ${embedded ? 'profile-menu-embedded' : ''}`}
      ref={menuRef}
    >
      <button
        type="button"
        className="profile-menu-trigger"
        onClick={onToggleMenu}
        aria-expanded={isOpen}
        aria-haspopup="menu"
      >
        <span className="profile-avatar" aria-hidden="true">
          {initials || 'U'}
        </span>
        <span className="profile-menu-copy">
          <strong>{displayName}</strong>
          <span>{user?.email ?? 'Signed in'}</span>
        </span>
      </button>

      {isOpen ? (
        <div className="profile-dropdown" role="menu">
          <button
            type="button"
            className="profile-action"
            onClick={onViewProfile}
            role="menuitem"
          >
            View profile
          </button>
          <button
            type="button"
            className="profile-action"
            onClick={onToggleTheme}
            role="menuitem"
          >
            Switch to {theme === 'light' ? 'dark' : 'light'} mode
          </button>
          <button
            type="button"
            className="profile-action danger"
            onClick={onSignOut}
            role="menuitem"
          >
            Sign out
          </button>
        </div>
      ) : null}
    </div>
  )
}

function App() {
  const [schedules, setSchedules] = useState(initialSchedules)
  const [selectedScheduleId, setSelectedScheduleId] = useState(initialSchedules[0].id)
  const [draftTask, setDraftTask] = useState('')
  const [activeView, setActiveView] = useState('home')
  const [currentDate, setCurrentDate] = useState(() => new Date())
  const [session, setSession] = useState(null)
  const [authReady, setAuthReady] = useState(false)
  const [authError, setAuthError] = useState('')
  const [authBusy, setAuthBusy] = useState(false)
  const [profileMenuOpen, setProfileMenuOpen] = useState(false)
  const [profilePanelOpen, setProfilePanelOpen] = useState(false)
  const [dataReady, setDataReady] = useState(false)
  const [syncBusy, setSyncBusy] = useState(false)
  const [syncError, setSyncError] = useState('')
  const [theme, setTheme] = useState(() =>
    window.localStorage.getItem(THEME_KEY) ?? 'light',
  )
  const [editingScheduleId, setEditingScheduleId] = useState(null)
  const [scheduleDraft, setScheduleDraft] = useState({
    name: '',
    tone: '',
    description: '',
  })
  const [newScheduleDraft, setNewScheduleDraft] = useState({
    name: '',
    tone: '',
    description: '',
  })
  const profileMenuRef = useRef(null)

  const todayKey = getDateKey(currentDate)
  const recentDays = buildRecentDays(currentDate)
  const selectedSchedule =
    schedules.find((schedule) => schedule.id === selectedScheduleId) ?? schedules[0]

  const completedToday = selectedSchedule?.tasks.filter(
    (task) => task.history[todayKey],
  ).length ?? 0

  const completionRate = selectedSchedule?.tasks.length
    ? Math.round((completedToday / selectedSchedule.tasks.length) * 100)
    : 0

  const missedToday = Math.max((selectedSchedule?.tasks.length ?? 0) - completedToday, 0)
  const displayName = getDisplayName(session?.user)

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    window.localStorage.setItem(THEME_KEY, theme)
  }, [theme])

  useEffect(() => {
    const syncClock = () => {
      setCurrentDate(new Date())
    }

    syncClock()

    const intervalId = window.setInterval(syncClock, 60 * 1000)

    return () => window.clearInterval(intervalId)
  }, [])

  useEffect(() => {
    let isMounted = true

    const hydrateSession = async () => {
      const {
        data: { session: initialSession },
        error,
      } = await supabase.auth.getSession()

      if (!isMounted) {
        return
      }

      if (error) {
        setAuthError(error.message)
      }

      setSession(initialSession)
      setAuthReady(true)
    }

    hydrateSession()

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession)
      setAuthReady(true)
      setAuthBusy(false)
      setAuthError('')
    })

    return () => {
      isMounted = false
      subscription.unsubscribe()
    }
  }, [])

  useEffect(() => {
    const handleOutsideClick = (event) => {
      if (!profileMenuRef.current?.contains(event.target)) {
        setProfileMenuOpen(false)
      }
    }

    document.addEventListener('mousedown', handleOutsideClick)

    return () => document.removeEventListener('mousedown', handleOutsideClick)
  }, [])

  useEffect(() => {
    if (!session?.user) {
      setDataReady(false)
      return
    }

    let cancelled = false

    const hydrateSchedules = async () => {
      setSyncBusy(true)
      setSyncError('')

      try {
        await ensureProfile(session.user)

        let remoteSchedules = await fetchRemoteSchedules()

        if (!remoteSchedules.length) {
          const localBackup = getLocalBackup()
          const backupSchedules =
            localBackup?.schedules?.length ? localBackup.schedules : initialSchedules

          await seedSchedulesIntoDatabase(session.user.id, backupSchedules)
          remoteSchedules = await fetchRemoteSchedules()
        }

        if (cancelled) {
          return
        }

        setSchedules(remoteSchedules)

        const localBackup = getLocalBackup()
        const nextSelectedId =
          remoteSchedules.find(
            (schedule) => schedule.id === localBackup?.selectedScheduleId,
          )?.id ?? remoteSchedules[0]?.id

        if (nextSelectedId) {
          setSelectedScheduleId(nextSelectedId)
        }

        setDataReady(true)
      } catch (error) {
        if (cancelled) {
          return
        }

        setSyncError(error.message)
      } finally {
        if (!cancelled) {
          setSyncBusy(false)
        }
      }
    }

    hydrateSchedules()

    return () => {
      cancelled = true
    }
  }, [session?.user?.id])

  useEffect(() => {
    if (!dataReady || !schedules.length) {
      return
    }

    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ schedules, selectedScheduleId }),
    )
  }, [dataReady, schedules, selectedScheduleId])

  const toggleTheme = () => {
    setTheme((currentTheme) => (currentTheme === 'light' ? 'dark' : 'light'))
    setProfileMenuOpen(false)
  }

  const handleGoogleSignIn = async () => {
    setAuthBusy(true)
    setAuthError('')

    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: window.location.origin,
      },
    })

    if (error) {
      setAuthBusy(false)
      setAuthError(error.message)
    }
  }

  const handleSignOut = async () => {
    const { error } = await supabase.auth.signOut()

    if (error) {
      setAuthError(error.message)
      return
    }

    setActiveView('home')
    setProfileMenuOpen(false)
    setProfilePanelOpen(false)
  }

  const toggleTaskForToday = async (taskId) => {
    const nextCompletedValue = !Boolean(
      selectedSchedule.tasks.find((task) => task.id === taskId)?.history[todayKey],
    )

    setSchedules((currentSchedules) =>
      currentSchedules.map((schedule) => {
        if (schedule.id !== selectedScheduleId) {
          return schedule
        }

        return {
          ...schedule,
          tasks: schedule.tasks.map((task) =>
            task.id === taskId
              ? {
                  ...task,
                  history: {
                    ...task.history,
                    [todayKey]: nextCompletedValue,
                  },
                }
              : task,
          ),
        }
      }),
    )

    const { error } = await supabase.from('task_completions').upsert(
      {
        user_id: session.user.id,
        task_id: taskId,
        completed_on: todayKey,
        completed: nextCompletedValue,
      },
      {
        onConflict: 'task_id,completed_on',
      },
    )

    if (error) {
      setSyncError(error.message)
      await refreshSchedules()
    }
  }

  const refreshSchedules = async () => {
    const remoteSchedules = await fetchRemoteSchedules()
    setSchedules(remoteSchedules)
  }

  const addTask = async (event) => {
    event.preventDefault()

    const title = draftTask.trim()

    if (!title) {
      return
    }

    const { data, error } = await supabase
      .from('tasks')
      .insert({
        user_id: session.user.id,
        day_type_id: selectedScheduleId,
        title,
      })
      .select()
      .single()

    if (error) {
      setSyncError(error.message)
      return
    }

    setSchedules((currentSchedules) =>
      currentSchedules.map((schedule) =>
        schedule.id === selectedScheduleId
          ? {
              ...schedule,
              tasks: [...schedule.tasks, { id: data.id, title: data.title, history: {} }],
            }
          : schedule,
      ),
    )

    setDraftTask('')
  }

  const removeTask = async (taskId) => {
    const { error } = await supabase.from('tasks').delete().eq('id', taskId)

    if (error) {
      setSyncError(error.message)
      return
    }

    setSchedules((currentSchedules) =>
      currentSchedules.map((schedule) =>
        schedule.id === selectedScheduleId
          ? {
              ...schedule,
              tasks: schedule.tasks.filter((task) => task.id !== taskId),
            }
          : schedule,
      ),
    )
  }

  const startEditingSchedule = (schedule) => {
    setEditingScheduleId(schedule.id)
    setScheduleDraft({
      name: schedule.name,
      tone: schedule.tone,
      description: schedule.description,
    })
  }

  const cancelEditingSchedule = () => {
    setEditingScheduleId(null)
    setScheduleDraft({
      name: '',
      tone: '',
      description: '',
    })
  }

  const saveScheduleEdits = async (scheduleId) => {
    const name = scheduleDraft.name.trim()
    const tone = scheduleDraft.tone.trim()
    const description = scheduleDraft.description.trim()

    if (!name) {
      return
    }

    const { error } = await updateDayTypeRecord(scheduleId, {
      name,
      tone: tone || 'Custom day',
      description:
        description || 'A custom routine shaped around this kind of day.',
    })

    if (error) {
      setSyncError(error.message)
      return
    }

    setSchedules((currentSchedules) =>
      currentSchedules.map((schedule) =>
        schedule.id === scheduleId
          ? {
              ...schedule,
              name,
              tone: tone || 'Custom day',
              description:
                description || 'A custom routine shaped around this kind of day.',
            }
          : schedule,
      ),
    )

    cancelEditingSchedule()
  }

  const addSchedule = async (event) => {
    event.preventDefault()

    const name = newScheduleDraft.name.trim()
    const tone = newScheduleDraft.tone.trim()
    const description = newScheduleDraft.description.trim()

    if (!name) {
      return
    }

    const { data, error } = await createDayTypeRecord(session.user.id, {
      name,
      tone: tone || 'Custom day',
      description:
        description || 'A custom routine shaped around this kind of day.',
    })

    if (error) {
      setSyncError(error.message)
      return
    }

    const nextSchedule = {
      id: data.id,
      name: data.name,
      tone: data.tone ?? 'Custom day',
      description:
        data.description ?? 'A custom routine shaped around this kind of day.',
      tasks: [],
    }

    setSchedules((currentSchedules) => [...currentSchedules, nextSchedule])
    setSelectedScheduleId(nextSchedule.id)
    setNewScheduleDraft({
      name: '',
      tone: '',
      description: '',
    })
  }

  const removeSchedule = async (scheduleId) => {
    if (schedules.length === 1) {
      return
    }

    const { error } = await supabase.from('day_types').delete().eq('id', scheduleId)

    if (error) {
      setSyncError(error.message)
      return
    }

    const remainingSchedules = schedules.filter(
      (schedule) => schedule.id !== scheduleId,
    )

    setSchedules(remainingSchedules)

    if (selectedScheduleId === scheduleId) {
      setSelectedScheduleId(remainingSchedules[0].id)
    }

    if (editingScheduleId === scheduleId) {
      cancelEditingSchedule()
    }
  }

  if (!authReady) {
    return (
      <>
        <ThemeToggle theme={theme} onToggle={toggleTheme} />
        <main className="auth-shell">
          <section className="auth-panel auth-loading-panel">
            <p className="eyebrow">TickWise</p>
            <h1>Checking your session.</h1>
            <p className="sidebar-copy">
              We&apos;re syncing your access before opening the tracker.
            </p>
          </section>
        </main>
      </>
    )
  }

  if (!session) {
    return (
      <>
        <ThemeToggle theme={theme} onToggle={toggleTheme} />
        <main className="auth-shell">
          <section className="auth-panel">
            <div className="auth-copy">
              <p className="eyebrow">TickWise</p>
              <h1>Sign in, then face the day honestly.</h1>
              <p className="sidebar-copy">
                Your schedules, streaks, and daily receipts stay attached to your
                account so the tracker follows you across devices.
              </p>
              <div className="hero-pills">
                <span className="hero-pill">Google sign-in</span>
                <span className="hero-pill">Synced across devices</span>
                <span className="hero-pill">One account, same record</span>
              </div>
            </div>

            <div className="auth-card">
              <p className="mini-label">Continue with</p>
              <h2>Google</h2>
              <p>
                Use the same Google account every time and your TickWise history
                stays with you.
              </p>
              <button
                type="button"
                className="google-button"
                onClick={handleGoogleSignIn}
                disabled={authBusy}
              >
                <span className="google-mark" aria-hidden="true">
                  G
                </span>
                <span>{authBusy ? 'Opening Google...' : 'Continue with Google'}</span>
              </button>
              {authError ? <p className="auth-error">{authError}</p> : null}
              <p className="auth-footnote">
                Google login must be enabled in your Supabase Auth provider settings.
              </p>
            </div>
          </section>
        </main>
      </>
    )
  }

  if (!dataReady) {
    return (
      <>
        <ProfileMenu
          theme={theme}
          onToggleTheme={toggleTheme}
          user={session.user}
          onSignOut={handleSignOut}
          isOpen={profileMenuOpen}
          onToggleMenu={() => setProfileMenuOpen((open) => !open)}
          onViewProfile={() => {
            setProfilePanelOpen(true)
            setProfileMenuOpen(false)
          }}
          menuRef={profileMenuRef}
        />
        <main className="auth-shell">
          <section className="auth-panel auth-loading-panel">
            <p className="eyebrow">TickWise</p>
            <h1>Syncing your tracker.</h1>
            <p className="sidebar-copy">
              We&apos;re loading your day types, tasks, and completion history from
              Supabase right now.
            </p>
            {syncError ? <p className="auth-error">{syncError}</p> : null}
          </section>
        </main>
      </>
    )
  }

  const profileSheet = profilePanelOpen ? (
    <section className="profile-sheet-backdrop" onClick={() => setProfilePanelOpen(false)}>
      <div className="profile-sheet" onClick={(event) => event.stopPropagation()}>
        <p className="mini-label">Profile</p>
        <h2>{displayName}</h2>
        <p className="profile-sheet-email">{session.user.email}</p>
        <div className="profile-sheet-grid">
          <div>
            <span className="mini-label">Provider</span>
            <strong>Google</strong>
          </div>
          <div>
            <span className="mini-label">Theme</span>
            <strong>{theme === 'light' ? 'Light' : 'Dark'}</strong>
          </div>
        </div>
        <button
          type="button"
          className="primary-button"
          onClick={() => setProfilePanelOpen(false)}
        >
          Close
        </button>
      </div>
    </section>
  ) : null

  const profileMenu = (
    <ProfileMenu
      theme={theme}
      onToggleTheme={toggleTheme}
      user={session.user}
      onSignOut={handleSignOut}
      isOpen={profileMenuOpen}
      onToggleMenu={() => setProfileMenuOpen((open) => !open)}
      onViewProfile={() => {
        setProfilePanelOpen(true)
        setProfileMenuOpen(false)
      }}
      menuRef={profileMenuRef}
    />
  )

  if (activeView === 'home') {
    return (
      <>
        {profileMenu}
        <main className="home-shell">
          <section className="home-panel">
            <div className="home-header">
              <p className="eyebrow">TickWise</p>
              <h1>Face the day you planned.</h1>
              <p className="sidebar-copy">
                A quieter home screen, with just enough pressure to point you back
                to the work.
              </p>
              <div className="hero-pills">
                <span className="hero-pill">{formatLongDate(todayKey)}</span>
                <span className="hero-pill">{selectedSchedule.name}</span>
                <span className="hero-pill">{selectedSchedule.tone}</span>
              </div>
            </div>

            <div className="home-grid">
              <article className="home-tile welcome-tile">
                <p className="mini-label">Greeting</p>
                <h2>Welcome back, {displayName}</h2>
                <p>
                  {formatLongDate(todayKey)} is already on the record. Your tracker
                  remembers what got done and what did not.
                </p>
              </article>

              <article className="home-tile snapshot-tile">
                <p className="mini-label">Daily Snapshot</p>
                <h2>{completedToday} completed</h2>
                <span className="snapshot-subtitle">
                  {missedToday} still waiting for you
                </span>
                <div className="spotlight-meter" aria-hidden="true">
                  <span style={{ width: `${completionRate}%` }} />
                </div>
                <p>
                  Your selected routine is <strong>{selectedSchedule.name}</strong>.
                  The day still looks editable.
                </p>
              </article>
            </div>

            <button
              type="button"
              className="home-tile long-tile"
              onClick={() => setActiveView('tasks')}
            >
              <div>
                <p className="mini-label">Continue</p>
                <h2>Go to tasks</h2>
                <p>
                  Open the daily tracker, switch schedules, and update today&apos;s
                  checkboxes.
                </p>
              </div>
              <span className="tile-arrow" aria-hidden="true">
                -&gt;
              </span>
            </button>
          </section>
        </main>
        {profileSheet}
      </>
    )
  }

  return (
    <>
      <main className="app-shell">
        <section className="sidebar-panel">
          <div className="brand-block">
            <div className="sidebar-topbar">
              <button
                type="button"
                className="back-button"
                onClick={() => setActiveView('home')}
              >
                Home
              </button>
              <ProfileMenu
                theme={theme}
                onToggleTheme={toggleTheme}
                user={session.user}
                onSignOut={handleSignOut}
                isOpen={profileMenuOpen}
                onToggleMenu={() => setProfileMenuOpen((open) => !open)}
                onViewProfile={() => {
                  setProfilePanelOpen(true)
                  setProfileMenuOpen(false)
                }}
                menuRef={profileMenuRef}
                embedded
              />
            </div>
            <p className="eyebrow">TickWise</p>
            <h1>Daily accountability, with receipts.</h1>
            <p className="sidebar-copy">
              Pick the kind of day you are having, then track whether today earned
              a checkbox or an excuse.
            </p>
          </div>

          {syncError ? <p className="auth-error">{syncError}</p> : null}
          {syncBusy ? <p className="sync-note">Syncing with Supabase...</p> : null}

          <div className="schedule-list">
            {schedules.map((schedule) => {
              const doneCount = schedule.tasks.filter(
                (task) => task.history[todayKey],
              ).length
              const isEditing = editingScheduleId === schedule.id

              return (
                <div
                  key={schedule.id}
                  className={`schedule-card ${
                    schedule.id === selectedScheduleId ? 'active' : ''
                  } ${isEditing ? 'editing' : ''}`}
                >
                  {isEditing ? (
                    <div className="schedule-editor">
                      <label className="schedule-field">
                        <span className="mini-label">Name</span>
                        <input
                          type="text"
                          value={scheduleDraft.name}
                          onChange={(event) =>
                            setScheduleDraft((currentDraft) => ({
                              ...currentDraft,
                              name: event.target.value,
                            }))
                          }
                        />
                      </label>
                      <label className="schedule-field">
                        <span className="mini-label">Tone</span>
                        <input
                          type="text"
                          value={scheduleDraft.tone}
                          onChange={(event) =>
                            setScheduleDraft((currentDraft) => ({
                              ...currentDraft,
                              tone: event.target.value,
                            }))
                          }
                        />
                      </label>
                      <label className="schedule-field">
                        <span className="mini-label">Description</span>
                        <textarea
                          value={scheduleDraft.description}
                          onChange={(event) =>
                            setScheduleDraft((currentDraft) => ({
                              ...currentDraft,
                              description: event.target.value,
                            }))
                          }
                        />
                      </label>
                      <div className="schedule-actions">
                        <button
                          type="button"
                          className="mini-button"
                          onClick={() => saveScheduleEdits(schedule.id)}
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          className="mini-button muted"
                          onClick={cancelEditingSchedule}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="schedule-select"
                        onClick={() => setSelectedScheduleId(schedule.id)}
                      >
                        <span className="schedule-name">{schedule.name}</span>
                        <span className="schedule-tone">{schedule.tone}</span>
                        <span className="schedule-description">
                          {schedule.description}
                        </span>
                        <span className="schedule-meta">
                          {doneCount}/{schedule.tasks.length || 0} done today
                        </span>
                      </button>
                      <div className="schedule-actions">
                        <button
                          type="button"
                          className="mini-button muted"
                          onClick={() => startEditingSchedule(schedule)}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className="mini-button danger"
                          onClick={() => removeSchedule(schedule.id)}
                          disabled={schedules.length === 1}
                        >
                          Remove
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )
            })}
          </div>

          <form className="schedule-create" onSubmit={addSchedule}>
            <p className="mini-label">Add day type</p>
            <label className="schedule-field">
              <span className="visually-hidden">Day type name</span>
              <input
                type="text"
                value={newScheduleDraft.name}
                onChange={(event) =>
                  setNewScheduleDraft((currentDraft) => ({
                    ...currentDraft,
                    name: event.target.value,
                  }))
                }
                placeholder="Day Type 3"
              />
            </label>
            <label className="schedule-field">
              <span className="visually-hidden">Day type tone</span>
              <input
                type="text"
                value={newScheduleDraft.tone}
                onChange={(event) =>
                  setNewScheduleDraft((currentDraft) => ({
                    ...currentDraft,
                    tone: event.target.value,
                  }))
                }
                placeholder="Tone or purpose"
              />
            </label>
            <label className="schedule-field">
              <span className="visually-hidden">Day type description</span>
              <textarea
                value={newScheduleDraft.description}
                onChange={(event) =>
                  setNewScheduleDraft((currentDraft) => ({
                    ...currentDraft,
                    description: event.target.value,
                  }))
                }
                placeholder="Short description for this routine"
              />
            </label>
            <button type="submit" className="primary-button add-schedule-button">
              Add day type
            </button>
          </form>

          <div className="sidebar-footer">
            <div>
              <p className="mini-label">Today</p>
              <strong>{formatLongDate(todayKey)}</strong>
            </div>
            <div>
              <p className="mini-label">Current score</p>
              <strong>{completionRate}% complete</strong>
            </div>
          </div>
        </section>

        <section className="main-panel">
          <header className="main-header">
            <div>
              <p className="eyebrow">Selected Schedule</p>
              <h2>{selectedSchedule.name}</h2>
              <p className="main-copy">{selectedSchedule.description}</p>
            </div>

            <div className="stats-strip">
              <div className="stat-card">
                <span className="stat-value">{selectedSchedule.tasks.length}</span>
                <span className="stat-label">Tasks in rotation</span>
              </div>
              <div className="stat-card">
                <span className="stat-value">{completedToday}</span>
                <span className="stat-label">Completed today</span>
              </div>
              <div className="stat-card">
                <span className="stat-value">{completionRate}%</span>
                <span className="stat-label">Completion rate</span>
              </div>
            </div>
          </header>

          <section className="composer-panel">
            <form className="task-form" onSubmit={addTask}>
              <label className="input-shell" htmlFor="task-input">
                <span className="mini-label">Add task</span>
                <input
                  id="task-input"
                  type="text"
                  value={draftTask}
                  onChange={(event) => setDraftTask(event.target.value)}
                  placeholder="Add a task that should count today"
                />
              </label>
              <button className="primary-button" type="submit">
                Add task
              </button>
            </form>
          </section>

          <section className="table-panel">
            <div className="table-topbar">
              <div>
                <p className="mini-label">Today&apos;s board</p>
                <h3>{formatLongDate(todayKey)}</h3>
              </div>
              <p className="history-copy">
                Previous days stay attached to each task so the pattern is visible,
                not just today&apos;s mood.
              </p>
            </div>

            <div className="task-table" role="table" aria-label="Task tracker">
              <div className="table-header" role="row">
                <span role="columnheader">Task</span>
                <span role="columnheader">Today</span>
                <span role="columnheader">Recent days</span>
                <span role="columnheader" className="actions-header">
                  Remove
                </span>
              </div>

              {selectedSchedule.tasks.length === 0 ? (
                <div className="empty-state">
                  <h3>No tasks yet</h3>
                  <p>
                    Add the first commitment for this schedule and start building a
                    visible record.
                  </p>
                </div>
              ) : (
                selectedSchedule.tasks.map((task) => (
                  <div className="table-row" role="row" key={task.id}>
                    <div className="task-cell" role="cell">
                      <strong>{task.title}</strong>
                      <span>
                        {Object.values(task.history).filter(Boolean).length} days
                        completed
                      </span>
                    </div>

                    <div className="checkbox-cell" role="cell">
                      <label className="checkbox-shell">
                        <input
                          type="checkbox"
                          checked={Boolean(task.history[todayKey])}
                          onChange={() => toggleTaskForToday(task.id)}
                        />
                        <span className="checkbox-ui" aria-hidden="true" />
                      </label>
                    </div>

                    <div className="history-cell" role="cell">
                      {recentDays.map((dateKey) => (
                        <div className="history-pill" key={dateKey}>
                          <span className="history-date">
                            {formatShortDate(dateKey)}
                          </span>
                          <span
                            className={`history-status ${
                              task.history[dateKey] ? 'done' : 'missed'
                            }`}
                            title={`${formatLongDate(dateKey)}: ${
                              task.history[dateKey] ? 'Completed' : 'Missed'
                            }`}
                          />
                        </div>
                      ))}
                    </div>

                    <div className="remove-cell" role="cell">
                      <button
                        type="button"
                        className="ghost-button"
                        onClick={() => removeTask(task.id)}
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>
        </section>
      </main>
      {profileSheet}
    </>
  )
}

export default App
