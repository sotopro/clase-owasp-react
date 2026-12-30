import { Component, useEffect, useState } from 'react'

const soles = new Intl.NumberFormat('es-PE', { style: 'currency', currency: 'PEN' })

// Sin token, sin llave y sin console.log: la cookie HttpOnly viaja sola
async function api(ruta, metodo = 'GET', cuerpo) {
  const r = await fetch(`/api${ruta}`, {
    method: metodo,
    headers: { 'Content-Type': 'application/json' },
    body: cuerpo && JSON.stringify(cuerpo),
  })
  const datos = await r.json()
  if (!r.ok) throw new Error(datos.error)
  return datos
}

// A10: el usuario ve un mensaje simple, no el error
export class LimiteDeError extends Component {
  state = { fallo: false }
  static getDerivedStateFromError() { return { fallo: true } }
  render() {
    return this.state.fallo ? <main><section role="alert"><h1>Algo falló</h1><p>Recarga la página para continuar.</p></section></main> : this.props.children
  }
}

function PanelAdmin() {
  const [usuarios, setUsuarios] = useState([])
  const [error, setError] = useState('')
  useEffect(() => { api('/usuarios').then(setUsuarios, (e) => setError(e.message)) }, [])
  return (
    <section>
      <h2>Panel de administración</h2>
      <p role="alert" className="error">{error}</p>
      <table><tbody>{usuarios.map((u) => <tr key={u.usuario}><td>{u.usuario}</td><td>{u.rol}</td><td>{u.cuenta}</td></tr>)}</tbody></table>
    </section>
  )
}

export function App() {
  const [perfil, setPerfil] = useState(null)
  const [cuenta, setCuenta] = useState(null)
  const [movimientos, setMovimientos] = useState([])
  const [logo, setLogo] = useState(null)
  const [error, setError] = useState('')

  async function cargar() {
    const p = await api('/perfil')
    const [c, m] = await Promise.all([api(`/cuentas/${p.cuenta}`), api(`/cuentas/${p.cuenta}/movimientos`)])
    setPerfil(p); setCuenta(c); setMovimientos(m)
  }
  useEffect(() => { cargar().catch(() => setPerfil(null)) }, [])

  const enviar = (accion) => async (datos) => {
    setError('')
    try { await accion(Object.fromEntries(datos)) } catch (e) { setError(e.message) }
  }

  if (!perfil) {
    return (
      <main>
        <form action={enviar(async (d) => { await api('/login', 'POST', d); await cargar() })}>
          <h1>Mi banca</h1>
          <label>Usuario<input name="usuario" placeholder="ana, luis o admin" autoComplete="username" required /></label>
          <label>Clave<input name="clave" type="password" placeholder="demo" autoComplete="current-password" required /></label>
          <button>Ingresar</button>
          <p role="alert" className="error">{error}</p>
        </form>
      </main>
    )
  }

  return (
    <main>
      <section>
        <h1>Hola, {perfil.nombre}</h1>
        <p>Cuenta {cuenta.id}: {soles.format(cuenta.saldo)}</p>
        <button onClick={() => api('/salir', 'POST', {}).then(() => setPerfil(null), (e) => setError(e.message))}>Salir</button>
      </section>
      <p role="alert" className="error">{error}</p>

      <section>
        <h2>Movimientos</h2>
        <form className="fila" action={enviar(async (d) => setMovimientos(await api(`/cuentas/${cuenta.id}/movimientos?buscar=${encodeURIComponent(d.buscar)}`)))}>
          <input name="buscar" aria-label="Buscar" placeholder="Buscar en el detalle" /><button>Buscar</button>
        </form>
        {/* A05: React escapa el detalle */}
        <table><tbody>{movimientos.map((m) => <tr key={m.id}><td>{m.cuenta}</td><td>{m.detalle}</td><td>{soles.format(m.monto)}</td></tr>)}</tbody></table>
      </section>

      <form action={enviar(async (d) => {
        await api('/transferencias', 'POST', { destino: d.destino, detalle: d.detalle, monto: Number(d.monto) })
        await cargar()
      })}>
        <h2>Transferir</h2>
        <label>Cuenta de destino<input name="destino" placeholder="C-200" required /></label>
        <label>Monto (comisión 1 %, hasta S/ 500)<input name="monto" type="number" min="0.01" max="500" step="0.01" required /></label>
        <label>Detalle<input name="detalle" maxLength={80} /></label>
        <button>Transferir</button>
      </form>

      <form action={enviar(async (d) => { await api('/perfil', 'PUT', d); await cargar() })}>
        <h2>Mi perfil</h2>
        <label>Nombre<input name="nombre" defaultValue={perfil.nombre} maxLength={60} required /></label>
        <button>Guardar</button>
      </form>

      <form action={enviar(async (d) => setLogo(await api('/logo', 'POST', d)))}>
        <h2>Importar logo</h2>
        <label>URL de la imagen<input name="url" type="url" placeholder="https://react.dev/favicon.ico" required /></label>
        <button>Importar</button>
        {logo && <p>Logo aceptado ({logo.tipo})</p>}
      </form>

      {/* A10: se compara con lo permitido, no con lo prohibido */}
      {perfil.rol === 'admin' && <PanelAdmin />}
    </main>
  )
}
