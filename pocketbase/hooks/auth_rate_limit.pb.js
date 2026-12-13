/// <reference path="../pb_data/types.d.ts" />

// Rate limiting server-side do login (v0.0.135).
//
// Intercepta a rota NATIVA de autenticação por senha da collection users
// (onRecordAuthWithPasswordRequest) — que é por onde o frontend realmente
// loga desde v0.0.95 (a rota customizada /backend/v1/auth/login só registra
// a sessão de um login JÁ validado). Cada falha de senha (senha errada ou
// usuário inexistente) grava um evento 'login_failed' na auditoria; quando o
// mesmo e-mail+IP acumula 5 falhas em 15 minutos, a 6ª tentativa é recusada
// com 429 ANTES de validar a senha, e o bloqueio fica registrado na auditoria
// como 'login_rate_limited' (tipo criado pela migração 0060).
//
// Regras do JSVM respeitadas: `const app = $app` (não existe global `app`);
// findRecordsByFilter + .length (countRecordsByFilter não existe); timestamps
// em filtros no formato "YYYY-MM-DD HH:MM:SS" (ISO com "T" falha no dbx);
// nenhum HTTP interno no caminho de login. Erros ao cliente são LANÇADOS
// (ApiError/TooManyRequestsError) — o runtime responde com o status correto.

onRecordAuthWithPasswordRequest((e) => {
  const app = $app

  const body = e.requestInfo().body || {}
  const email = String(body.identity || '')
    .trim()
    .toLowerCase()
  const ip = String(e.realIP() || '').slice(0, 50)
  const headers = e.requestInfo().headers || {}
  const userAgent = String(headers['user-agent'] || headers['User-Agent'] || '').slice(0, 250)
  const WINDOW_MS = 15 * 60 * 1000
  const MAX_FAILURES = 5

  // ---------- 1) Checa o limite ANTES de validar a senha ----------
  try {
    const since = new Date(Date.now() - WINDOW_MS).toISOString().replace('T', ' ')
    const failRows = app.findRecordsByFilter(
      'auth_audit',
      "eventType = 'login_failed' && email = {:email} && ip = {:ip} && created >= {:since}",
      '-created',
      100,
      0,
      { email: email, ip: ip, since: since },
    )
    const failCount = failRows ? failRows.length : 0

    if (failCount >= MAX_FAILURES) {
      // Grava o evento de bloqueio definido pela migração 0060.
      try {
        const auditCol = app.findCollectionByNameOrId('auth_audit')
        const auditRec = new Record(auditCol)
        auditRec.set('eventType', 'login_rate_limited')
        auditRec.set('email', email)
        auditRec.set(
          'reason',
          'bloqueio temporário: ' + MAX_FAILURES + ' falhas de senha em 15 minutos',
        )
        auditRec.set('ip', ip)
        auditRec.set('userAgent', userAgent)
        app.save(auditRec)
      } catch (auditErr) {
        console.log('[AuthRateLimit] falha ao gravar login_rate_limited:', auditErr)
      }
      console.log('[AuthRateLimit] login recusado (rate limit): email=' + email + ' ip=' + ip)
      throw new TooManyRequestsError(
        'Conta temporariamente bloqueada por excesso de tentativas. Aguarde 15 minutos e tente novamente.',
      )
    }
  } catch (rateErr) {
    // Repassa 429 (contém "bloqueio temporário"); outros erros de leitura
    // NÃO devem derrubar o login — segue o fluxo normal.
    if (String(rateErr).indexOf('bloqueio temporário') !== -1) {
      throw rateErr
    }
    console.log('[AuthRateLimit] falha na checagem de rate limit (continuando):', rateErr)
  }

  // ---------- 2) Usuário existe? (diferencia "usuário inexistente" de
  // "senha errada" — o PocketBase devolve o mesmo erro genérico para ambos) ----------
  let userExists = true
  try {
    userExists = !!app.findFirstRecordByFilter('users', 'email = {:em}', { em: email })
  } catch (lookupErr) {
    console.log('[AuthRateLimit] falha ao buscar usuário (assumindo existente):', lookupErr)
    userExists = true
  }

  if (!userExists) {
    try {
      const auditCol = app.findCollectionByNameOrId('auth_audit')
      const auditRec = new Record(auditCol)
      auditRec.set('eventType', 'login_failed')
      auditRec.set('email', email)
      auditRec.set('reason', 'usuário inexistente')
      auditRec.set('ip', ip)
      auditRec.set('userAgent', userAgent)
      app.save(auditRec)
    } catch (auditErr) {
      console.log('[AuthRateLimit] falha ao gravar login_failed (usuário inexistente):', auditErr)
    }
    throw new BadRequestError('Usuário não encontrado. Verifique o e-mail informado.')
  }

  // ---------- 3) Validação nativa da senha (sempre pelo runtime nativo) ----------
  // e.next() fica no nível do callback: o caminho de sucesso sempre o chama, e a
  // recusa de senha (erro do runtime) é RELANÇADA, nunca engolida. O try/finally
  // serve só para a auditoria: ele não captura o erro, apenas grava o resultado.
  let authOk = false
  try {
    e.next()
    authOk = true
  } finally {
    // ---------- 4) Auditoria pós-validação (falha de auditoria não bloqueia) ----------
    try {
      if (!authOk) {
        const auditCol = app.findCollectionByNameOrId('auth_audit')
        const auditRec = new Record(auditCol)
        auditRec.set('eventType', 'login_failed')
        auditRec.set('email', email)
        auditRec.set('reason', 'senha errada')
        auditRec.set('ip', ip)
        auditRec.set('userAgent', userAgent)
        app.save(auditRec)
      } else {
        // Sucesso: zera a janela deste e-mail+IP (falhas antigas não contam mais).
        app
          .db()
          .newQuery(
            "DELETE FROM auth_audit WHERE eventType = 'login_failed' AND email = {:email} AND ip = {:ip}",
          )
          .bind({ email: email, ip: ip })
          .execute()
      }
    } catch (postErr) {
      console.log('[AuthRateLimit] falha ao gravar resultado na auditoria (não bloqueia):', postErr)
    }
  }
}, 'users')
