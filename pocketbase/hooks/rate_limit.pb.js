/// <reference path="../pb_data/types.d.ts" />

// Rate limit GLOBAL das rotas customizadas /backend/v1/* do PortalCursos.NG
// (B4-parte 5 da auditoria de segurança, v0.0.163).
//
// Janela deslizante em MEMÓRIA DO PROCESSO, por chave IP + ROTA BASE
// (ex.: "/backend/v1/auth/login", "/backend/v1/portal/boot", "/backend/v1/portal/accounts"
// — a rota base inclui o método, pois o mesmo path pode existir em GET e POST).
//
// LIMITES:
//   - GERAL:  60 requisições por minuto por IP por rota — os fluxos legítimos
//     do portal fazem poucas chamadas por minuto (renovação silenciosa é
//     a cada 12min; boot/refresh são pontuais).
//   - LOGIN:  10 tentativas por minuto por IP (proteção contra força bruta;
//     complementa o bloqueio por e-mail+IP do auth_rate_limit.pb.js).
//
// EXCEÇÕES: nenhuma rota /backend/v1/* é health/monitoramento — o backend não
// expõe nenhuma delas em /api/health (ela é nativa do PocketBase, fora de
// /backend/v1/*). Se uma rota de monitoramento for adicionada um dia, inclua-a
// na lista abaixo (RATE_LIMIT_EXEMPT_PREFIXES).
//
// MECÂNICA: middleware GLOBAL via routerUse(new Middleware(fn, prioridade, id)),
// mesmo padrão do cors.pb.js. Prioridade -1900: DEPOIS do CORS (-2000, que
// precisa resolver o preflight antes de qualquer contagem) e ANTES do pbCors
// (-1040) e da rota. 429 via throw new TooManyRequestsError — o runtime
// converte a exceção na resposta HTTP com o status correto (padrão já usado
// por auth_rate_limit.pb.js).
//
// ARMAZENAMENTO: $app.store() — Store global do processo, thread-safe e
// COMPARTILHADA entre as VMs do pool. Uma constante `var` de topo do arquivo
// NÃO é visível dentro do callback (cada callback roda em VM separada — regra
// JSVM obrigatória), então o estado vive na store, chaveado por
// "rate_limit:v1:<metodo> <rota>:<ip>". Cada valor é um mapa simples
// { start, count } da janela fixa de 60s que recomeça quando expira. A limpeza
// de entradas expiradas é AMOSTRADA no fim da checagem (barrimento probabilístico
// simples: 1 em cada 64 requisições varre a store inteira), então a memória não
// cresce sem limite mesmo sem um cron dedicado.
//
// FAIL-OPEN: qualquer erro dentro da checagem (store indisponível, TypeError,
// chave malformada) loga em console e DEIXA A REQUISIÇÃO PASSAR — o rate limit
// nunca pode quebrar o fluxo legítimo do portal.

// Prioridades: CORS do portal = -2000; pbCors (DefaultCorsMiddlewarePriority)
// = -1040. -1900 roda depois do CORS e antes de todo o resto.
const RATE_LIMIT_PRIORITY = -1900
const RATE_LIMIT_ID = 'portal_rate_limit'

// ------------------- MIDDLEWARE GLOBAL (antes da rota) -------------------
try {
  routerUse(
    new Middleware(
      (e) => {
        // ---------- 0) Dedução do path e das exceções (não pode lançar) ----------
        let path = ''
        try {
          path = String(e.request.url.path || '')
        } catch (_) {}
        try {
          if (!path) {
            path = String(e.request.pathValue('*') || '')
          }
        } catch (_) {}
        if (!path) {
          try {
            path = String(e.request.url || '')
          } catch (_) {}
        }
        if (!path) {
          // Sem path legível: não há rota a limitar — segue o fluxo.
          return e.next()
        }

        // Exceções declaradas (health/monitoramento, se um dia existirem).
        const RATE_LIMIT_EXEMPT_PREFIXES = [
          // (nenhuma rota /backend/v1/* atual é health/monitoramento)
        ]
        for (let i = 0; i < RATE_LIMIT_EXEMPT_PREFIXES.length; i++) {
          if (path.indexOf(RATE_LIMIT_EXEMPT_PREFIXES[i]) === 0) {
            return e.next()
          }
        }

        // Só limita o escopo /backend/v1/* — todo o resto passa sem checagem.
        if (path.indexOf('/backend/v1/') !== 0) {
          return e.next()
        }

        // ---------- 1) Chave: IP real + rota base (método + path) ----------
        let ip = ''
        try {
          ip = String(e.realIP() || '')
        } catch (_) {}
        if (!ip) {
          try {
            const xff = String(e.request.header.get('X-Forwarded-For') || '')
            if (xff) {
              ip = xff.split(',')[0].trim()
            }
          } catch (_) {}
        }
        if (!ip) {
          try {
            ip = String(e.request.remoteAddr || '')
          } catch (_) {}
        }
        if (!ip) {
          ip = 'desconhecido'
        }
        ip = String(ip).slice(0, 60)

        let method = ''
        try {
          method = String(e.request.method || '').toUpperCase()
        } catch (_) {}
        if (!method) {
          method = '-'
        }

        const store = $app.store()
        const key = 'rate_limit:v1:' + method + ' ' + path + ':' + ip
        const nowMs = Date.now()
        const WINDOW_MS = 60 * 1000
        let limit = 60 // limite geral
        if (path.indexOf('/backend/v1/auth/login') === 0) {
          limit = 10 // rota de login: mais rígida
        }

        try {
          let bucket = null
          try {
            bucket = store.get(key)
          } catch (_) {}
          if (bucket) {
            try {
              bucket = JSON.parse(bucket)
            } catch (parseErr) {
              console.log(
                '[RateLimit] valor corrompido na store para ' + key + ' (reiniciando): ' + parseErr,
              )
              bucket = null
            }
          }
          if (!bucket || typeof bucket !== 'object' || !bucket.start) {
            bucket = { start: nowMs, count: 0 }
          }
          if (nowMs - bucket.start >= WINDOW_MS) {
            // Janela fixa de 60s expirou — recomeça.
            bucket = { start: nowMs, count: 0 }
          }
          bucket.count = (bucket.count || 0) + 1
          const overLimit = bucket.count > limit

          // Persiste o contador atualizado (string — a store serializa simples).
          try {
            store.set(key, JSON.stringify(bucket))
          } catch (setErr) {
            // Não consegue persistir: fail-open, mas loga.
            console.log('[RateLimit] falha ao gravar contador na store:', setErr)
          }

          // ---------- 2) Limpeza amostrada de chaves expiradas (~1 em 64) ----------
          try {
            if (Math.floor(nowMs / 16) % 64 === 0) {
              const keys = store.keys()
              for (let i = 0; i < keys.length; i++) {
                const k = String(keys[i] || '')
                if (k.indexOf('rate_limit:v1:') !== 0) {
                  continue
                }
                let raw = null
                let b = null
                try {
                  raw = store.get(k)
                } catch (_) {}
                try {
                  b = raw ? JSON.parse(raw) : null
                } catch (_) {}
                if (!b || typeof b !== 'object' || !b.start || nowMs - b.start >= WINDOW_MS) {
                  try {
                    store.remove(k)
                  } catch (_) {}
                }
              }
            }
          } catch (gcErr) {
            console.log('[RateLimit] falha na limpeza de chaves expiradas (não bloqueia):', gcErr)
          }

          // ---------- 3) Estourou? Responde 429 (o runtime converte a exceção) ----------
          if (overLimit) {
            console.log(
              '[RateLimit] 429 para ' + key + ' (' + bucket.count + '/' + limit + ' na janela)',
            )
            throw new TooManyRequestsError('Muitas requisições. Tente novamente em instantes.')
          }
        } catch (rateErr) {
          // Repassa o 429 (contém a mensagem oficial) — outros erros de
          // checagem NÃO devem derrubar o fluxo legítimo (fail-open).
          if (String(rateErr).indexOf('Muitas requisições') !== -1) {
            throw rateErr
          }
          console.log('[RateLimit] falha na checagem (fail-open, continuando):', rateErr)
        }

        return e.next()
      },
      RATE_LIMIT_PRIORITY,
      RATE_LIMIT_ID,
    ),
  )
} catch (regErr) {
  console.log('[RateLimit] middleware de rate limit não registrado:', regErr)
}
