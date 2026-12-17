#!/usr/bin/env node
/**
 * Guard de segredos do PortalCursos.NG (achado G3 da auditoria de segurança).
 *
 * Varre o código-fonte e a documentação procurando padrões de segredo
 * conhecidos deste projeto e falha o build se encontrar algo fora da allowlist.
 *
 * Padrões verificados:
 *   1. "Portal#2025"           — senha demo do portal (achado B3: deliberada,
 *                                decisão de produto pendente; pontos legítimos
 *                                estão na ALLOWLIST abaixo).
 *   2. "svc@" com senha adjacente — credencial da conta de serviço (achado A1:
 *                                só o e-mail pode aparecer, NUNCA senha junto).
 *   3. password/senha com valor literal não-vazio em src/ e scripts/.
 *
 * Uso: node scripts/check-secrets.mjs
 * Encadeado ao build via "prebuild" no package.json.
 *
 * NUNCA rastreia lockfiles (pnpm-lock.yaml) — não são código-fonte.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

// ---------------------------------------------------------------------------
// Diretórios varridos. Lockfiles ficam FORA por definição (nunca são código).
// ---------------------------------------------------------------------------
const SCAN_DIRS = ['src', 'scripts', 'docs', 'pocketbase/hooks', 'pocketbase/migrations']

// Extenções de texto que valem a pena olhar (evita binário/imagens).
const TEXT_EXTENSIONS = new Set([
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.ts',
  '.tsx',
  '.json',
  '.md',
  '.sh',
  '.html',
  '.css',
  '.txt',
  '.yml',
  '.yaml',
])

// Arquivos/pastas nunca varridos (lockfiles, artefatos de build, dependências).
const SKIP_PATHS = new Set(['node_modules', 'dist', 'pb_data', '.git'])
const SKIP_FILES = new Set([
  'pnpm-lock.yaml',
  'package-lock.json',
  'bun.lockb',
  'bun.lock',
  'yarn.lock',
])

// ---------------------------------------------------------------------------
// ALLOWLIST — pontos LEGÍTIMOS e deliberados de segredo demo (achado B3).
// Cada linha é "arquivo:número-da-linha:trecho" OU "arquivo:trecho" quando o
// número de linha pode mudar com o tempo (match por trecho é mais estável).
// Mantenha comentado o porquê de cada entrada.
// ---------------------------------------------------------------------------
const ALLOWLIST = [
  // === Senha demo 'Portal#2025' (achado B3 — deliberada, decisão pendente) ===

  // Fluxo de login/demo do frontend — o portal exibe e usa a senha demo para
  // logar os personagens de demonstração (decisão de produto em aberto).
  'src/lib/portalDb.ts:export const DEMO_USER_PASSWORD',
  'src/components/auth/LoginModalScreen.tsx',
  'src/components/usuarios/UsuariosEquipeModule.tsx',

  // Migrações que criam/sincronizam as contas demo com a senha oficial.
  'pocketbase/migrations/0008_set_demo_users_password.js',
  'pocketbase/migrations/0056_fix_demo_accounts_password.js',
  'pocketbase/migrations/0057_reset_portal_and_test_accounts.js',
  'pocketbase/migrations/0058_service_account_email.js',
  'pocketbase/migrations/0059_separate_service_account.js',
  'pocketbase/migrations/0061_resync_demo_domain_passwords.js',

  // Documento de auditoria que cita a senha como achado B3 (evidência).
  'docs/relatorio-testes-login-2026-11-14.md',

  // === E-mails de serviço (svc@portalcursos.ng) — SÓ o e-mail, sem senha ===
  // Referências à conta de serviço como FILTRO/identificação (nunca auth).
  'pocketbase/hooks/cpf_mask.pb.js',
  'pocketbase/hooks/portal_boot.pb.js',
  'pocketbase/hooks/portal_credentials.pb.js',
  'pocketbase/migrations/0058_service_account_email.js',
  'pocketbase/migrations/0059_separate_service_account.js',
  'pocketbase/migrations/0061_resync_demo_domain_passwords.js',
  'docs/relatorio-encerramento-a1-2026-12-17.md',
]

// ==========================================================================
// Padrões de segredo
// ==========================================================================

const PATTERNS = [
  {
    id: 'PORTAL_DEMO_PASSWORD',
    // A senha demo exata, deliberada mas ainda um segredo real de acesso.
    regex: /Portal#2025/g,
    description: 'senha demo Portal#2025 (achado B3 — deliberada, na allowlist)',
  },
  {
    id: 'SERVICE_ACCOUNT_CREDENTIAL',
    // E-mail svc@ seguido (na mesma linha) de qualquer pista de senha:
    // pega "svc@... Portal#2025", "svc@... password", "svc@... senha", etc.
    regex: /svc@[^\s'"`<>]{3,}.*(?:password|senha|secret|token|Portal#\d{4}|#2025)/i,
    description: 'e-mail svc@ com credencial/senha adjacente (achado A1)',
  },
  {
    id: 'LITERAL_PASSWORD_SRC',
    // Atribuição de senha com valor literal não-vazio, em código de produção
    // (src/ e scripts/). Cobre 'password:', 'senha:', 'password =', 'senha ='.
    regex: /(?:password|passwd|senha)\s*[:=]\s*['"`][^'"`\s]{4,}['"`]/i,
    description: 'senha literal em código-fonte (src/ ou scripts/)',
  },
  {
    id: 'LITERAL_PASSWORD_MIGRATION',
    // Mesma coisa em migrações de banco: as contas demo com senha são
    // legítimas (allowlist por arquivo), o resto vira erro.
    regex: /(?:password|passwd|senha)\s*[:=]\s*['"`][^'"`\s]{4,}['"`]/i,
    description: 'senha literal em migração de banco',
  },
  {
    id: 'LITERAL_PASSWORD_HOOK',
    regex: /(?:password|passwd|senha)\s*[:=]\s*['"`][^'"`\s]{4,}['"`]/i,
    description: 'senha literal em hook do PocketBase',
  },
  {
    id: 'GENERIC_SECRET_LITERAL',
    // Credencial genérica de API/chave com valor literal plausível.
    regex:
      /(?:api[_-]?key|secret[_-]?key|access[_-]?token|private[_-]?key)\s*[:=]\s*['"`][A-Za-z0-9_\-]{16,}['"`]/i,
    description: 'chave/token de API com valor literal (genérico)',
  },
]

// Padrão DEMO_PASSWORD só vale para a senha demo; os outros padrões valem
// para todos os diretórios varridos. Migrações/hooks têm checagem separada.
function isMigrationOrHook(relPath) {
  return relPath.startsWith('pocketbase' + sep) || relPath.startsWith('pocketbase/')
}

// ---------------------------------------------------------------------------
// Varredura
// ---------------------------------------------------------------------------

function* walk(dir) {
  for (const entry of readdirSync(dir)) {
    if (SKIP_PATHS.has(entry) || SKIP_FILES.has(entry)) continue
    const full = join(dir, entry)
    const st = statSync(full)
    if (st.isDirectory()) {
      yield* walk(full)
    } else {
      const ext = entry.slice(entry.lastIndexOf('.')).toLowerCase()
      if (TEXT_EXTENSIONS.has(ext)) yield full
    }
  }
}

/** Extrai o trecho da linha que casou (para comparar com a allowlist). */
function lineSnippet(line, match) {
  const start = Math.max(0, match.index - 10)
  const end = Math.min(line.length, match.index + match[0].length + 10)
  return line.slice(start, end)
}

function isAllowed(relPath, snippet) {
  return ALLOWLIST.some((entry) => {
    const [file, ...rest] = entry.split(':')
    if (relPath.replaceAll('\\', '/') !== file) return false
    if (rest.length === 0) return true // entrada de arquivo inteiro
    return snippet.includes(rest.join(':'))
  })
}

function scan() {
  const findings = []
  for (const dir of SCAN_DIRS) {
    const absDir = join(ROOT, dir)
    let entries
    try {
      entries = readdirSync(absDir)
    } catch {
      continue // diretório não existe neste checkout
    }
    for (const absFile of walk(absDir)) {
      const relPath = relative(ROOT, absFile)
      const content = readFileSync(absFile, 'utf8')
      const lines = content.split(/\r?\n/)
      for (const pattern of PATTERNS) {
        // Padrão de migração/hook restringido ao diretório certo.
        if (pattern.id === 'LITERAL_PASSWORD_MIGRATION' && !isMigrationOrHook(relPath)) continue
        if (pattern.id === 'LITERAL_PASSWORD_HOOK' && !isMigrationOrHook(relPath)) continue
        if (pattern.id === 'LITERAL_PASSWORD_SRC' && isMigrationOrHook(relPath)) continue
        for (let i = 0; i < lines.length; i++) {
          pattern.regex.lastIndex = 0
          let m
          while ((m = pattern.regex.exec(lines[i])) !== null) {
            const snippet = lineSnippet(lines[i], m)
            if (isAllowed(relPath, snippet)) continue
            findings.push({ relPath, lineNo: i + 1, pattern })
          }
        }
      }
    }
  }
  return findings
}

// ---------------------------------------------------------------------------
// Saída
// ---------------------------------------------------------------------------

const findings = scan()

if (findings.length > 0) {
  console.error('\n✗ [check-secrets] Possíveis segredos encontrados FORA da allowlist:\n')
  for (const f of findings) {
    console.error(`  ${f.relPath}:${f.lineNo} — ${f.pattern.description}`)
    console.error(`    padrão: ${f.pattern.id}`)
  }
  console.error(
    '\n  Se o ponto for legítimo (senha demo deliberada, filtro de svc@, etc.),\n' +
      '  adicione-o explicitamente em ALLOWLIST em scripts/check-secrets.mjs,\n' +
      '  com um comentário explicando o porquê.\n',
  )
  process.exit(1)
}

console.log('✓ [check-secrets] Nenhum segredo fora da allowlist.')
