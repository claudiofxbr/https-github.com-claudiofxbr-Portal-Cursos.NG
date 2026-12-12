/// <reference path="../pb_data/types.d.ts" />

/**
 * 0058 — Separa a conta de serviço compartilhada do frontend.
 *
 * A conta do PocketBase usada como credencial de serviço (SERVICE_AUTH em
 * src/lib/portalDb.ts) estava no e-mail portal@portalcursos.ng, que hoje também
 * é um usuário real (bibliotecário). Como o frontend esconde o e-mail da conta
 * de serviço da lista de Usuários & Equipe, o bibliotecário real desaparecia.
 *
 * Ação: localiza a conta de serviço em users (pelo e-mail antigo) e a move para
 * o e-mail dedicado svc@portalcursos.ng, com username svc/seed_user e nome
 * "Conta de Serviço". O usuário real portal@portalcursos.ng NÃO é tocado
 * (e-mail, senha, papel e status permanecem como estão).
 *
 * Regras do projeto:
 *   - e-mail via record.setEmail(...) e senha via record.setPassword(...) —
 *     NUNCA record.set('email'/'password'), que no JSVM não gera hash;
 *   - busca por e-mail exato com findRecordsByFilter (app.countRecordsByFilter
 *     não existe no JSVM do Skip Cloud);
 *   - SELECT não materializa: contagens via SELECT CAST(COALESCE((subq),0) AS TEXT);
 *   - migrações recebem `app` como parâmetro do callback (não usar $app).
 *
 * Idempotente: se a conta já estiver em svc@portalcursos.ng, não faz nada.
 * Se nenhuma conta com o e-mail antigo existir, também não faz nada.
 */
migrate(
  (app) => {
    const SERVICE_EMAIL_NEW = 'svc@portalcursos.ng'
    const SERVICE_EMAIL_OLD = 'portal@portalcursos.ng'
    const SERVICE_PASSWORD = 'Portal#2025'

    const findByEmail = (txApp, email) => {
      try {
        return txApp.findRecordsByFilter('users', 'email = {:email}', '', 1, 0, {
          email: email,
        })
      } catch (err) {
        console.log('0058: falha ao buscar ' + email + ': ' + err)
        return []
      }
    }

    app.runInTransaction((txApp) => {
      // Já migrada? Nada a fazer (idempotência).
      const svc = findByEmail(txApp, SERVICE_EMAIL_NEW)
      if (svc && svc.length > 0) {
        console.log('0058: conta de serviço já está em ' + SERVICE_EMAIL_NEW)
        return
      }

      // Conta antiga não existe? Nada a migrar (banco fresco).
      const legacy = findByEmail(txApp, SERVICE_EMAIL_OLD)
      if (!legacy || legacy.length === 0) {
        console.log('0058: nenhuma conta de serviço em ' + SERVICE_EMAIL_OLD + ' — nada a migrar')
        return
      }

      const record = legacy[0]
      record.setEmail(SERVICE_EMAIL_NEW)
      record.setPassword(SERVICE_PASSWORD)
      record.set('username', 'svc/seed_user')
      record.set('name', 'Conta de Serviço')
      record.setVerified(true)
      txApp.save(record)
      console.log(
        '0058: conta de serviço migrada ' +
          SERVICE_EMAIL_OLD +
          ' -> ' +
          SERVICE_EMAIL_NEW +
          ' (id ' +
          record.id +
          ')',
      )
    })
  },
  (app) => {
    // Sem reversão segura (hash de senha não é restaurável).
    // Reverter o e-mail manualmente, se necessário, via painel Skip Cloud.
  },
)
