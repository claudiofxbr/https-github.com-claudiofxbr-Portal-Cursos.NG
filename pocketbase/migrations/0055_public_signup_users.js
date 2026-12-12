/// <reference path="../pb_data/types.d.ts" />

/**
 * v0.0.125 — Auto-cadastro público na collection `users` (PortalCursos.NG)
 *
 * Problema: a createRule era `@request.auth.id != '' && @request.auth.role != 'aluno'`,
 * ou seja, EXIGIA usuário logado. Um visitante anônimo que tentava se cadastrar pela
 * tela pública recebia 400 "Failed to create record" e a conta nunca era criada —
 * o login subsequente falhava porque a conta não existia.
 *
 * Correção: createRule pública (`""`) com validação expressa do corpo do pedido:
 *  - o papel enviado DEVE ser exatamente "aluno" (nunca confiar no corpo para papel
 *    de equipe — a própria regra impõe isso para qualquer cliente, inclusive direto
 *    na API de registros);
 *  - o status enviado DEVE ser exatamente "ativo" (impede cadastro público já
 *    bloqueado/inativo);
 *  - quando o campo não é enviado no corpo (`:isset = false`), o PocketBase aplica
 *    o valor default do campo (role = "aluno", status = "ativo"), então omitir é
 *    seguro e cai no mesmo resultado forçado.
 *
 * A regra de criação por usuário LOGADO permanece intacta: quem está autenticado
 * (equipe root/admin etc.) continua criando usuários como hoje, com papel livre
 * (`@request.auth.role != 'aluno'`); o aluno logado continua NÃO criando nada.
 *
 * Nota: `@request.auth.role` é literal quando a regra roda sem sessão (string vazia),
 * portanto o mesmo predicado cobre os dois ramos sem ambiguidade.
 */
migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('users')
    col.createRule =
      '(role = "aluno" && status = "ativo") || (@request.auth.id != "" && @request.auth.role != "aluno")'
    app.save(col)
  },
  (app) => {
    const col = app.findCollectionByNameOrId('users')
    col.createRule = "@request.auth.id != '' && @request.auth.role != 'aluno'"
    app.save(col)
  },
)
