import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import express from 'express'

const ORIGEN = 'http://localhost:5400'
const COOKIE = '__Host-sesion'
const OPCIONES = { httpOnly: true, secure: true, sameSite: 'strict', path: '/' }
const INACTIVIDAD_MS = 5 * 60_000
const MAXIMO_MS = 30 * 60_000
const LIMITE_POR_OPERACION = 500
const ORIGENES_DE_LOGO = new Set(['https://react.dev'])

// A04: hash lento y con sal propia para cada clave
const cifrar = (clave, sal = randomBytes(16)) => `${sal.toString('hex')}:${scryptSync(clave, sal, 32).toString('hex')}`
function coincide(clave, guardada) {
  const [sal, hash] = guardada.split(':')
  return timingSafeEqual(scryptSync(clave, Buffer.from(sal, 'hex'), 32), Buffer.from(hash, 'hex'))
}
const HASH_FALSO = cifrar(randomBytes(16).toString('hex'))

const db = new DatabaseSync(':memory:')
db.exec(`
  create table usuarios (usuario text primary key, clave text, nombre text, rol text, cuenta text);
  create table cuentas (id text primary key, saldo real check (saldo >= 0));
  create table movimientos (id integer primary key, cuenta text, detalle text, monto real);
  insert into cuentas values ('C-100', 1000), ('C-200', 8500), ('C-900', 0);
  insert into movimientos (cuenta, detalle, monto) values
    ('C-100', 'Sueldo', 1000), ('C-200', 'Venta de auto', 8000), ('C-200', 'Clínica San Pablo', -350);
`)
for (const [usuario, nombre, rol, cuenta] of [['ana', 'Ana', 'cliente', 'C-100'], ['luis', 'Luis', 'cliente', 'C-200'], ['admin', 'Admin', 'admin', 'C-900']]) {
  db.prepare('insert into usuarios values (?, ?, ?, ?, ?)').run(usuario, cifrar('demo'), nombre, rol, cuenta)
}

// A09: qué pasó, quién y cuándo. JSON escapa los saltos de línea. Nunca claves ni ids de sesión
const registrar = (evento, datos) =>
  appendFileSync(join(import.meta.dirname, 'seguridad.log'), JSON.stringify({ fecha: new Date().toISOString(), evento, ...datos }) + '\n')

const app = express()
app.disable('x-powered-by')

// A02: cabeceras. Sin CORS: la web y la API comparten origen
app.use((_req, res, next) => {
  res.set({
    'Content-Security-Policy':
      "default-src 'self'; script-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; img-src 'self' data:; frame-ancestors 'none'; require-trusted-types-for 'script'; trusted-types 'none'",
    'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), geolocation=()',
  })
  next()
})

// A01: CSRF. La cookie viaja sola, así que se comprueba quién inicia la solicitud
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store')
  if (req.method === 'GET') return next()
  const sitio = req.get('sec-fetch-site')
  if (sitio ? sitio === 'same-origin' : req.get('origin') === ORIGEN) return next()
  registrar('csrf_bloqueado', { ruta: req.path, origen: req.get('origin') })
  res.status(403).json({ error: 'Solicitud de otro origen' })
}, express.json({ limit: '10kb' }))

const sesiones = new Map()
const intentos = new Map()
const idDe = (req) => req.get('cookie')?.split('; ').find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1)

// A07: mismo mensaje, límite de intentos e id de sesión aleatorio
app.post('/api/login', (req, res) => {
  const { usuario, clave } = req.body ?? {}
  if (typeof usuario !== 'string' || typeof clave !== 'string' || clave.length > 200) return res.status(400).json({ error: 'Datos inválidos' })
  const llave = `${req.ip}|${usuario}`
  const previo = intentos.get(llave)
  const fallos = previo && previo.hasta > Date.now() ? previo.fallos : 0
  if (fallos >= 5) {
    registrar('login_bloqueado', { usuario, ip: req.ip })
    return res.status(429).json({ error: 'Demasiados intentos. Espera un minuto' })
  }
  const u = db.prepare('select * from usuarios where usuario = ?').get(usuario)
  const valida = coincide(clave, u?.clave ?? HASH_FALSO)
  if (!u || !valida) {
    intentos.set(llave, { fallos: fallos + 1, hasta: Date.now() + 60_000 })
    registrar('login_fallido', { usuario, ip: req.ip })
    return res.status(401).json({ error: 'Usuario o clave incorrectos' })
  }
  intentos.delete(llave)
  const id = randomBytes(32).toString('base64url')
  sesiones.set(id, { usuario, inicio: Date.now(), ultima: Date.now() })
  registrar('login_correcto', { usuario, ip: req.ip })
  res.cookie(COOKIE, id, OPCIONES).json({})
})

app.use('/api', (req, res, next) => {
  const id = idDe(req)
  const s = sesiones.get(id)
  if (!s || Date.now() - s.ultima > INACTIVIDAD_MS || Date.now() - s.inicio > MAXIMO_MS) {
    sesiones.delete(id)
    return res.status(401).json({ error: 'Sin sesión' })
  }
  s.ultima = Date.now()
  req.usuario = db.prepare('select usuario, nombre, rol, cuenta from usuarios where usuario = ?').get(s.usuario)
  next()
})

app.post('/api/salir', (req, res) => {
  sesiones.delete(idDe(req))
  res.clearCookie(COOKIE, OPCIONES).json({})
})

// A01: niega por defecto. El rol y el dueño salen de la sesión
function negar(req, res, estado = 403) {
  registrar('acceso_denegado', { usuario: req.usuario.usuario, metodo: req.method, ruta: req.originalUrl })
  res.status(estado).json({ error: estado === 404 ? 'No existe' : 'Tu rol no permite esta operación' })
}
const exigirRol = (rol) => (req, res, next) => (req.usuario.rol === rol ? next() : negar(req, res))
const exigirDueno = (req, res, next) => (req.params.id === req.usuario.cuenta ? next() : negar(req, res, 404))

app.get('/api/perfil', (req, res) => res.json(req.usuario))
// A08: toma solo el campo que se puede editar
app.put('/api/perfil', (req, res) => {
  const nombre = req.body?.nombre
  if (typeof nombre !== 'string' || !nombre.trim() || nombre.length > 60) return res.status(400).json({ error: 'Nombre inválido' })
  db.prepare('update usuarios set nombre = ? where usuario = ?').run(nombre.trim(), req.usuario.usuario)
  res.json({ nombre: nombre.trim() })
})

app.get('/api/usuarios', exigirRol('admin'), (_req, res) => res.json(db.prepare('select usuario, nombre, rol, cuenta from usuarios').all()))

const cuentaDe = (id) => db.prepare('select id, saldo from cuentas where id = ?').get(id)
app.get('/api/cuentas/:id', exigirDueno, (req, res) => res.json(cuentaDe(req.params.id)))
// A05: la consulta es fija y los datos van en parámetros
app.get('/api/cuentas/:id/movimientos', exigirDueno, (req, res) => {
  const buscar = typeof req.query.buscar === 'string' ? req.query.buscar : ''
  res.json(db.prepare('select id, cuenta, detalle, monto from movimientos where cuenta = ? and instr(lower(detalle), lower(?)) > 0').all(req.params.id, buscar))
})

// A06: el servidor decide origen, comisión y límite. A10: o se completa todo, o no cambia nada
const esSospechosa = (destino) => destino.toUpperCase().startsWith('X-')
app.post('/api/transferencias', (req, res) => {
  const { destino, monto, detalle = '' } = req.body ?? {}
  const origen = req.usuario.cuenta
  if (typeof destino !== 'string' || typeof detalle !== 'string' || detalle.length > 80) return res.status(400).json({ error: 'Datos inválidos' })
  if (!Number.isFinite(monto) || monto < 0.01 || monto > LIMITE_POR_OPERACION) return res.status(400).json({ error: `El monto debe estar entre 0.01 y ${LIMITE_POR_OPERACION}` })
  if (esSospechosa(destino)) return negar(req, res)
  if (destino === origen || !cuentaDe(destino)) return res.status(400).json({ error: 'Cuenta de destino inválida' })

  const importe = Math.round(monto * 100) / 100
  const total = importe + Math.round(importe) / 100
  if (total > cuentaDe(origen).saldo) return res.status(400).json({ error: 'Saldo insuficiente' })

  db.exec('begin')
  try {
    db.prepare('update cuentas set saldo = round(saldo - ?, 2) where id = ?').run(total, origen)
    db.prepare('update cuentas set saldo = round(saldo + ?, 2) where id = ?').run(importe, destino)
    const anotar = db.prepare('insert into movimientos (cuenta, detalle, monto) values (?, ?, ?)')
    anotar.run(origen, `Transferencia a ${destino}`, -importe)
    anotar.run(destino, detalle, importe)
    db.exec('commit')
  } catch (e) {
    db.exec('rollback')
    throw e
  }
  registrar('transferencia', { usuario: req.usuario.usuario, destino, monto: importe })
  res.json(cuentaDe(origen))
})

// A01: SSRF. Lista exacta de orígenes, sin seguir redirecciones y sin devolver el contenido
app.post('/api/logo', async (req, res) => {
  const url = typeof req.body?.url === 'string' ? URL.parse(req.body.url) : null
  if (!url || !ORIGENES_DE_LOGO.has(url.origin)) return res.status(400).json({ error: 'Ese origen no está permitido' })
  const r = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(3000) })
  const tipo = r.headers.get('content-type') ?? ''
  await r.body?.cancel()
  if (!r.ok || !tipo.startsWith('image/')) return res.status(400).json({ error: 'No es una imagen' })
  res.json({ estado: r.status, tipo })
})

app.use(express.static('dist'))

// A10: un solo lugar para lo inesperado. El detalle va al registro, el usuario recibe un código
app.use((e, req, res, _next) => {
  const estado = e.status >= 400 && e.status < 500 ? e.status : 500
  const codigo = randomBytes(4).toString('hex')
  registrar('error', { codigo, estado, ruta: req.path, tipo: e.name, donde: estado === 500 ? e.stack : undefined })
  res.status(estado).json({ error: estado === 500 ? `Algo falló. Código ${codigo}` : 'Solicitud inválida' })
})

app.listen(5400, 'localhost', () => console.log('Solución en http://localhost:5400'))
