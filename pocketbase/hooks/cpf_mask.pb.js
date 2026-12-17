/// <reference path="../pb_data/types.d.ts" />

/**
 * Máscara de CPF na SAÍDA — proteção LGPD (rodada D11 da auditoria de
 * segurança do PortalCursos.NG).
 *
 * REGRA DE PRODUTO:
 *  - root, admin, financeiro e secretaria recebem o CPF completo;
 *  - demais papéis (aluno, coordenador, professor, acadêmico, matrícula,
 *    bibliotecário) recebem o CPF mascarado no formato ***.***.789-**
 *    (apenas os dígitos 7-9 visíveis). Nada é alterado no banco: a máscara
 *    existe somente no resultado da resposta.
 *
 * INTERCEPTA os dois caminhos de leitura:
 *  1. onRecordEnrich nas collections com campo de CPF (respostas nativas
 *     list/view/auth-refresh do PocketBase);
 *  2. GET/POST /backend/v1/portal/boot (portal_boot.pb.js): única fonte de
 *     dados do frontend (loadAllData) e serializa registros CRUS, sem passar
 *     por onRecordEnrich. A interceptação aqui é um MIDDLEWARE global
 *     (routerUse, mesmo mecanismo do cors.pb.js — rotas duplicadas colidem
 *     na inicialização) com prioridade -500: executa DEPOIS do CORS (-2000)
 *     e ANTES da rota (0). Papéis com acesso completo chamam e.next() e o
 *     handler original responde; os demais recebem AQUI um boot mascarado
 *     equivalente, sem tocar no portal_boot.pb.js.
 *
 * PROTEÇÃO DE INTEGRIDADE (read-modify-write): se um payload de escrita
 * chega com '*' no CPF (objeto lido mascarado e regravado), o valor é
 * restaurado do estado original do registro (update) ou zerado (create) —
 * o banco nunca guarda máscara.
 *
 * REGRAS JSVM (memória do projeto — TODAS respeitadas):
 *  - o global `app` não existe: usar `const app = $app` dentro de cada callback;
 *  - callbacks (hooks e middlewares) rodam em pool de VMs separado: TODA a
 *    lógica é INLINE no corpo de cada callback — nenhuma função/constante
 *    compartilhada no escopo de arquivo;
 *  - countRecordsByFilter NÃO existe: findRecordsByFilter + contagem em memória;
 *  - ForbiddenError é global válido no JSVM.
 */

// ---------------------------------------------------------------------------
// 1) Respostas nativas do PocketBase: mascara o CPF na saída
// ---------------------------------------------------------------------------
onRecordEnrich(
  (e) => {
    // --- papel da sessão: só equipe autorizada vê o CPF completo -------------
    let fullAccess = false
    try {
      const auth = e.requestInfo().auth
      if (auth) {
        let role = ''
        try {
          role = String(auth.get('role') || '').toLowerCase()
        } catch (_) {}
        if (role === 'root' || role === 'admin' || role === 'financeiro' || role === 'secretaria') {
          fullAccess = true
        }
      }
    } catch (_) {}

    if (fullAccess) {
      return e.next()
    }

    // --- máscara: ***.***.789-** (só os dígitos 7-9 visíveis) ----------------
    const maskCpf = function (raw) {
      const s = String(raw == null ? '' : raw)
      if (s.indexOf('*') !== -1) {
        return s // já mascarado — nunca re-mascara
      }
      const digits = s.replace(/[^0-9]/g, '')
      if (digits.length === 11) {
        return '***.***.' + digits.substring(6, 9) + '-**'
      }
      if (s.length >= 5) {
        return s.substring(0, s.length - 2).replace(/[0-9]/g, '*') + '**'
      }
      return '***.***.***-**'
    }

    const CPF_FIELDS = ['cpf', 'cpfRaw', 'studentCpf', 'requesterCpf']
    for (let i = 0; i < CPF_FIELDS.length; i++) {
      const fieldName = CPF_FIELDS[i]
      let value = null
      let hasField = false
      try {
        value = e.record.get(fieldName)
        hasField = true
      } catch (_) {
        hasField = false
      }
      if (hasField && value !== null && value !== undefined && String(value) !== '') {
        try {
          e.record.set(fieldName, maskCpf(value))
        } catch (_) {}
      }
    }

    return e.next()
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
// 2) Proteção de INTEGRIDADE nas escritas (todas as collections): CPF com
//    '*' nunca é legítimo num payload — restaura o valor original (update)
//    ou zera (create), para o banco nunca guardar máscara.
// ---------------------------------------------------------------------------
onRecordUpdate((e) => {
  const CPF_FIELDS = ['cpf', 'cpfRaw', 'studentCpf', 'requesterCpf']
  for (let i = 0; i < CPF_FIELDS.length; i++) {
    const fieldName = CPF_FIELDS[i]
    let value = ''
    try {
      value = String(e.record.get(fieldName) || '')
    } catch (_) {
      value = ''
    }
    if (value.indexOf('*') !== -1) {
      let safe = false
      try {
        const original = String(e.record.original().get(fieldName) || '')
        if (original !== '' && original.indexOf('*') === -1) {
          e.record.set(fieldName, original)
        } else {
          e.record.set(fieldName, '')
        }
        safe = true
      } catch (_) {}
      if (!safe) {
        try {
          e.record.set(fieldName, '')
        } catch (_) {}
      }
      console.log(
        '[CpfMask] escrita com CPF mascarado bloqueada (' + fieldName + ') id=' + e.record.id,
      )
    }
  }
  return e.next()
})

onRecordCreate((e) => {
  const CPF_FIELDS = ['cpf', 'cpfRaw', 'studentCpf', 'requesterCpf']
  for (let i = 0; i < CPF_FIELDS.length; i++) {
    const fieldName = CPF_FIELDS[i]
    let value = ''
    try {
      value = String(e.record.get(fieldName) || '')
    } catch (_) {
      value = ''
    }
    if (value.indexOf('*') !== -1) {
      try {
        e.record.set(fieldName, '')
      } catch (_) {}
      console.log('[CpfMask] criação com CPF mascarado zerada (' + fieldName + ')')
    }
  }
  return e.next()
})

// ---------------------------------------------------------------------------
// 3) GET/POST /backend/v1/portal/boot: middleware (prioridade -500, entre o
//    CORS -2000 e a rota 0). Papéis autorizados passam ao handler original
//    (portal_boot.pb.js); os demais recebem o boot mascarado construído aqui.
// ---------------------------------------------------------------------------
try {
  routerUse(
    new Middleware(
      (e) => {
        let path = ''
        try {
          path = String(e.request.url.path || '')
        } catch (_) {}
        if (path !== '/backend/v1/portal/boot') {
          return e.next()
        }

        const app = $app
        const reqInfo = e.requestInfo()
        const headers = reqInfo.headers || {}
        const body = reqInfo.body || {}

        // --- resolve a sessão (mesmo mecanismo do portal_boot.pb.js) ---------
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

        // --- equipe autorizada: segue para o handler original (CPF completo) -
        let role = ''
        try {
          role = String(user.get('role') || '').toLowerCase()
        } catch (_) {}
        if (role === 'root' || role === 'admin' || role === 'financeiro' || role === 'secretaria') {
          return e.next()
        }

        // --- boot MASCARADO para os demais papéis ----------------------------
        let email = ''
        try {
          email = user.email()
        } catch (_) {
          email = ''
        }

        const CPF_FIELDS = { cpf: true, cpfRaw: true, studentCpf: true, requesterCpf: true }
        const SKIP_FIELDS = {
          tokenKey: true,
          passwordHash: true,
          collectionId: true,
          collectionName: true,
        }

        const maskCpf = function (raw) {
          const s = String(raw == null ? '' : raw)
          if (s.indexOf('*') !== -1) return s
          const digits = s.replace(/[^0-9]/g, '')
          if (digits.length === 11) {
            return '***.***.' + digits.substring(6, 9) + '-**'
          }
          if (s.length >= 5) {
            return s.substring(0, s.length - 2).replace(/[0-9]/g, '*') + '**'
          }
          return '***.***.***-**'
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

        console.log('[CpfMask] boot mascarado servido (role=' + role + ')')

        return e.json(200, {
          generatedAt: new Date().toISOString(),
          user: {
            id: user.id,
            email: email,
            name: user.getString('name'),
            role: role,
            status: userStatus,
          },
          data: boot,
        })
      },
      -500,
      'portal_cpf_mask_boot',
    ),
  )
} catch (regErr) {
  console.log('[CpfMask] middleware de boot não registrado: ' + regErr)
}
