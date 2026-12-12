/// <reference path="../pb_data/types.d.ts" />

/**
 * 0059 — Separa de fato a conta de serviço do usuário real (bibliotecário).
 *
 * Contexto: a conta usada como credencial de serviço do frontend (SERVICE_AUTH
 * em src/lib/portalDb.ts) sempre foi o registro em portal@portalcursos.ng — que
 * também é o bibliotecário real (a 0057 já reparava a senha desse e-mail). A
 * 0058, portanto, moveu para svc@ o E-MAIL DO BIBLIOTECÁRIO, não de uma conta
 * de serviço dedicada (não existia registro separado).
 *
 * Ação desta migração:
 *   1. O registro em svc@ que carrega os atributos do bibliotecário (roleTitle
 *      'Bibliotecário(a) Responsável') volta a ser portal@portalcursos.ng.
 *   2. Cria (ou normaliza) a conta de serviço DEDICADA svc@portalcursos.ng:
 *      name 'Conta de Serviço', role bibliotecario (necessário para os creates
 *      do seed funcionarem) e roleTitle 'Conta de Serviço (interna)' — é esse
 *      roleTitle que distingue a conta de serviço do bibliotecário real.
 *
 * Regras do projeto:
 *   - e-mail via record.setEmail(...) e senha via record.setPassword(...) —
 *     NUNCA record.set('email'/'password'), que no JSVM não gera hash;
 *   - busca por e-mail exato com findRecordsByFilter (app.countRecordsByFilter
 *     não existe no JSVM do Skip Cloud);
 *   - migrações recebem `app` como parâmetro do callback (não usar $app).
 *
 * Idempotente: na segunda execução o bibliotecário já está em portal@ e a conta
 * de serviço já está em svc@ com o roleTitle próprio — nada é alterado.
 */
migrate(
  (app) => {
    const LIBRARIAN_EMAIL = 'portal@portalcursos.ng'
    const SERVICE_EMAIL = 'svc@portalcursos.ng'
    const SERVICE_PASSWORD = 'Portal#2025'
    const SERVICE_ROLE_TITLE = 'Conta de Serviço (interna)'
    const LIBRARIAN_ROLE_TITLE = 'Bibliotecário(a) Responsável'

    const findByEmail = (txApp, email) => {
      try {
        return txApp.findRecordsByFilter('users', 'email = {:email}', '', 10, 0, {
          email: email,
        })
      } catch (err) {
        console.log('0059: falha ao buscar ' + email + ': ' + err)
        return []
      }
    }

    app.runInTransaction((txApp) => {
      // 1) Restaurar o bibliotecário real: a 0058 o moveu de portal@ para svc@.
      const svcList = findByEmail(txApp, SERVICE_EMAIL)
      const librarian = (svcList || []).find(
        (r) =>
          r.getString('roleTitle') === LIBRARIAN_ROLE_TITLE ||
          r.getString('department') === 'bibliotecário',
      )
      if (librarian) {
        librarian.setEmail(LIBRARIAN_EMAIL)
        librarian.setPassword(SERVICE_PASSWORD)
        librarian.set('name', 'bibliotecário')
        librarian.set('role', 'bibliotecario')
        librarian.set('roleTitle', LIBRARIAN_ROLE_TITLE)
        librarian.set('department', 'bibliotecário')
        librarian.set('status', 'ativo')
        librarian.setVerified(true)
        txApp.save(librarian)
        console.log(
          '0059: bibliotecário restaurado em ' + LIBRARIAN_EMAIL + ' (id ' + librarian.id + ')',
        )
      }

      // 2) Conta de serviço dedicada em svc@ (e-mail que nenhum usuário real usa).
      const svcAfter = findByEmail(txApp, SERVICE_EMAIL)
      let svcRecord = (svcAfter || []).find((r) => r.getString('roleTitle') === SERVICE_ROLE_TITLE)
      if (!svcRecord) {
        const usersCollection = txApp.findCollectionByNameOrId('users')
        svcRecord = new Record(usersCollection)
        svcRecord.setEmail(SERVICE_EMAIL)
      }
      svcRecord.setPassword(SERVICE_PASSWORD)
      svcRecord.set('name', 'Conta de Serviço')
      svcRecord.set('role', 'bibliotecario')
      svcRecord.set('roleTitle', SERVICE_ROLE_TITLE)
      svcRecord.set('status', 'ativo')
      svcRecord.setVerified(true)
      txApp.save(svcRecord)
      console.log(
        '0059: conta de serviço garantida em ' + SERVICE_EMAIL + ' (id ' + svcRecord.id + ')',
      )
    })
  },
  (app) => {
    // Sem reversão segura (hash de senha não é restaurável).
  },
)
