// Página atacante y servicio interno de práctica. Todo escucha solo en tu máquina.
import { createServer } from 'node:http'

const pagina = `<!doctype html><html lang="es"><meta charset="utf-8"><title>Página atacante (laboratorio)</title>
<body style="font:16px system-ui;padding:24px">
<h1>Página atacante (laboratorio)</h1>
<h2>1. Clickjacking: ¿se deja incrustar?</h2>
<iframe src="http://localhost:5400" width="600" height="320"></iframe>
<h2>2. CSRF: enviar algo con la sesión de la víctima</h2>
<form action="http://localhost:5400/api/transferencias" method="post"><button>Reclama tu premio</button></form>`

createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1:5402')
  if (url.pathname === '/robo') {
    console.log('ROBADO:', url.searchParams.get('d'))
    return res.writeHead(204).end()
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8').end(pagina)
}).listen(5402, '127.0.0.1', () => console.log('Atacante en          http://127.0.0.1:5402'))

// Simula un servicio que solo debería alcanzar el servidor, como los metadatos de una nube
createServer((_req, res) => res.setHeader('Content-Type', 'application/json').end('{"servicio":"interno","clave_db":"demo-no-es-real"}'))
  .listen(5403, '127.0.0.1', () => console.log('Servicio interno en  http://127.0.0.1:5403'))
