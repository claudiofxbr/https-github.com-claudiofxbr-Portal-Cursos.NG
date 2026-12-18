/// <reference path="../pb_data/types.d.ts" />

/**
 * 0067 — Segunda conta root de contingência (achado G2 da auditoria).
 *
 * Problema: a administração do portal dependia de uma única conta root de
 * confiança (claudio.xavier@gmail.com, migração 0044). Se ela for bloqueada,
 * perder a 2FA ou o titular perder o acesso, NINGUÉM recupera a administração
 * — ponto único de falha.
 *
 * Correção: cria a conta de contingência root2@portalcursos.ng (mesmo domínio
 * demo, emailVisibility=false como as demais contas demo), com papel "root"
 * (o select da collection users já tem esse valor — NÃO é preciso values.concat).
 *
 * SENHA: NUNCA literal no repositório (guard de segredos G3). A senha vem do
 * segredo de backend ROOT2_CONTINGENCY_PASSWORD ($os.getenv). Se o segredo
 * não estiver definido, a migração gera uma senha aleatória forte
 * ($security.randomString) e grava no LOG do backend — o operador recupera a
 * senha de primeira necessidade no painel de logs e troca em /reset-password.
 *
 * Idempotente: se a conta já existe, nada é alterado (nem senha). Em banco
 * fresco/replay funciona do mesmo modo. Down: remove a conta de contingência
 * se ela ainda existir (best-effort, para simetria do revert) e NÃO toca em
 * contas root pré-existentes.
 */
migrate(
  (app) => {
    const CONTINGENCY_EMAIL = 'root2@portalcursos.ng'
    const DEMO_DOMAIN = '@portalcursos.ng'

    // A senha de contingência vem de segredo; fallback: aleatória + log.
    let password = ''
    try {
      const fromEnv = $os.getenv('ROOT2_CONTINGENCY_PASSWORD')
      if (fromEnv && String(fromEnv).length >= 12) password = String(fromEnv)
    } catch (_) {}

    let generated = false
    if (!password) {
      password = 'Rg2-' + $security.randomString(24)
      generated = true
    }

    let existing = null
    try {
      existing = app.findAuthRecordByEmail('users', CONTINGENCY_EMAIL)
    } catch (_) {}

    if (existing) {
      console.log('0067: conta de contingência ' + CONTINGENCY_EMAIL + ' já existe — nada a fazer.')
      return
    }

    const usersCollection = app.findCollectionByNameOrId('users')
    const record = new Record(usersCollection)
    // id dedicado e estável (15 chars — limite do PocketBase): facilita auditoria
    // e o hook break-glass, que referencia a conta por e-mail, não por id.
    record.set('id', 'root2conting001')
    record.setEmail(CONTINGENCY_EMAIL)
    record.set('emailVisibility', false)
    record.setVerified(true)
    record.setPassword(password)
    record.set('name', 'Root 2 (Contingência)')
    record.set('role', 'root')
    record.set('roleTitle', 'Super Administrador (Contingência)')
    record.set('department', 'Direção Geral — Contingência')
    record.set('status', 'ativo')
    record.set('cpf', '')
    record.set('phone', '')
    record.set('avatarUrl', '')
    record.set('createdAtText', new Date().toISOString().split('T')[0])
    record.set('lastAccessText', 'Recente')
    app.save(record)

    console.log(
      '0067: conta de contingência ' +
        CONTINGENCY_EMAIL +
        ' criada (papel root, emailVisibility=false). ' +
        (generated
          ? 'SENHA GERADA ALEATÓRIA (trocar no primeiro acesso): ' + password
          : 'Senha vinda do segredo ROOT2_CONTINGENCY_PASSWORD (não registrada no log).'),
    )
  },
  (app) => {
    // Down: remove APENAS a conta de contingência criada por esta migração.
    try {
      const rec = app.findAuthRecordByEmail('users', 'root2@portalcursos.ng')
      app.delete(rec)
    } catch (_) {}
  },
)
