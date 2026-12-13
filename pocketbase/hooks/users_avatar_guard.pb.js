/// <reference path="../pb_data/types.d.ts" />

/**
 * Guarda de foto (campo `avatar`) do cadastro de usuário (v0.0.111).
 *
 * A collection `users` tem regra de update `@request.auth.id != ''`, o que
 * permitiria a qualquer usuário trocar a foto de terceiros pela API de registros.
 * Este hook aplica a mesma regra do fluxo "Alterar":
 *  - self: pode trocar a própria foto;
 *  - root: pode trocar a foto de qualquer um;
 *  - admin: pode trocar a foto de qualquer um, exceto contas root;
 *  - demais perfis em terceiros: 403.
 *
 * Além da foto, REJEITA (403) alterações em `role`, `status` e `studentId`
 * quando o solicitante não é root — inclusive a do próprio usuário.
 *
 * Considera "tocar a foto" quando o corpo traz a chave `avatar` (upload,
 * troca ou remoção) ou quando o valor do campo muda em relação ao gravado.
 *
 * REGRAS JSVM (memória do projeto): `const app = $app` dentro do callback;
 * toda a lógica inline no callback.
 *
 * NOTA (v0.0.113): `ForbiddenError` é um erro global válido no JSVM do
 * PocketBase (documentação oficial) e é usado aqui para responder 403 —
 * mesmo mecanismo de erros lançados dos hooks onRecord*Request.
 */
onRecordUpdateRequest((e) => {
  const app = $app
  const info = e.requestInfo()
  const body = (info && info.body) || {}
  const caller = e.auth
  if (!caller) {
    return e.next()
  }

  let original = null
  try {
    original = app.findRecordById('users', e.record.id)
  } catch (_) {}
  if (!original) {
    return e.next()
  }

  // Papel, status e vínculo de aluno (role, status, studentId): somente root
  // altera, em qualquer cadastro. Nem o próprio usuário altera o seu.
  const callerIsRoot = String(caller.getString('role') || '').toLowerCase() === 'root'
  if (!callerIsRoot) {
    const PROTECTED_FIELDS = ['role', 'status', 'studentId']
    for (let pi = 0; pi < PROTECTED_FIELDS.length; pi++) {
      const pf = PROTECTED_FIELDS[pi]
      const beforeVal = String(original.getString(pf) || '')
      const afterVal = String(e.record.getString(pf) || '')
      if (beforeVal !== afterVal) {
        throw new ForbiddenError(
          'Somente o perfil Root pode alterar papel, status ou vínculo de aluno.',
        )
      }
    }
  }

  const hasAvatarKey = Object.prototype.hasOwnProperty.call(body, 'avatar')
  const beforeAvatar = String(original.getString('avatar') || '')
  const afterAvatar = String(e.record.getString('avatar') || '')
  if (!hasAvatarKey && beforeAvatar === afterAvatar) {
    return e.next()
  }

  const isSelf = caller.id === e.record.id
  if (!isSelf) {
    const callerRole = String(caller.getString('role') || '').toLowerCase()
    if (callerRole !== 'root' && callerRole !== 'admin') {
      throw new ForbiddenError('Acesso negado.')
    }
    const targetRole = String(original.getString('role') || '').toLowerCase()
    if (targetRole === 'root' && callerRole !== 'root') {
      throw new ForbiddenError('Somente o perfil Root pode alterar a foto de outro Root.')
    }
  }

  return e.next()
}, 'users')
