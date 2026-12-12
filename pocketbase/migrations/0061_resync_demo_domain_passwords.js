/// <reference path="../pb_data/types.d.ts" />

/**
 * 0061 — Re-sincroniza as senhas das contas do domínio @portalcursos.ng
 * para a senha de demonstração 'Portal#2025' (a constante DEMO_USER_PASSWORD
 * que a aba "Contas Demo" da tela de login exibe nos cartões).
 *
 * Contexto: resets administrativos posteriores deixaram senhas de contas demo
 * divergentes da senha exibida nos cartões, e o login direto do card falhava
 * com "Senha incorreta".
 *
 * Escalopo:
 *   - APENAS registros com e-mail terminando em @portalcursos.ng;
 *   - svc@portalcursos.ng NUNCA é tocada (conta de serviço dedicada usada no
 *     boot do frontend — migração 0059; trocar a senha quebraria o boot);
 *   - claudioxavier@hotmail.com e qualquer outro domínio são ignorados
 *     (usuários reais com senha própria).
 *
 * Regras validadas neste projeto (0046/0056/0057):
 *   - senha SEMPRE via record.setPassword(...) — record.set('password', ...)
 *     NÃO gera hash e invalida validatePassword();
 *   - sem global `app` no escopo do callback: o parâmetro do migrate é o app;
 *   - SELECT não materializa no JSVM — a seleção das contas é feita com
 *     findRecordsByFilter (a coleção users é pequena), sem countRecordsByFilter.
 *
 * Idempotente: rodar de novo apenas regrava as mesmas senhas. Em banco fresco
 * (sem registros), o ciclo não faz nada.
 */
migrate(
  (app) => {
    const DEMO_PASSWORD = 'Portal#2025'
    const SERVICE_EMAIL = 'svc@portalcursos.ng'

    let records = []
    try {
      // Coleção pequena: leitura total + filtro em memória (padrão dos hooks).
      records = app.findRecordsByFilter('users', '', '', 0, 0)
    } catch (err) {
      console.log('0061: falha ao ler usuários (nada a fazer): ' + err)
      records = []
    }

    let reset = 0
    let skippedService = 0
    let skippedExternal = 0

    for (const record of records) {
      const email = String(record.getString('email') || '')
        .trim()
        .toLowerCase()

      if (
        !email ||
        email.indexOf('@portalcursos.ng') !== email.length - '@portalcursos.ng'.length
      ) {
        skippedExternal++
        continue
      }
      if (email === SERVICE_EMAIL) {
        skippedService++
        continue
      }

      record.setPassword(DEMO_PASSWORD)
      app.save(record)
      reset++
      console.log('0061: senha re-sincronizada: ' + email)
    }

    console.log(
      '0061: concluída — ' +
        reset +
        ' conta(s) re-sincronizada(s), ' +
        skippedService +
        ' conta(s) de serviço pulada(s), ' +
        skippedExternal +
        ' conta(s) de outro domínio preservada(s)',
    )
  },
  (app) => {
    // Sem reversão segura: não há como restaurar os hashes anteriores.
    // As senhas permanecem na senha demo — o estado correto para contas demo.
  },
)
