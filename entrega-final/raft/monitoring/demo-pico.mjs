// Demo del monitoreo: genera un pico de demanda sobre un vuelo y lo sostiene
// el tiempo suficiente para verlo en Grafana y para que disparen las alertas.
//
//   node monitoring/demo-pico.mjs
//   RATE=400 SEGUNDOS=30 node monitoring/demo-pico.mjs
//
// Manda los pedidos a nginx de Raft (localhost:4480), igual que un cliente
// real. El generador es el de este archivo: el simulador de carga de antes se
// sacó del repo porque el laboratorio ya genera la suya (ver Lab.Load).
const BASE = process.env.BASE ?? 'http://localhost:4480'
const RATE = Number(process.env.RATE ?? 800)
const SEGUNDOS = Number(process.env.SEGUNDOS ?? 60)
const FLIGHT = process.env.FLIGHT ?? 'mon-pico'
const DESDE = new Date(Date.now() + 7 * 86400_000).toISOString()
// La oferta tiene que sobrevivir a la demo: si se vence a mitad del pico, el
// vuelo se cierra y responde 410, que no es saturacion.
const HASTA = new Date(Date.now() + 24 * 3600_000).toISOString()
// Cuantos pedidos deja esperar a la vez. Sin techo, cuando el servidor satura
// los pedidos se acumulan en el cliente y la tasa medida deja de ser la pedida.
const EN_VUELO_MAX = 200

async function api(method, path, body) {
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  let json = null
  try { json = await r.json() } catch { /* 204 o vacio */ }
  return { status: r.status, body: json }
}

async function main() {
  console.log(`vuelo ${FLIGHT} | ${RATE} pedidos/s durante ${SEGUNDOS}s -> ${BASE}`)

  // Crea el vuelo si no existe. Capacidad alta para que no se agote: el
  // rechazo tiene que venir solo por saturacion del nodo (CAPACITY_PER_S).
  const f = await api('POST', '/flights', {
    id: FLIGHT, airline: 'MON', aircraft_type: 'A320', origin: 'EZE', destination: 'MAD',
    departs_at: DESDE, offer_ends_at: HASTA,
    capacity: { window: 100_000, aisle: 100_000, middle: 100_000 },
  })
  console.log(`  crear vuelo: ${f.status} ${f.status === 201 ? 'ok' : (f.body?.error ?? '')}`)
  if (![201, 409].includes(f.status)) process.exit(1)

  // El pico. La tasa se sostiene por deadline acumulado: cada token sale cuando
  // le toca (n / RATE), no "cada RATE ms": si el evento de temporizador se
  // atrasa, el siguiente sale antes y la cuenta no se corre.
  const total = RATE * SEGUNDOS
  const stats = { enviados: 0, terminados: 0, porEstado: {}, porRazon: {}, rechazados: 0 }
  const start = performance.now()
  const enVuelo = new Set()

  const reporte = setInterval(() => {
    const st = Object.entries(stats.porEstado).map(([k, v]) => `${k}:${v}`).join(' ')
    const rz = Object.entries(stats.porRazon).map(([k, v]) => `${k}:${v}`).join(' ')
    console.log(`  ${String(stats.terminados).padStart(6)} hechos | ${st}${rz ? ` | ${rz}` : ''}`)
  }, 1000)

  for (let n = 0; n < total; n++) {
    // Espera a que le toque a este token
    const turno = start + (n / RATE) * 1000
    const espera = turno - performance.now()
    if (espera > 0) await sleep(espera)

    // Cedula si ya hay demasiados esperando respuesta: sino el cliente es el
    // cuello de botella y la tasa medida cae sin que el servidor lo sepa
    while (enVuelo.size >= EN_VUELO_MAX) await sleep(5)

    // enviar/0 nunca rechaza: un error de red cuenta como "0" (sin respuesta),
    // para que un nodo caido no tumbe la demo con un unhandledRejection
    const p = enviar(n)
    enVuelo.add(p)
    p.finally(() => enVuelo.delete(p))
  }

  // Espera a los ultimos
  await Promise.allSettled(enVuelo)
  clearInterval(reporte)
  console.log(`  listo: ${stats.terminados} hechos, ${stats.rechazados} rechazados (503)`)

  async function enviar(n) {
    let r
    try {
      r = await api('POST', `/flights/${FLIGHT}/reservations`, {
        reservation_id: `mon-${n}`, user_id: `u-${n % 50}`,
      })
    } catch {
      // Sin respuesta (conexion rechazada, nginx caido, timeout de red)
      r = { status: 0, body: null }
    }

    stats.enviados++
    stats.terminados++
    stats.porEstado[r.status] = (stats.porEstado[r.status] ?? 0) + 1
    if (r.status === 503) {
      stats.rechazados++
      const razon = r.body?.reason ?? 'sin razon'
      stats.porRazon[razon] = (stats.porRazon[razon] ?? 0) + 1
    }
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

main().catch((e) => { console.error(e); process.exit(1) })
