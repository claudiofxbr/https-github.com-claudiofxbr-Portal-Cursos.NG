/// <reference path="../pb_data/types.d.ts" />

/**
 * 0057 — Reparo de senha da conta do bibliotecário e conta de teste.
 *
 * Contexto: após o reset administrativo das 15:04, a senha da conta
 * portal@portalcursos.ng pode ter divergido de 'Portal#2025'. Esta migração
 * regrava a senha com o hash correto e cria (ou normaliza) uma conta de teste
 * com credenciais fixas conhecidas.
 *
 * Regras (mesmas da 0046/0056):
 *   - senha SEMPRE via record.setPassword(...) — NUNCA record.set('password', ...),
 *     que no JSVM não gera hash e invalida o login;
 *   - e-mail via record.setEmail(...);
 *   - SELECT no JSVM não materializa: contagens via
 *     SELECT CAST(COALESCE((subq),0) AS TEXT);
 *   - hooks/migrações não têm o global `app`: usar `const app = $app`.
 *
 * Idempotente: rodar de novo apenas regrava as mesmas senhas e atributos.
 * Se a conta do bibliotecário não existir (banco fresco), é pulada.
 */
migrate(
  (app) => {
    const DEMO_PASSWORD = 'Portal#2025'
    const LIBRARIAN_EMAIL = 'portal@portalcursos.ng'
    const TEST_EMAIL = 'teste@portalcursos.ng'

    const findByEmail = (txApp, email) => {
      try {
        return txApp.findRecordsByFilter('users', 'email = {:email}', '', 1, 0, {
          email: email,
        })
      } catch (err) {
        console.log('0057: falha ao buscar ' + email + ': ' + err)
        return []
      }
    }

    app.runInTransaction((txApp) => {
      // 1) Conta do bibliotecário: reparar senha, e-mail, papel e status.
      const librarians = findByEmail(txApp, LIBRARIAN_EMAIL)
      if (librarians && librarians.length > 0) {
        const librarian = librarians[0]
        librarian.setEmail(LIBRARIAN_EMAIL)
        librarian.setPassword(DEMO_PASSWORD)
        librarian.set('role', 'bibliotecario')
        librarian.set('status', 'ativo')
        librarian.setVerified(true)
        txApp.save(librarian)
        console.log('0057: conta do bibliotecário reparada')
      }

      // 2) Conta de teste: criar se não existir, senão apenas normalizar.
      const tests = findByEmail(txApp, TEST_EMAIL)
      let testRecord = null
      if (tests && tests.length > 0) {
        testRecord = tests[0]
      } else {
        const usersCollection = txApp.findCollectionByNameOrId('users')
        testRecord = new Record(usersCollection)
        testRecord.setEmail(TEST_EMAIL)
        testRecord.set('name', 'Conta de Teste')
      }
      testRecord.setPassword(DEMO_PASSWORD)
      testRecord.set('name', 'Conta de Teste')
      testRecord.set('role', 'aluno')
      testRecord.set('status', 'ativo')
      testRecord.setVerified(true)
      txApp.save(testRecord)
      console.log('0057: conta de teste garantida: ' + TEST_EMAIL)
    })
  },
  (app) => {
    // Sem reversão segura: não há como restaurar o hash anterior.
    // Mantém as contas como estão.
  },
)
