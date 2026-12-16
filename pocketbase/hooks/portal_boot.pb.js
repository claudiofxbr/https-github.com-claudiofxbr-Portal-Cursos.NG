/// <reference path="../pb_data/types.d.ts" />

/**
 * Boot server-side do PortalCursos.NG — Passo 1 do plano A1 (v0.0.14x)
 *
 * Rota autenticada que serve, com privilégio do SERVIDOR (hooks rodam com
 * acesso total ao banco, sem conta de serviço), os mesmos dados que o
 * portalDb.ts hoje carrega autenticando-se como svc@ (loadAllData):
 * 27 collections de negócio + usuários, no mesmo formato de chaves do
 * frontend. O passo 2 do plano trocará o auth svc@ do frontend por esta rota.
 *
 * Sessão válida (mesmo mecanismo do auth_session.pb.js):
 *   - Access token nativo no cabeçalho Authorization (com/sem "Bearer "), OU
 *   - Refresh token opaco no cookie HttpOnly pc_refresh_token (ou body.refreshToken),
 *     conferido por hash SHA-256 na collection auth_sessions (não revogado, não expirado).
 *
 * Respostas: 200 + JSON de boot | 401 sem sessão válida | 403 conta bloqueada/inativa.
 *
 * Passa pelo middleware CORS global existente (cors.pb.js, allowlist exata de
 * origens) — nenhuma alteração nele ou no auth_session.pb.js.
 *
 * NOTAS JSVM (memória do projeto — TODAS respeitadas):
 *  - o global `app` não existe: usar `const app = $app` dentro do callback;
 *  - callbacks de routerAdd rodam em pool de VMs separado: TODA a lógica é
 *    INLINE no corpo do callback (declarações top-level não são visíveis);
 *  - countRecordsByFilter NÃO existe: findRecordsByFilter (filtro vazio é
 *    válido — padrão do data_audit.pb.js); contagens em memória;
 *  - nada de $http.send loopback com URL relativa;
 *  - rotas customizadas não aparecem no stream "requests": diagnosticar pelo
 *    stream "hooks" e pela collection auth_sessions.
 */

// ---------------------------------------------------------------------------
// GET /backend/v1/portal/boot
// ---------------------------------------------------------------------------
routerAdd('GET', '/backend/v1/portal/boot', (e) => {
  const app = $app
  const reqInfo = e.requestInfo()
  const headers = reqInfo.headers || {}
  const body = reqInfo.body || {}

  // --- serialização genérica de um registro em objeto simples -------------
  const SKIP_FIELDS = {
    tokenKey: true,
    passwordHash: true,
    collectionId: true,
    collectionName: true,
  }
  const serializeRecord = function (rec) {
    const out = { id: rec.id }
    let fields = []
    try {
      fields = rec.collection().fields
    } catch (_) {
      fields = []
    }
    for (let i = 0; i < fields.length; i++) {
      let fname = ''
      try {
        fname = String(fields[i].name || '')
      } catch (_) {
        continue
      }
      if (!fname || fname === 'id' || SKIP_FIELDS[fname]) continue
      let v = null
      try {
        v = rec.get(fname)
      } catch (_) {
        continue
      }
      out[fname] = v === undefined ? null : v
    }
    return out
  }

  // --- carrega uma collection inteira (ordenada), tolerante a falha -------
  const loadAll = function (name, sort) {
    try {
      const list = app.findRecordsByFilter(name, '', sort || '-created', 0, 0)
      const items = []
      for (let i = 0; i < (list ? list.length : 0); i++) {
        items.push(serializeRecord(list[i]))
      }
      return items
    } catch (colErr) {
      console.log('[PortalBoot] falha ao carregar ' + name + ': ' + colErr)
      return []
    }
  }

  // --- resolve a sessão: bearer token OU cookie/body de refresh -----------
  let user = null

  const rawAuth = String(headers['authorization'] || headers['Authorization'] || '').trim()
  const nativeToken = rawAuth.replace(/^Bearer\s+/i, '').trim()
  if (nativeToken) {
    try {
      const u = app.findAuthRecordByToken(nativeToken, 'auth')
      if (u && u.collection().name === 'users') user = u
    } catch (_) {}
  }

  if (!user) {
    let refreshToken = ''
    const rawCookie = String(headers['cookie'] || headers['Cookie'] || '')
    if (rawCookie) {
      const parts = rawCookie.split(';')
      for (let i = 0; i < parts.length; i++) {
        const p = parts[i].trim()
        if (p.indexOf('pc_refresh_token=') === 0) {
          refreshToken = decodeURIComponent(p.substring('pc_refresh_token='.length))
          break
        }
      }
    }
    if (!refreshToken) refreshToken = String(body.refreshToken || '').trim()

    if (refreshToken) {
      let session = null
      try {
        const list = app.findRecordsByFilter(
          'auth_sessions',
          'refreshTokenHash = {:hash} && revoked = false',
          '-created',
          1,
          0,
          { hash: $security.sha256(refreshToken) },
        )
        if (list && list.length > 0) session = list[0]
      } catch (sessErr) {
        console.log('[PortalBoot] erro ao consultar auth_sessions: ' + sessErr)
      }
      if (session) {
        const expiresAtTime = new Date(session.getString('expiresAt')).getTime()
        if (expiresAtTime > Date.now()) {
          try {
            const u = app.findRecordById('users', session.getString('userId'))
            if (u && u.collection().name === 'users') user = u
          } catch (_) {}
        }
      }
    }
  }

  if (!user) {
    return e.json(401, { error: 'Não autenticado.' })
  }

  const userStatus = user.getString('status')
  if (userStatus === 'bloqueado' || userStatus === 'inativo') {
    return e.json(403, { error: 'Usuário bloqueado ou inativo.' })
  }

  // --- montagem do boot (mesmas chaves do loadAllData do portalDb.ts) -----
  let email = ''
  try {
    email = user.email()
  } catch (_) {
    email = ''
  }

  const usersRaw = loadAll('users', 'name')
  const users = []
  for (let i = 0; i < usersRaw.length; i++) {
    const rec = usersRaw[i]
    // oculta a conta de serviço dedicada e respeita o emailVisibility
    if (rec.email === 'svc@portalcursos.ng') continue
    let visible = true
    try {
      visible = Boolean(app.findRecordById('users', rec.id).get('emailVisibility'))
    } catch (_) {}
    if (!visible) rec.email = ''
    users.push(rec)
  }

  const libSettings = loadAll('library_settings', '-created')

  const boot = {
    users: users,
    students: loadAll('students', '-created'),
    courses: loadAll('courses', '-created'),
    charges: loadAll('charges', '-created'),
    priceTable: loadAll('price_table_items', '-created'),
    priceAuditLogs: loadAll('price_audit_logs', '-created'),
    billingExceptions: loadAll('billing_exceptions', '-created'),
    tickets: loadAll('maintenance_tickets', '-created'),
    lgpdRequests: loadAll('lgpd_requests', '-created'),
    expenses: loadAll('expenses', '-date'),
    grades: loadAll('grades', '-created'),
    attendance: loadAll('attendance', '-date'),
    lessonProgress: loadAll('lesson_progress', 'lessonId'),
    courseMaterials: loadAll('course_materials', '-created'),
    calendarEvents: loadAll('calendar_events', 'startDate'),
    studentNotifications: loadAll('student_notifications', '-created'),
    studentSupportTickets: loadAll('student_support_tickets', '-created'),
    certificates: loadAll('certificates', '-created'),
    eadCourses: loadAll('ead_courses', '-created'),
    eadLessons: loadAll('ead_lessons', 'orderIndex'),
    eadMaterials: loadAll('ead_materials', 'orderIndex'),
    libraryBooks: loadAll('library_books', 'title'),
    libraryLoans: loadAll('library_loans', '-created'),
    librarySettings: libSettings.length > 0 ? libSettings[0] : null,
    courseEnrollments: loadAll('course_enrollments', '-created'),
    classes: loadAll('classes', '-created'),
    classSchedules: loadAll('class_schedules', 'startTime'),
  }

  console.log(
    "[PortalBoot] boot servido para '" +
      email +
      "' (role=" +
      user.getString('role') +
      '), coleções=' +
      Object.keys(boot).length,
  )

  return e.json(200, {
    generatedAt: new Date().toISOString(),
    user: {
      id: user.id,
      email: email,
      name: user.getString('name'),
      role: user.getString('role'),
      status: userStatus,
    },
    data: boot,
  })
})

// ---------------------------------------------------------------------------
// POST /backend/v1/portal/boot — mesmo comportamento do GET (lógica inline
// duplicada: declarações top-level não são visíveis dentro de callbacks no
// pool de VMs do JSVM)
// ---------------------------------------------------------------------------
routerAdd('POST', '/backend/v1/portal/boot', (e) => {
  const app = $app
  const reqInfo = e.requestInfo()
  const headers = reqInfo.headers || {}
  const body = reqInfo.body || {}

  const SKIP_FIELDS = {
    tokenKey: true,
    passwordHash: true,
    collectionId: true,
    collectionName: true,
  }
  const serializeRecord = function (rec) {
    const out = { id: rec.id }
    let fields = []
    try {
      fields = rec.collection().fields
    } catch (_) {
      fields = []
    }
    for (let i = 0; i < fields.length; i++) {
      let fname = ''
      try {
        fname = String(fields[i].name || '')
      } catch (_) {
        continue
      }
      if (!fname || fname === 'id' || SKIP_FIELDS[fname]) continue
      let v = null
      try {
        v = rec.get(fname)
      } catch (_) {
        continue
      }
      out[fname] = v === undefined ? null : v
    }
    return out
  }

  const loadAll = function (name, sort) {
    try {
      const list = app.findRecordsByFilter(name, '', sort || '-created', 0, 0)
      const items = []
      for (let i = 0; i < (list ? list.length : 0); i++) {
        items.push(serializeRecord(list[i]))
      }
      return items
    } catch (colErr) {
      console.log('[PortalBoot] falha ao carregar ' + name + ': ' + colErr)
      return []
    }
  }

  let user = null

  const rawAuth = String(headers['authorization'] || headers['Authorization'] || '').trim()
  const nativeToken = rawAuth.replace(/^Bearer\s+/i, '').trim()
  if (nativeToken) {
    try {
      const u = app.findAuthRecordByToken(nativeToken, 'auth')
      if (u && u.collection().name === 'users') user = u
    } catch (_) {}
  }

  if (!user) {
    let refreshToken = ''
    const rawCookie = String(headers['cookie'] || headers['Cookie'] || '')
    if (rawCookie) {
      const parts = rawCookie.split(';')
      for (let i = 0; i < parts.length; i++) {
        const p = parts[i].trim()
        if (p.indexOf('pc_refresh_token=') === 0) {
          refreshToken = decodeURIComponent(p.substring('pc_refresh_token='.length))
          break
        }
      }
    }
    if (!refreshToken) refreshToken = String(body.refreshToken || '').trim()

    if (refreshToken) {
      let session = null
      try {
        const list = app.findRecordsByFilter(
          'auth_sessions',
          'refreshTokenHash = {:hash} && revoked = false',
          '-created',
          1,
          0,
          { hash: $security.sha256(refreshToken) },
        )
        if (list && list.length > 0) session = list[0]
      } catch (sessErr) {
        console.log('[PortalBoot] erro ao consultar auth_sessions: ' + sessErr)
      }
      if (session) {
        const expiresAtTime = new Date(session.getString('expiresAt')).getTime()
        if (expiresAtTime > Date.now()) {
          try {
            const u = app.findRecordById('users', session.getString('userId'))
            if (u && u.collection().name === 'users') user = u
          } catch (_) {}
        }
      }
    }
  }

  if (!user) {
    return e.json(401, { error: 'Não autenticado.' })
  }

  const userStatus = user.getString('status')
  if (userStatus === 'bloqueado' || userStatus === 'inativo') {
    return e.json(403, { error: 'Usuário bloqueado ou inativo.' })
  }

  let email = ''
  try {
    email = user.email()
  } catch (_) {
    email = ''
  }

  const usersRaw = loadAll('users', 'name')
  const users = []
  for (let i = 0; i < usersRaw.length; i++) {
    const rec = usersRaw[i]
    if (rec.email === 'svc@portalcursos.ng') continue
    let visible = true
    try {
      visible = Boolean(app.findRecordById('users', rec.id).get('emailVisibility'))
    } catch (_) {}
    if (!visible) rec.email = ''
    users.push(rec)
  }

  const libSettings = loadAll('library_settings', '-created')

  const boot = {
    users: users,
    students: loadAll('students', '-created'),
    courses: loadAll('courses', '-created'),
    charges: loadAll('charges', '-created'),
    priceTable: loadAll('price_table_items', '-created'),
    priceAuditLogs: loadAll('price_audit_logs', '-created'),
    billingExceptions: loadAll('billing_exceptions', '-created'),
    tickets: loadAll('maintenance_tickets', '-created'),
    lgpdRequests: loadAll('lgpd_requests', '-created'),
    expenses: loadAll('expenses', '-date'),
    grades: loadAll('grades', '-created'),
    attendance: loadAll('attendance', '-date'),
    lessonProgress: loadAll('lesson_progress', 'lessonId'),
    courseMaterials: loadAll('course_materials', '-created'),
    calendarEvents: loadAll('calendar_events', 'startDate'),
    studentNotifications: loadAll('student_notifications', '-created'),
    studentSupportTickets: loadAll('student_support_tickets', '-created'),
    certificates: loadAll('certificates', '-created'),
    eadCourses: loadAll('ead_courses', '-created'),
    eadLessons: loadAll('ead_lessons', 'orderIndex'),
    eadMaterials: loadAll('ead_materials', 'orderIndex'),
    libraryBooks: loadAll('library_books', 'title'),
    libraryLoans: loadAll('library_loans', '-created'),
    librarySettings: libSettings.length > 0 ? libSettings[0] : null,
    courseEnrollments: loadAll('course_enrollments', '-created'),
    classes: loadAll('classes', '-created'),
    classSchedules: loadAll('class_schedules', 'startTime'),
  }

  console.log(
    "[PortalBoot] boot servido para '" +
      email +
      "' (role=" +
      user.getString('role') +
      '), coleções=' +
      Object.keys(boot).length,
  )

  return e.json(200, {
    generatedAt: new Date().toISOString(),
    user: {
      id: user.id,
      email: email,
      name: user.getString('name'),
      role: user.getString('role'),
      status: userStatus,
    },
    data: boot,
  })
})
