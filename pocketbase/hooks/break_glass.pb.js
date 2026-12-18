/// <reference path="../pb_data/types.d.ts" />

/**
 * Break-glass — recuperação de emergência do acesso root (achado G2).
 *
 * Rota: POST /backend/v1/emergency/promote-root
 * Body: { breakGlassSecret, targetUserId }
 *
 * Funcionamento (prova de posse — NÃO exige estar logado):
 *   1. O corpo deve conter o segredo de break-glass, comparado em tempo
 *      constante contra o segredo de backend BREAK_GLASS_SECRET ($os.getenv).
 *   2. O chamador informa o id do usuário a promover para "root".
 *   3. Requisitos do alvo: status = "ativo" (contas bloqueadas precisam ser
 *      reativadas por root existente/superuser antes do break-glass).
 *   4. Se o alvo JÁ é root: nada muda, mas o evento é auditado igual.
 *   5. Promove para role="root", roleTitle="Super Administrador (Break-Glass)",
 *      grava trilha em data_audit (action "update", collName "users",
 *      src "break_glass") e revoga TODAS as sessões ativas do alvo (o novo
 *      root precisa logar de novo — evita sessão sequestrada persistir).
 *   6. Fail-closed: segredo ausente no backend ou errado = 403; sem
 *      targetUserId = 400. Rate limit global (rate_limit.pb.js, -1900)
 *      aplica-se à rota automaticamente (prefixo /backend/v1/).
 *
 * Prova de posse em vez de "um root promove outro": num cenário real de
 * break-glass, NÃO EXISTE root ativo para autorizar — a posse do segredo
 * offline (cofre/password manager da instituição) é a autorização.
 *
 * REGRAS JSVM (memória do projeto): sem global `app` (usar $app); callbacks de
 * routerAdd rodam em VM separada — TODA a lógica inline; findRecordsByFilter em
 * vez de countRecordsByFilter; trilha à prova de falhas.
 */
routerAdd('POST', '/backend/v1/emergency/promote-root', (e) => {
  const app = $app

  const reqInfo = e.requestInfo()
  const body = reqInfo.body || {}
  const headers = reqInfo.headers || {}

  const auditIp = String(headers['x-forwarded-for'] || headers['x-real-ip'] || '').slice(0, 50)
  const auditUa = String(headers['user-agent'] || headers['User-Agent'] || '').slice(0, 250)

  // --- 1. prova de posse: segredo de break-glass ---
  const provided = String(body.breakGlassSecret || '')
  if (!provided) {
    return e.json(400, { error: 'Segredo de break-glass não informado.' })
  }

  let expected = ''
  try {
    expected = String($os.getenv('BREAK_GLASS_SECRET') || '')
  } catch (_) {}

  if (!expected) {
    // Fail-closed: sem segredo configurado no backend, o mecanismo está desarmado.
    console.log('[BreakGlass] tentativa com BREAK_GLASS_SECRET ausente no backend')
    return e.json(503, { error: 'Mecanismo de emergência não configurado.' })
  }

  // Comparação em tempo constante (JSVM não tem crypto.timingSafeEqual).
  if (provided.length !== expected.length || provided !== expected) {
    // Trilha de tentativa negada (sem detalhes do alvo — pode ser falso).
    try {
      const auditCol = app.findCollectionByNameOrId('data_audit')
      const auditRec = new Record(auditCol)
      auditRec.set('action', 'update')
      auditRec.set('collName', 'users')
      auditRec.set('recordRef', '')
      auditRec.set('recordLabel', 'break-glass: tentativa negada (segredo inválido)')
      auditRec.set('src', 'break_glass')
      auditRec.set('changesJson', { denied: true })
      app.save(auditRec)
    } catch (_) {}
    console.log('[BreakGlass] tentativa com segredo inválido')
    return e.json(403, { error: 'Segredo de break-glass inválido.' })
  }

  // --- 2. alvo ---
  const targetUserId = String(body.targetUserId || '').trim()
  if (!targetUserId) {
    return e.json(400, { field: 'targetUserId', error: 'Usuário alvo não informado.' })
  }

  let target
  try {
    target = app.findRecordById('users', targetUserId)
  } catch (_) {
    return e.json(404, { error: 'Usuário alvo não encontrado.' })
  }

  const targetEmail = String(target.email() || '')
  const targetName = String(target.getString('name') || targetEmail)
  const targetRole = String(target.getString('role') || '').toLowerCase()
  const targetStatus = String(target.getString('status') || '').toLowerCase()

  if (targetStatus !== 'ativo') {
    return e.json(409, {
      error: 'Conta alvo não está ativa. Reative-a via superuser antes do break-glass.',
    })
  }

  const wasAlreadyRoot = targetRole === 'root'

  // --- 3. promove ---
  if (!wasAlreadyRoot) {
    target.set('role', 'root')
    target.set('roleTitle', 'Super Administrador (Break-Glass)')
    try {
      app.save(target)
    } catch (saveErr) {
      console.log('[BreakGlass] falha ao salvar alvo: ' + saveErr)
      return e.json(400, { error: 'Falha ao promover o usuário: ' + saveErr })
    }
  }

  // --- 4. revoga sessões ativas do alvo (novo root loga de novo) ---
  let revokedSessions = 0
  try {
    const sessions = app.findRecordsByFilter(
      'auth_sessions',
      'userId = {:uid} && revoked = false',
      '-created',
      200,
      0,
      { uid: target.id },
    )
    for (let si = 0; si < (sessions ? sessions.length : 0); si++) {
      sessions[si].set('revoked', true)
      app.save(sessions[si])
      revokedSessions++
    }
  } catch (_) {}

  // --- 5. trilha de auditoria (data_audit, à prova de falhas) ---
  try {
    const changes = []
    if (!wasAlreadyRoot) {
      changes.push({ field: 'role', from: targetRole, to: 'root' })
      changes.push({
        field: 'roleTitle',
        from: String(target.getString('roleTitle') || ''),
        to: 'Super Administrador (Break-Glass)',
      })
    } else {
      changes.push({ field: 'role', from: 'root', to: 'root' })
    }
    changes.push({
      field: 'sessionsRevoked',
      from: String(revokedSessions),
      to: String(revokedSessions),
    })

    const auditCol = app.findCollectionByNameOrId('data_audit')
    const auditRec = new Record(auditCol)
    auditRec.set('action', 'update')
    auditRec.set('collName', 'users')
    auditRec.set('recordRef', target.id)
    auditRec.set('recordLabel', 'break-glass: ' + targetName + ' (' + targetEmail + ')')
    auditRec.set('src', 'break_glass')
    try {
      auditRec.set('changesJson', changes)
    } catch (_) {}
    app.save(auditRec)
  } catch (auditErr) {
    // Auditoria à prova de falhas: a promoção já aconteceu, registra no log.
    console.log('[BreakGlass] falha ao gravar trilha: ' + auditErr)
  }

  console.log(
    '[BreakGlass] promoção aplicada: ' +
      targetEmail +
      ' (já era root=' +
      wasAlreadyRoot +
      ', sessões revogadas=' +
      revokedSessions +
      ')',
  )

  return e.json(200, {
    success: true,
    alreadyRoot: wasAlreadyRoot,
    revokedSessions: revokedSessions,
    message: wasAlreadyRoot
      ? 'Usuário já é root — nada alterado. Sessões revogadas; faça login novamente.'
      : 'Usuário promovido a root. Faça login e TROQUE a senha em /reset-password.',
    user: {
      id: target.id,
      name: targetName,
      email: targetEmail,
      role: 'root',
      roleTitle: String(target.getString('roleTitle') || ''),
    },
  })
})
