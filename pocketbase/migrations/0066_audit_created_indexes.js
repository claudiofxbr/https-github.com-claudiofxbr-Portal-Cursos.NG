/// <reference path="../pb_data/types.d.ts" />

/**
 * 0066 — Índices em `created` nas collections de auditoria (achado D9 da
 * auditoria de segurança).
 *
 * Problema: as consultas de auditoria ordenam e paginam por `created`
 * (default sort), mas as collections `auth_audit` e `data_audit` só tinham
 * índices compostos começando por outro campo (eventType/email/collName/
 * action/actorEmail) — nenhuma varredura de índice atende a um
 * ORDER BY created sozinho, degradando a paginação com o crescimento do log.
 *
 * Correção: cria um índice simples em `created` em cada collection
 * (col.addIndex é idempotente). Nada além dos índices é alterado — regras,
 * campos e hooks permanecem intactos.
 */
migrate(
  (app) => {
    const authAudit = app.findCollectionByNameOrId('auth_audit')
    authAudit.addIndex('idx_auth_audit_created', false, 'created', '')
    app.save(authAudit)

    const dataAudit = app.findCollectionByNameOrId('data_audit')
    dataAudit.addIndex('idx_data_audit_created', false, 'created', '')
    app.save(dataAudit)
  },
  (app) => {
    // Down: remove exatamente os índices criados pelo up, sem tocar em nada
    // mais das collections.
    const authAudit = app.findCollectionByNameOrId('auth_audit')
    authAudit.removeIndex('idx_auth_audit_created')
    app.save(authAudit)

    const dataAudit = app.findCollectionByNameOrId('data_audit')
    dataAudit.removeIndex('idx_data_audit_created')
    app.save(dataAudit)
  },
)
