/// <reference path="../pb_data/types.d.ts" />
/**
 * 0060 — Incremento de segurança no login (rate limiting server-side).
 *
 * O campo select `eventType` da collection `auth_audit` passa a aceitar o
 * valor `login_rate_limited`, gravado pela rota /backend/v1/auth/login
 * (hook auth_session.pb.js) quando uma tentativa é bloqueada por excesso
 * de falhas (5 falhas em 15 minutos, por e-mail + IP).
 *
 * Também cria um índice de consulta sobre (email, created) para tornar a
 * contagem da janela eficiente. Idempotente.
 */
migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('auth_audit')

    const field = col.fields.getByName('eventType')
    const values = field.values || []
    if (values.indexOf('login_rate_limited') === -1) {
      field.values = values.concat(['login_rate_limited'])
    }

    col.addIndex('idx_auth_audit_email_created', false, 'email,created', '')

    app.save(col)
  },
  (app) => {
    const col = app.findCollectionByNameOrId('auth_audit')
    const field = col.fields.getByName('eventType')
    field.values = (field.values || []).filter((v) => v !== 'login_rate_limited')
    col.removeIndex('idx_auth_audit_email_created')
    app.save(col)
  },
)
