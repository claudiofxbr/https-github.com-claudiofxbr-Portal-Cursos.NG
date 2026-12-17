/// <reference path="../pb_data/types.d.ts" />

/**
 * 0064 — Reduz a duração do access token (auth token) da collection `users`
 * (achado G1 da auditoria de segurança).
 *
 * Problema: o authToken da collection users usava a duração padrão do
 * PocketBase (~14 dias = 1.209.600 s). Um token vazado permaneceria válido
 * por duas semanas, mesmo com a camada de refresh (auth_sessions) intacta.
 *
 * Correção: authToken.duration passa a 28.800 s (8 horas). A renovação
 * silenciosa a cada 12 min (auth_sessions) continua renovando o acesso do
 * usuário ativo normalmente; um token roubado expira em 8h.
 *
 * Nenhuma regra de acesso, campo ou outra collection é alterada. O down
 * restaura a duração anterior (~14 dias = 1.209.600 s).
 */
migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('users')
    col.authToken.duration = 28800
    app.save(col)
  },
  (app) => {
    const col = app.findCollectionByNameOrId('users')
    col.authToken.duration = 1209600
    app.save(col)
  },
)
