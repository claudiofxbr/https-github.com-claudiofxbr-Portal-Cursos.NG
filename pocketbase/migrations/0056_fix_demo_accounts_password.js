/// <reference path="../pb_data/types.d.ts" />

/**
 * 0056 — Reparo das contas demo do PortalCursos.NG.
 *
 * Causa raiz (histórica, mesma da migração 0046): migrações antigas gravaram a
 * senha com record.set('password', ...), que NO JSVM NÃO gera o hash em
 * registros de auth — validatePassword() falha sempre e todo login devolve
 * 400 "Failed to authenticate", inclusive contas recém-criadas que herdam o
 * mesmo padrão quebrado.
 *
 * Correção (idempotente), para cada e-mail demo listado abaixo:
 *   - redefinir a senha para 'Portal#2025' com record.setPassword(...) —
 *     NUNCA record.set('password', ...);
 *   - normalizar status para 'ativo' quando vazio;
 *   - marcar verified = true;
 *   - salvar com e.app.save() dentro de app.runInTransaction.
 *
 * Se o registro não existir (banco fresco), é pulado silenciosamente — rodar
 * de novo não quebra.
 *
 * Lookup: um registro por vez, por e-mail exato, com o padrão permitido
 * findRecordsByFilter("users", "email = {:email}", "", 1, 0, { email: ... }).
 */
migrate(
  (app) => {
    const DEMO_PASSWORD = 'Portal#2025'

    const DEMO_ACCOUNTS = [
      'root@portalcursos.ng',
      'admin@portalcursos.ng',
      'secretaria@portalcursos.ng',
      'financeiro@portalcursos.ng',
      'academico@portalcursos.ng',
      'matricula@portalcursos.ng',
      'coordenador@portalcursos.ng',
      'professor@portalcursos.ng',
      'aluno@portalcursos.ng',
      'portal@portalcursos.ng',
    ]

    const demoByEmail = new Map()
    for (const email of DEMO_ACCOUNTS) {
      demoByEmail.set(email, true)
    }

    app.runInTransaction((txApp) => {
      for (const email of DEMO_ACCOUNTS) {
        if (!demoByEmail.get(email)) {
          continue
        }

        let records = []
        try {
          records = txApp.findRecordsByFilter('users', 'email = {:email}', '', 1, 0, {
            email: email,
          })
        } catch (err) {
          console.log('0056: falha ao buscar ' + email + ': ' + err)
          records = []
        }

        if (!records || records.length === 0) {
          // Registro inexistente (banco fresco): pula silenciosamente.
          continue
        }

        const record = records[0]

        // Senha correta com hash: setPassword (nunca set('password', ...)).
        record.setPassword(DEMO_PASSWORD)
        record.setVerified(true)

        const currentStatus = record.getString('status')
        if (!currentStatus || currentStatus === '') {
          record.set('status', 'ativo')
        }

        txApp.save(record)
        console.log('0056: conta demo reparada: ' + email)
      }
    })
  },
  (app) => {
    // Revert simétrico: sem como restaurar o hash anterior (que era inválido),
    // o down apenas recria a condição original do bug — grava a senha SEM
    // hash via set('password', ...), invalidando as contas de novo.
    const DEMO_PASSWORD = 'Portal#2025'

    const DEMO_ACCOUNTS = [
      'root@portalcursos.ng',
      'admin@portalcursos.ng',
      'secretaria@portalcursos.ng',
      'financeiro@portalcursos.ng',
      'academico@portalcursos.ng',
      'matricula@portalcursos.ng',
      'coordenador@portalcursos.ng',
      'professor@portalcursos.ng',
      'aluno@portalcursos.ng',
      'portal@portalcursos.ng',
    ]

    for (const email of DEMO_ACCOUNTS) {
      let records = []
      try {
        records = app.findRecordsByFilter('users', 'email = {:email}', '', 1, 0, {
          email: email,
        })
      } catch (_) {
        continue
      }
      if (!records || records.length === 0) {
        continue
      }
      const record = records[0]
      record.set('password', DEMO_PASSWORD) // recria o hash ausente (bug original)
      app.save(record)
    }
  },
)
