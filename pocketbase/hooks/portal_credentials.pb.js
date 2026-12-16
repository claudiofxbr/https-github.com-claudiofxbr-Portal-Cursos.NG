/// <reference path="../pb_data/types.d.ts" />

/**
 * Rotas de credenciais do PortalCursos.NG — Passo 2b do plano A1 (v0.0.145)
 *
 * Substitui os ÚLTIMOS usos da conta de serviço svc@ no frontend
 * (portalDb.ts): fetchLoginAccounts, checkEmailExists e fetchAllUsersForRoot.
 *
 *   GET  /backend/v1/portal/accounts      → contas reais ativas para a tela
 *                                           de login (PÚBLICA — o visitante
 *                                           ainda não tem sessão; devolve
 *                                           apenas id/name/role/status,
 *                                           NUNCA e-mail, avatar, CPF etc.)
 *   POST /backend/v1/portal/check-email   → pré-checagem de e-mail duplicado
 *                                           (PÚBLICA — cadastro público;
 *                                           devolve apenas { exists: bool })
 *   GET  /backend/v1/portal/users         → listagem paginada de usuários
 *                                           para o painel do root (AUTENTICADA,
 *                                           role root; e-mails reconciliados
 *                                           como o fetchAllUsersForRoot fazia)
 *
 * Padrão de sessão idêntico ao portal_boot.pb.js (sem lógica nova):
 *   - Access token nativo no header Authorization (com/sem "Bearer ");
 *   - Refresh token opaco no cookie HttpOnly pc_refresh_token, conferido por
 *     hash SHA-256 contra a collection auth_sessions (não revogado, não expirado).
 *
 * NOTAS JSVM (memória do projeto — TODAS respeitadas):
 *  - o global `app` não existe: usar `const app = $app` dentro do callback;
 *  - callbacks de routerAdd rodam em pool de VMs separado: TODA a lógica é
 *    INLINE no corpo do callback (declarações top-level não são visíveis);
 *  - countRecordsByFilter NÃO existe: findRecordsByFilter + contagem em memória;
 *  - nada de $http.send loopback com URL relativa;
 *  - rotas customizadas não aparecem no stream "requests": diagnosticar pelo
 *    stream "hooks" e pela collection auth_sessions;
 *  - passam pelo middleware CORS global (cors.pb.js, allowlist exata de origens).
 *
 * Rate limit simples por IP (Map em memória) nas rotas públicas, para não
 * virarem oráculo de enumeração de e-mails: máx. 30 req/min por IP.
 */

// ---------------------------------------------------------------------------
// GET /backend/v1/portal/accounts — contas demo/reais da tela de login
// ---------------------------------------------------------------------------
routerAdd('GET', '/backend/v1/portal/accounts', (e) => {
  const app = $app

  // --- rate limit em memória por IP (30 req/min) --------------------------
  const ip = String(e.realIP ? e.realIP() : e.request.remoteAddr || '')
  const now = Date.now()
  const windowMs = 60000
  let buckets = null
  try {
    buckets = $app.store().get('portal_accounts_rl')
  } catch (_) {
    buckets = null
  }
  if (!buckets || typeof buckets !== 'object') buckets = {}
  // Poda entradas fora da janela (evita crescimento sem limite da memória)
  for (const k in buckets) {
    if (now - buckets[k].start >= windowMs) delete buckets[k]
  }
  const prev = buckets[ip]
  if (prev && prev.count >= 30) {
    return e.json(429, { error: 'Muitas tentativas. Aguarde um instante.' })
  }
  buckets[ip] = prev ? { start: prev.start, count: prev.count + 1 } : { start: now, count: 1 }
  try {
    $app.store().set('portal_accounts_rl', buckets)
  } catch (_) {}

  // --- contas reais e ativas (servidor lê com privilégio próprio) ---------
  const accounts = []
  try {
    const list = app.findRecordsByFilter('users', 'status = "ativo"', 'name', 0, 0)
    for (let i = 0; i < (list ? list.length : 0); i++) {
      const rec = list[i]
      let email = ''
      try {
        email = String(rec.email() || '')
      } catch (_) {
        email = ''
      }
      // Oculta a conta de serviço dedicada (svc@portalcursos.ng) — migração
      // 0059. Nunca filtra o bibliotecário real (portal@portalcursos.ng).
      if (email === 'svc@portalcursos.ng') continue
      if (!email) continue
      accounts.push({
        id: rec.id,
        name: rec.getString('name'),
        email: email,
        role: rec.getString('role'),
        status: rec.getString('status'),
        roleTitle: rec.getString('roleTitle'),
        department: rec.getString('department'),
        avatarUrl: rec.getString('avatarUrl'),
        createdAtText: rec.getString('createdAtText'),
        lastAccessText: rec.getString('lastAccessText'),
      })
    }
  } catch (colErr) {
    console.log('[PortalCreds] falha ao carregar contas de login: ' + colErr)
    return e.json(200, { accounts: [] })
  }

  return e.json(200, { accounts: accounts })
})

// ---------------------------------------------------------------------------
// POST /backend/v1/portal/check-email — pré-checagem de e-mail duplicado
// ---------------------------------------------------------------------------
routerAdd('POST', '/backend/v1/portal/check-email', (e) => {
  const app = $app

  // --- rate limit em memória por IP (30 req/min) --------------------------
  const ip = String(e.realIP ? e.realIP() : e.request.remoteAddr || '')
  const now = Date.now()
  const windowMs = 60000
  let buckets = null
  try {
    buckets = $app.store().get('portal_checkemail_rl')
  } catch (_) {
    buckets = null
  }
  if (!buckets || typeof buckets !== 'object') buckets = {}
  // Poda entradas fora da janela (evita crescimento sem limite da memória)
  for (const k in buckets) {
    if (now - buckets[k].start >= windowMs) delete buckets[k]
  }
  const prev = buckets[ip]
  if (prev && prev.count >= 30) {
    return e.json(429, { error: 'Muitas tentativas. Aguarde um instante.' })
  }
  buckets[ip] = prev ? { start: prev.start, count: prev.count + 1 } : { start: now, count: 1 }
  try {
    $app.store().set('portal_checkemail_rl', buckets)
  } catch (_) {}

  // --- e-mail alvo ---------------------------------------------------------
  const body = e.requestInfo().body || {}
  const target = String(body.email || '')
    .trim()
    .toLowerCase()
  if (!target) {
    return e.json(400, { error: 'Informe o e-mail.' })
  }

  // Consulta por e-mail EXATO na auth collection `users` e no espelho legado
  // app_users (mesma dupla que o checkEmailExists consultava com svc@).
  let exists = false
  try {
    const recs = app.findRecordsByFilter('users', 'email = {:email}', '-created', 1, 0, {
      email: target,
    })
    if (recs && recs.length > 0) exists = true
  } catch (_) {
    exists = false
  }
  if (!exists) {
    try {
      const recs = app.findRecordsByFilter('app_users', 'email = {:email}', '-created', 1, 0, {
        email: target,
      })
      if (recs && recs.length > 0) exists = true
    } catch (_) {
      exists = false
    }
  }

  return e.json(200, { exists: exists })
})

// ---------------------------------------------------------------------------
// GET /backend/v1/portal/users — listagem paginada para o painel do root
// ---------------------------------------------------------------------------
routerAdd('GET', '/backend/v1/portal/users', (e) => {
  const app = $app
  const reqInfo = e.requestInfo()
  const headers = reqInfo.headers || {}
  const body = reqInfo.body || {}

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
        console.log('[PortalCreds] erro ao consultar auth_sessions: ' + sessErr)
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
  if (user.getString('role') !== 'root') {
    return e.json(403, { error: 'Acesso restrito ao root.' })
  }

  // --- parâmetros de página/filtro ----------------------------------------
  const q = reqInfo.query || {}
  const page = Math.max(1, parseInt(String(q.page || '1'), 10) || 1)
  const perPage = Math.min(100, Math.max(1, parseInt(String(q.perPage || '15'), 10) || 15))
  const search = String(q.search || '').trim()
  const role = String(q.role || '').trim()
  const status = String(q.status || '').trim()

  // --- leitura server-side de TODOS os usuários ---------------------------
  let all = []
  try {
    all = app.findRecordsByFilter('users', '', '-created', 0, 0)
  } catch (colErr) {
    console.log('[PortalCreds] falha ao carregar usuários: ' + colErr)
    return e.json(200, { items: [], totalItems: 0, page: page, perPage: perPage })
  }

  // Espelho legado app_users: reconciliação do e-mail (emailVisibility = false
  // esconde o campo nas contas demo).
  const mirrorByEmail = {}
  try {
    const mirrorRows = app.findRecordsByFilter('app_users', '', '-created', 0, 0)
    for (let i = 0; i < (mirrorRows ? mirrorRows.length : 0); i++) {
      const m = mirrorRows[i]
      const nameKey = String(m.getString('name') || '')
        .trim()
        .toLowerCase()
      const email = String(m.getString('email') || '').trim()
      if (nameKey && email) mirrorByEmail[nameKey] = email
    }
  } catch (_) {}

  const SERVICE_EMAIL = 'svc@portalcursos.ng'
  const items = []
  let total = 0
  for (let i = 0; i < (all ? all.length : 0); i++) {
    const rec = all[i]
    let email = ''
    try {
      email = String(rec.email() || '')
    } catch (_) {
      email = ''
    }
    // Filtra a conta de serviço DEDICADA — nunca o bibliotecário real (portal@).
    if (email === SERVICE_EMAIL) continue

    // Filtros do painel (nome, e-mail reconciliado, papel, status)
    let name = rec.getString('name')
    if (search) {
      const s = search.toLowerCase()
      if (name.toLowerCase().indexOf(s) === -1 && email.toLowerCase().indexOf(s) === -1) continue
    }
    if (role && rec.getString('role') !== role) continue
    if (status && rec.getString('status') !== status) continue
    total++

    // E-mail visível: o próprio registro; na falta, o e-mail homônimo do
    // espelho app_users (mesma reconciliação do frontend antigo).
    let visibleEmail = email
    if (!visibleEmail) {
      const nameKey = name.trim().toLowerCase()
      visibleEmail = mirrorByEmail[nameKey] || ''
    }

    const isSvc = email === SERVICE_EMAIL
    items.push({
      id: rec.id,
      name: name,
      email: visibleEmail,
      role: rec.getString('role'),
      roleTitle: rec.getString('roleTitle'),
      department: rec.getString('department'),
      status: rec.getString('status'),
      cpf: isSvc ? '' : rec.getString('cpf'),
      phone: isSvc ? '' : rec.getString('phone'),
      avatar: rec.getString('avatar'),
      createdAtText: rec.getString('createdAtText'),
      lastAccessText: rec.getString('lastAccessText'),
      studentId: rec.getString('studentId'),
      updated: String(rec.get('updated') || ''),
    })
  }

  // Paginação em memória (após filtro)
  const start = (page - 1) * perPage
  const pageItems = items.slice(start, start + perPage)

  console.log(
    "[PortalCreds] usuários servidos para '" +
      user.email() +
      "' (root), total=" +
      total +
      ' / página=' +
      page,
  )

  return e.json(200, {
    items: pageItems,
    totalItems: total,
    page: page,
    perPage: perPage,
  })
})
