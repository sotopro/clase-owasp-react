import { useEffect, useState } from 'react'
import _ from 'lodash'

const LLAVE_PASARELA = import.meta.env.VITE_LLAVE_PASARELA

async function api(ruta, metodo = 'GET', cuerpo) {
  const token = localStorage.getItem('token')
  const r = await fetch(`/api${ruta}`, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'X-Llave': LLAVE_PASARELA },
    body: cuerpo && JSON.stringify(cuerpo),
  })
  const texto = await r.text()
  console.log('respuesta', ruta, token, texto)
  if (!r.ok) throw new Error(texto)
  return JSON.parse(texto)
}

const comisionDe = (monto) => _.round(monto * 0.01, 2)

function PanelAdmin() {
  const [usuarios, setUsuarios] = useState([])
  useEffect(() => { api('/usuarios').then(setUsuarios, () => {}) }, [])
  return (
    <section>
      <h2>Panel de administración</h2>
      <table><tbody>{usuarios.map((u) => <tr key={u.usuario}><td>{u.usuario}</td><td>{u.rol}</td><td>{u.cuenta}</td></tr>)}</tbody></table>
    </section>
  )
}

export function App() {
  const [dentro, setDentro] = useState(!!localStorage.getItem('token'))
  const [perfil, setPerfil] = useState(null)
  const [cuenta, setCuenta] = useState(null)
  const [movimientos, setMovimientos] = useState([])
  const [logo, setLogo] = useState(null)
  const [error, setError] = useState('')

  async function cargar() {
    const p = await api('/perfil')
    setPerfil(p)
    const id = new URLSearchParams(location.search).get('cuenta') ?? p.cuenta
    setCuenta(await api(`/cuentas/${id}`))
    setMovimientos(await api(`/cuentas/${id}/movimientos`))
  }
  useEffect(() => { if (dentro) cargar().catch((e) => setError(e.message)) }, [dentro])

  const enviar = (accion) => async (datos) => {
    setError('')
    try { await accion(Object.fromEntries(datos)) } catch (e) { setError(e.message) }
  }

  if (!dentro) {
    return (
      <main>
        <form action={enviar(async (d) => { localStorage.setItem('token', (await api('/login', 'POST', d)).token); setDentro(true) })}>
          <h1>Mi banca</h1>
          <label>Usuario<input name="usuario" placeholder="ana, luis o admin" /></label>
          <label>Clave<input name="clave" type="password" placeholder="demo" /></label>
          <button>Ingresar</button>
          <pre className="error">{error}</pre>
        </form>
      </main>
    )
  }

  return (
    <>
      <div className="demo">Aplicación vulnerable a propósito. Solo para clase.</div>
      <main>
        <section>
          <h1>Hola, {perfil?.nombre ?? '…'}</h1>
          <p>Cuenta {cuenta?.id}: S/ {_.round(cuenta?.saldo, 2)}</p>
          <button onClick={() => { localStorage.clear(); setPerfil(null); setDentro(false) }}>Salir</button>
        </section>
        <pre className="error">{error}</pre>

        <section>
          <h2>Movimientos</h2>
          <form className="fila" action={enviar(async (d) => setMovimientos(await api(`/cuentas/${cuenta.id}/movimientos?buscar=${encodeURIComponent(d.buscar)}`)))}>
            <input name="buscar" aria-label="Buscar" placeholder="Buscar en el detalle" /><button>Buscar</button>
          </form>
          <table><tbody>
            {movimientos.map((m, i) => <tr key={i}><td>{m.cuenta}</td><td dangerouslySetInnerHTML={{ __html: m.detalle }} /><td>{m.monto}</td></tr>)}
          </tbody></table>
        </section>

        <form action={enviar(async (d) => {
          const monto = Number(d.monto)
          await api('/transferencias', 'POST', { origen: cuenta.id, destino: d.destino, detalle: d.detalle, monto, comision: comisionDe(monto) })
          await cargar()
        })}>
          <h2>Transferir</h2>
          <label>Cuenta de destino<input name="destino" placeholder="C-200" required /></label>
          <label>Monto (comisión 1 %)<input name="monto" type="number" min="1" required /></label>
          <label>Detalle<input name="detalle" /></label>
          <button>Transferir</button>
        </form>

        <form action={enviar(async (d) => { await api('/perfil', 'PUT', d); await cargar() })}>
          <h2>Mi perfil</h2>
          <label>Nombre<input name="nombre" defaultValue={perfil?.nombre} /></label>
          <button>Guardar</button>
        </form>

        <form action={enviar(async (d) => setLogo(await api('/logo', 'POST', d)))}>
          <h2>Importar logo</h2>
          <label>URL de la imagen<input name="url" placeholder="https://react.dev/favicon.ico" /></label>
          <button>Importar</button>
          {logo && <pre>{logo.estado} {logo.tipo}{'\n'}{logo.contenido}</pre>}
        </form>

        {perfil?.rol !== 'cliente' && <PanelAdmin />}
      </main>
    </>
  )
}
