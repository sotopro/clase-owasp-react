// Corrige tu avance: levanta tu app en :5400 y ejecuta  node verificar.mjs vulnerable
import { execFile } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'

const carpeta = join(import.meta.dirname, process.argv[2] ?? 'vulnerable')
const BASE = 'http://localhost:5400'
const leer = (ruta) => (existsSync(join(carpeta, ruta)) ? readFileSync(join(carpeta, ruta), 'utf8') : '')
const fuente = readdirSync(join(carpeta, 'src'), { recursive: true }).filter((f) => /\.[jt]sx?$/.test(f)).map((f) => leer(join('src', f))).join('\n')
const servidor = leer('servidor.js')

const auditoria = new Promise((listo) =>
  execFile('npm', ['audit', '--json'], { cwd: carpeta, shell: process.platform === 'win32', timeout: 30_000 }, (_e, salida) => {
    try { listo(JSON.parse(salida).metadata.vulnerabilities) } catch { listo(null) }
  }))

const pedir = (ruta, metodo = 'GET', cuerpo, extra = {}) =>
  fetch(BASE + ruta, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', Origin: BASE, ...extra },
    body: typeof cuerpo === 'string' ? cuerpo : cuerpo && JSON.stringify(cuerpo),
    signal: AbortSignal.timeout(5000),
  })

async function ingresar(usuario) {
  const r = await pedir('/api/login', 'POST', { usuario, clave: 'demo' })
  const galleta = r.headers.getSetCookie()[0] ?? ''
  const { token } = await r.json()
  return { ok: r.ok, token, galleta, credencial: token ? { Authorization: `Bearer ${token}` } : { Cookie: galleta.split(';')[0] } }
}

const ana = await ingresar('ana').catch(() => {
  console.error('No hay nada en http://localhost:5400. Ejecuta npm start en tu carpeta.')
  process.exit(2)
})
if (!ana.ok) {
  console.error('No se pudo ingresar como ana / demo. Reinicia tu servidor.')
  process.exit(2)
}
const yo = ana.credencial
const saldo = async () => (await (await pedir('/api/cuentas/C-100', 'GET', undefined, yo)).json()).saldo
const transferir = (cuerpo, extra) => pedir('/api/transferencias', 'POST', { origen: 'C-100', destino: 'C-200', monto: 1, comision: 0.01, detalle: 'prueba', ...cuerpo }, { ...yo, ...extra })
const inicio = await pedir('/')
const html = await inicio.text()
const csp = inicio.headers.get('content-security-policy') ?? ''
const scripts = [...html.matchAll(/src="([^"]+\.js)"/g)].map((m) => m[1])
const bundle = (await Promise.all(scripts.map(async (s) => (await pedir(s)).text()))).join('\n')

const pruebas = [
  ['A01', 'Ana no puede ver la cuenta de Luis', async () => [403, 404].includes((await pedir('/api/cuentas/C-200', 'GET', undefined, yo)).status)],
  ['A01', 'Un cliente no puede listar usuarios', async () => (await pedir('/api/usuarios', 'GET', undefined, yo)).status === 403],
  ['A01', 'El servidor no visita cualquier URL (SSRF)', async () => {
    let visitas = 0
    const interno = createServer((_q, r) => { visitas++; r.end('interno') })
    await new Promise((listo) => interno.listen(0, '127.0.0.1', listo))
    await pedir('/api/logo', 'POST', { url: `http://127.0.0.1:${interno.address().port}/` }, yo).catch(() => {})
    interno.close()
    return visitas === 0
  }],
  ['A01', 'Rechaza solicitudes de otro sitio (CSRF)', async () => (await transferir({}, { Origin: 'https://atacante.com', 'Sec-Fetch-Site': 'cross-site' })).status === 403],
  ['A02', 'CSP, frame-ancestors, HSTS y nosniff', () => /(script|default)-src/.test(csp) && !/script-src[^;]*unsafe-(inline|eval)/.test(csp) && /frame-ancestors 'none'/.test(csp) && inicio.headers.has('strict-transport-security') && inicio.headers.get('x-content-type-options') === 'nosniff'],
  ['A02', 'CORS no acepta cualquier origen', async () => !['*', 'https://atacante.com'].includes((await pedir('/api/perfil', 'GET', undefined, { ...yo, Origin: 'https://atacante.com' })).headers.get('access-control-allow-origin'))],
  ['A02', 'No se publican sourcemaps', async () => !/sourceMappingURL/.test(bundle) && !(await (await pedir(scripts[0] + '.map')).text()).includes('"sources"')],
  ['A03', 'npm audit sin fallas altas y .npmrc con espera', async () => {
    const v = await auditoria
    if (!v) console.log('  (npm audit no respondió: revisa tu conexión)')
    return !!v && v.high + v.critical === 0 && /^\s*min-release-age\s*=\s*[1-9]/m.test(leer('.npmrc'))
  }],
  ['A04', 'Las claves usan un hash lento, no md5', () => !/md5|sha1|sha256/i.test(servidor) && /scrypt|argon2|bcrypt/i.test(servidor)],
  ['A04', 'Ninguna llave privada en el bundle', () => !/llave-privada/.test(bundle)],
  ['A05', 'El detalle se pinta como texto (XSS)', () => !/dangerouslySetInnerHTML|innerHTML/.test(fuente) || /DOMPurify\.sanitize/.test(fuente)],
  ['A05', 'La búsqueda no permite inyectar SQL', async () => {
    const r = await pedir(`/api/cuentas/C-100/movimientos?buscar=${encodeURIComponent("' OR 1=1 --")}`, 'GET', undefined, yo)
    return r.ok && !(await r.json()).some((m) => m.cuenta !== 'C-100')
  }],
  ['A06', 'La comisión la calcula el servidor', async () => {
    const antes = await saldo()
    const r = await transferir({ comision: -50 })
    return r.ok && (await saldo()) < antes
  }],
  ['A06', 'No acepta montos negativos', async () => (await transferir({ monto: -1 })).status === 400],
  ['A07', 'Sesión en cookie HttpOnly, Secure y SameSite', () => !ana.token && !/localStorage/.test(fuente) && /HttpOnly/i.test(ana.galleta) && /Secure/i.test(ana.galleta) && /SameSite=(Strict|Lax)/i.test(ana.galleta)],
  ['A07', 'Mismo mensaje y límite de intentos', async () => {
    const intentar = (usuario) => pedir('/api/login', 'POST', { usuario, clave: 'mala-clave-9731' })
    const real = `luis`, falso = `nadie-${Date.now()}`
    const a = await intentar(real), b = await intentar(falso)
    const iguales = a.status === 429 || (a.status === b.status && (await a.text()) === (await b.text()))
    let ultimo
    for (let i = 0; i < 11; i++) ultimo = (await intentar(falso)).status
    return iguales && ultimo === 429
  }],
  ['A08', 'Nadie se asigna un rol desde su perfil', async () => {
    await pedir('/api/perfil', 'PUT', { nombre: 'Ana', rol: 'admin' }, yo)
    const { rol } = await (await pedir('/api/perfil', 'GET', undefined, yo)).json()
    if (rol !== 'cliente') await pedir('/api/perfil', 'PUT', { nombre: 'Ana', rol: 'cliente' }, yo)
    return rol === 'cliente'
  }],
  ['A09', 'Registra el login fallido, sin la clave', () => {
    const log = leer('seguridad.log')
    return /luis/.test(log) && !/mala-clave-9731/.test(log) && !/console\.log\([^)]*(clave|token)/.test(servidor + fuente)
  }],
  ['A10', 'Una transferencia que falla no cobra', async () => {
    const antes = await saldo()
    const r = await transferir({ destino: undefined })
    return r.status >= 400 && r.status < 500 && (await saldo()) === antes
  }],
  ['A10', 'Un error no muestra la traza', async () => !/node_modules|\.js:\d+/.test(await (await pedir('/api/login', 'POST', '{mal')).text())],
  ['A10', 'El panel de admin no aparece si falta el rol', () => !/rol\s*!==?\s*['"]cliente/.test(fuente)],
  ['A07', 'Salir cierra la sesión en el servidor', async () => {
    await pedir('/api/salir', 'POST', {}, yo)
    return (await pedir('/api/perfil', 'GET', undefined, yo)).status === 401
  }],
]

let bien = 0
const lineas = []
for (const [categoria, nombre, prueba] of pruebas) {
  const ok = await Promise.resolve().then(prueba).catch(() => false)
  if (ok) bien++
  lineas.push(`${categoria}  ${ok ? 'OK    ' : 'FALTA '} ${nombre}`)
}
console.log(lineas.sort((a, b) => a.slice(0, 3).localeCompare(b.slice(0, 3))).join('\n'))
console.log(`\n${bien} de ${pruebas.length}`)
process.exit(bien === pruebas.length ? 0 : 1)
