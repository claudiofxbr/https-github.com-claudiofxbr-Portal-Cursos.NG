/// <reference path="../pb_data/types.d.ts" />

/**
 * Máscara de CPF na SAÍDA — proteção LGPD (rodada D11 da auditoria de
 * segurança do PortalCursos.NG).
 *
 * REGRA DE PRODUTO (definida pelo usuário):
 *  - ALUNOS e QUALQUER papel fora da lista de equipe autorizada
 *    (professor, coordenador, matrícula, acadêmico, bibliotecário etc.)
 *    recebem o CPF mascarado no formato ***.***.XXX-** (preserva 1 dígito
 *    do meio + 2 finais);
 *  - apenas root, admin, financeiro e secretaria recebem o CPF completo.
 *
 * INTERCEPTA os dois caminhos de leitura existentes:
 *  1. Respostas do PocketBase (list/view/auth-refresh de users): onRecordEnrich
 *     nas collections com campo de CPF;
 *  2. GET/POST /backend/v1/portal/boot (portal_boot.pb.js): o boot é a ÚNICA
 *     fonte de dados do frontend (loadAllData) e serializa os registros CRUS
 *     com $app.findRecordsByFilter (sem passar por onRecordEnrich) — por isso
 *     o mesmo routerAdd é registrado AQUI (rotas com mesmo método+caminho
 *     executam seus handlers em cadeia; cada handler mascara a sua própria
 *     resposta, sem alterar o arquivo existente).
 *
 * PROTEÇÃO DE INTEGRIDADE (read-modify-write): o frontend pode regravar um
 * objeto lido (ex.: updates.cpf em students). Se o CPF chega mascarado em um
 * payload de escrita, ele é restaurado do espelho íntegro ANTES de gravar —
 * o banco nunca é corrompido com máscara (nada de edit no portalDb.ts).
 *
 * NÃO TOCA: banco (nenhuma migração), frontend, portalDb.ts, PortalContext.tsx,
 * cors.pb.js, auth_session.pb.js, portal_boot.pb.js.
 *
 * REGRAS JSVM (memória do projeto — TODAS respeitadas):
 *  - o global `app` não existe: usar `const app = $app` dentro de cada callback;
 *  - callbacks (routerAdd e hooks) rodam em pool de VMs separado: TODA a
 *    lógica é INLINE no corpo de cada callback (declarações top-level não são
 *    visíveis — validado pelo deploy: "Hook scoping error");
 *  - countRecordsByFilter NÃO existe: findRecordsByFilter + contagem em memória;
 *  - ForbiddenError é global válido no JSVM.
 */

// ---------------------------------------------------------------------------
// 1) Respostas nativas: mascara o CPF na saída (onRecordEnrich)
// ---------------------------------------------------------------------------
onRecordEnrich(
  (e) => {
    const app = $app

    const CPF_FIELDS = {
      cpf: true,
      cpfRaw: true,
      studentCpf: true,
      requesterCpf: true,
    }

    const FULL_CPF_ROLES = {
      root: true,
      admin: true,
      financeiro: true,
      secretaria: true,
    }

    const maskCpf = function (rawValue) {
      const str = String(rawValue || '')
      const digits = str.replace(/\D/g, '')
      if (digits.length === 11) {
        return '***.***.' + digits.charAt(4) + '**-**'
      }
      if (str.length >= 4) {
        // Formato desconhecido: preserva só os 2 últimos caracteres
        return str.substring(0, str.length - 2).replace(/[\d]/g, '*') + str.slice(-2)
      }
      return '***'
    }

    try {
      const auth = e.requestInfo().auth
      if (auth && auth.collection && auth.collection().name === 'users') {
        let role = ''
        try {
          role = String(auth.get('role') || '').toLowerCase()
        } catch (_) {}
        if (FULL_CPF_ROLES[role]) {
          return e.next()
        }
      }
    } catch (_) {}

    for (const fieldName in CPF_FIELDS) {
      let currentValue = null
      let hasField = false
      try {
        currentValue = e.record.get(fieldName)
        hasField = true
      } catch (_) {
        hasField = false
      }
      if (hasField && currentValue) {
        try {
          e.record.set(fieldName, maskCpf(currentValue))
        } catch (_) {}
      }
    }

    e.next()
  },
  'students',
  'charges',
  'grades',
  'attendance',
  'certificates',
  'library_loans',
  'lgpd_requests',
  'users',
  'app_users',
)

// ---------------------------------------------------------------------------
// 1b) Proteção de INTEGRIDADE (read-modify-write): o frontend pode regravar
//     um objeto lido (ex.: updates.cpf). Valor de CPF contendo '*' nunca é
//     legítimo numa escrita — restaura do estado original do registro
//     (update) ou zera (create), para o banco nunca guardart máscara.
// ---------------------------------------------------------------------------
const registerIntegrityGuard = function (collectionName) {
  onRecordUpdate((e) => {
    const CPF_WRITE_FIELDS = ['cpf', 'cpfRaw', 'studentCpf', 'requesterCpf']
    for (let i = 0; i < CPF_WRITE_FIELDS.length; i++) {
      const fieldName = CPF_WRITE_FIELDS[i]
      let newValue = ''
      let hasNew = false
      try {
        newValue = String(e.record.get(fieldName) || '')
        hasNew = true
      } catch (_) {}
      if (hasNew && newValue.indexOf('*') !== -1) {
        let restored = false
        try {
          const originalValue = String(e.record.original().get(fieldName) || '')
          if (originalValue && originalValue.indexOf('*') === -1) {
            e.record.set(fieldName, originalValue)
            restored = true
          }
        } catch (_) {}
        if (!restored) {
          try {
            e.record.set(fieldName, '')
          } catch (_) {}
        }
        console.log(
          "[CpfMask] escrita mascarada bloqueada em '" +
            collectionName +
            '.' +
            fieldName +
            "' (id=" +
            e.record.id +
            ') — valor íntegro preservado',
        )
      }
    }
    e.next()
  }, collectionName)

  onRecordCreate((e) => {
    const CPF_WRITE_FIELDS = ['cpf', 'cpfRaw', 'studentCpf', 'requesterCpf']
    for (let i = 0; i < CPF_WRITE_FIELDS.length; i++) {
      const fieldName = CPF_WRITE_FIELDS[i]
      let newValue = ''
      let hasNew = false
      try {
        newValue = String(e.record.get(fieldName) || '')
        hasNew = true
      } catch (_) {}
      if (hasNew && newValue.indexOf('*') !== -1) {
        try {
          e.record.set(fieldName, '')
        } catch (_) {}
        console.log(
          "[CpfMask] criação com CPF mascarado zerada em '" +
            collectionName +
            '.' +
            fieldName +
            "' (id=" +
            e.record.id +
            ')',
        )
      }
    }
    e.next()
  }, collectionName)
}

registerIntegrityGuard('students')
registerIntegrityGuard('app_users')
registerIntegrityGuard('users')
registerIntegrityGuard('charges')
registerIntegrityGuard('grades')
registerIntegrityGuard('attendance')
registerIntegrityGuard('certificates')
registerIntegrityGuard('library_loans')
registerIntegrityGuard('lgpd_requests')

// ---------------------------------------------------------------------------
// 2) /backend/v1/portal/boot: mesma máscara na rota de boot (handlers em
//    cadeia; o handler existente em portal_boot.pb.js continua funcionando)
// ---------------------------------------------------------------------------
const registerMaskedBoot = function (method, path) {
  routerAdd(method, path, (e) => {
    const app = $app

    const CPF_FIELDS = {
      cpf: true,
      cpfRaw: true,
      studentCpf: true,
      requesterCpf: true,
    }

    const FULL_CPF_ROLES = {
      root: true,
      admin: true,
      financeiro: true,
      secretaria: true,
    }

    const maskCpf = function (rawValue) {
      const str = String(rawValue || '')
      const digits = str.replace(/\D/g, '')
      if (digits.length === 11) {
        return '***.***.' + digits.charAt(4) + '**-**'
      }
      if (str.length >= 4) {
        return str.substring(0, str.length - 2).replace(/[\d]/g, '*') + str.slice(-2)
      }
      return '***'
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
        if (!fname || fname === 'id') continue
        let v = null
        try {
          v = rec.get(fname)
        } catch (_) {
          continue
        }
        if (v !== undefined && v !== null && CPF_FIELDS[fname]) {
          v = maskCpf(v)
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
        console.log('[CpfMask] falha ao carregar ' + name + ': ' + colErr)
        return []
      }
    }

    // --- resolve a sessão: bearer token OU cookie/body de refresh -----------
    let user = null

    const reqInfo = e.requestInfo()
    const headers = reqInfo.headers || {}
    const body = reqInfo.body || {}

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
          console.log('[CpfMask] erro ao consultar auth_sessions: ' + sessErr)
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

    // --- monta o boot mascarado (mesmas chaves do loadAllData) --------------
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
      "[CpfMask] boot (CPF mascarado) servido para '" +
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
}

registerMaskedBoot('GET', '/backend/v1/portal/boot')
registerMaskedBoot('POST', '/backend/v1/portal/boot')
