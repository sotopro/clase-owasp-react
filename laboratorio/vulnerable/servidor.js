// APP VULNERABLE A PROPÓSITO. Solo para clase: escucha en localhost y no debe publicarse.
import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import express from 'express'

const md5 = (texto) => createHash('md5').update(texto).digest('hex')
const db = new DatabaseSync(':memory:')
db.exec(`
  create table usuarios (usuario text primary key, clave text, nombre text, rol text, cuenta text);
  create table cuentas (id text primary key, saldo real);
  create table movimientos (id integer primary key, cuenta text, detalle text, monto real);
  insert into usuarios values
    ('ana',   '${md5('demo')}', 'Ana',   'cliente', 'C-100'),
    ('luis',  '${md5('demo')}', 'Luis',  'cliente', 'C-200'),
    ('admin', '${md5('demo')}', 'Admin', 'admin',   'C-900');
  insert into cuentas values ('C-100', 1000), ('C-200', 8500), ('C-900', 0);
  insert into movimientos (cuenta, detalle, monto) values
    ('C-100', 'Sueldo', 1000), ('C-200', 'Venta de auto', 8000), ('C-200', 'Clínica San Pablo', -350);
`)

const sesiones = new Map()
let siguiente = 1000

const app = express()
app.use((req, res, next) => {
  res.set({
    'Access-Control-Allow-Origin': req.get('origin') ?? '*',
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Headers': 'content-type, authorization',
    'Access-Control-Allow-Methods': 'GET, POST, PUT',
  })
  req.method === 'OPTIONS' ? res.end() : next()
})
app.use(express.json())

app.post('/api/login', (req, res) => {
  const { usuario, clave } = req.body
  console.log('login', usuario, clave)
  const u = db.prepare('select * from usuarios where usuario = ?').get(usuario)
  if (!u) return res.status(401).json({ error: 'El usuario no existe' })
  if (u.clave !== md5(clave)) return res.status(401).json({ error: 'La clave es incorrecta' })
  const token = `sesion-${++siguiente}`
  sesiones.set(token, usuario)
  res.json({ token })
})

app.use('/api', (req, res, next) => {
  const usuario = sesiones.get(req.get('authorization')?.replace('Bearer ', ''))
  if (!usuario) return res.status(401).json({ error: 'Sin sesión' })
  req.usuario = db.prepare('select * from usuarios where usuario = ?').get(usuario)
  next()
})

app.get('/api/perfil', (req, res) => {
  const { clave, ...perfil } = req.usuario
  res.json(perfil)
})
app.put('/api/perfil', (req, res) => {
  const u = Object.assign(req.usuario, req.body)
  db.prepare('update usuarios set nombre = ?, rol = ?, cuenta = ? where usuario = ?').run(u.nombre, u.rol, u.cuenta, u.usuario)
  res.json({ nombre: u.nombre, rol: u.rol })
})

app.get('/api/usuarios', (_req, res) => res.json(db.prepare('select usuario, nombre, rol, cuenta from usuarios').all()))

app.get('/api/cuentas/:id', (req, res) => res.json(db.prepare('select * from cuentas where id = ?').get(req.params.id)))
app.get('/api/cuentas/:id/movimientos', (req, res) => {
  const buscar = req.query.buscar ?? ''
  res.json(db.prepare(`select id, cuenta, detalle, monto from movimientos where cuenta = '${req.params.id}' and detalle like '%${buscar}%'`).all())
})

const esSospechosa = (destino) => destino.toUpperCase().startsWith('X-')

app.post('/api/transferencias', (req, res) => {
  const { origen, destino, monto, comision, detalle } = req.body
  try {
    if (esSospechosa(destino)) return res.status(403).json({ error: 'Destino bloqueado por antifraude' })
  } catch (e) {
    console.log('antifraude no respondió, seguimos', e.message)
  }
  db.prepare('update cuentas set saldo = saldo - ? where id = ?').run(monto + comision, origen)
  db.prepare('update cuentas set saldo = saldo + ? where id = ?').run(monto, destino)
  db.prepare('insert into movimientos (cuenta, detalle, monto) values (?, ?, ?)').run(origen, `Transferencia a ${destino}`, -monto)
  db.prepare('insert into movimientos (cuenta, detalle, monto) values (?, ?, ?)').run(destino, detalle ?? '', monto)
  res.json(db.prepare('select * from cuentas where id = ?').get(origen))
})

app.post('/api/logo', async (req, res) => {
  const r = await fetch(req.body.url)
  res.json({ estado: r.status, tipo: r.headers.get('content-type'), contenido: (await r.text()).slice(0, 300) })
})

app.use(express.static('dist'))
app.listen(5400, 'localhost', () => console.log('App VULNERABLE en http://localhost:5400'))
