# Entrega final — Levantar Vuelo

Los tres proyectos de la entrega final, cada uno completo y corriendo en sus propios puertos para que puedan convivir. Todos son proyectos Mix independientes: no comparten `_build` ni `deps`.

| Carpeta | Qué es | Puertos en el host |
|---|---|---|
| [`elixir/`](elixir/) | El sistema distribuido con Elixir/OTP: `Horde.Registry`, `Horde.DynamicSupervisor`, réplica con quórum y épocas, re-replicación (`ReplicaKeeper`), métricas y `ClusterMembership` | nginx **4000**, control **4001** |
| [`elixir/monitoring/`](elixir/monitoring/) | Monitoreo opcional de `elixir`: Prometheus, Grafana y Alertmanager en un compose aparte | Grafana **3000**, Prometheus **9090**, Alertmanager **9093** |
| [`kubernetes/`](kubernetes/) | El mismo sistema desplegado en Kubernetes (kind): manifiestos en `k8s/`, `libcluster` por DNS, cookie de Erlang en un Secret | nginx **4500**, control **4501** (con compose) · **4080** (con kind) |
| [`raft/`](raft/) | La réplica hecha a mano reemplazada por consenso Raft (`ra`): cada vuelo es un grupo de 3 miembros. Suma sitio de contingencia, rebalanceo y el laboratorio | nginx **4480**, control **4481**, contingencia **4482** (con compose) · **4180/4181** (con kind) |
| [`raft/lab/`](raft/lab/) | El laboratorio de Raft: dashboard en vivo, experimentos guiados y fallas inyectables. Corre en tu PC contra kind o contra compose | lab **4280** |

Cada carpeta tiene su propio `README.md` con el detalle y un `docs/` con las decisiones de diseño.

---

## Por qué estos puertos

Los tres proyectos publican un nginx y un plano de control, y por defecto todos usan los puertos 4000 y 4001. Para que puedan correr a la vez, cada uno tiene los suyos:

| Proyecto | nginx | control | contingencia |
|---|---|---|---|
| `elixir` | 4000 | 4001 | — |
| `kubernetes` | 4500 | 4501 | — |
| `raft` | 4480 | 4481 | 4482 |

Adentro de los contenedores nada cambia: nginx sigue escuchando en 4000 y el control en 4001. Solo cambia el puerto del lado de tu máquina.

Los dos clústeres de kind también conviven: `levantar-vuelo` publica el 4080 y `levantar-vuelo-raft` el 4180 y 4181.

---

## Cómo levantar cada cosa

### `elixir` (Docker Compose)

```bash
cd elixir
docker compose up --build          # nginx en http://localhost:4000, control en :4001
```

### `elixir` con monitoreo

El monitoreo va en un compose aparte que se suma al principal con dos `-f`, así queda en la misma red de Docker que los nodos y puede descubrirlos por DNS:

```bash
cd elixir
docker compose -f docker-compose.yml -f monitoring/docker-compose.yml up -d
```

- Grafana: http://localhost:3000 (usuario `admin`, clave `admin`). Dashboard "Levantar Vuelo: picos de demanda".
- Prometheus: http://localhost:9090
- Alertmanager: http://localhost:9093

Para generar el pico de la demo (800 reservas/s durante 60 s sobre un vuelo), con el clúster ya levantado:

```bash
node monitoring/demo-pico.mjs
```

El paso a paso de qué se ve y en qué orden está en la [sección 6b del README de `elixir`](elixir/README.md#6b-demo-de-picos-monitoreo).

### `kubernetes` (Docker Compose o kind)

```bash
cd kubernetes
docker compose up --build          # nginx en http://localhost:4500, control en :4501
```

Con kind (el despliegue de Kubernetes propiamente dicho):

```bash
cd kubernetes
sh k8s/up.sh                       # región principal en http://localhost:4080
```

### `raft` (Docker Compose o kind)

```bash
cd raft
docker compose up --build          # nginx en :4480, control en :4481, contingencia en :4482
```

Con kind:

```bash
cd raft
sh k8s/up.sh                       # región principal en :4180, contingencia en :4181
```

### El laboratorio de Raft

El lab corre en tu PC (no en un contenedor) porque ejecuta `kubectl` y `docker`. Va contra kind o contra compose, según `LAB_INFRA`:

```bash
cd raft/lab
mix deps.get
mix run --no-halt                                   # contra kind (por defecto), en http://127.0.0.1:4280

LAB_INFRA=compose mix run --no-halt                 # contra docker compose
# en PowerShell: $env:LAB_INFRA="compose"; mix run --no-halt
```

El detalle, los experimentos y las variables están en [`raft/lab/README.md`](raft/lab/README.md).

---

## Sin Docker (un solo nodo, para desarrollar)

Cualquiera de los tres se corre directo con Mix. Ojo: acá el puerto lo decide la aplicación (`PORT`, por defecto 4000), no el compose, así que **sin Docker los tres usan el 4000** y no pueden correr a la vez. Usá `PORT=4501 iex -S mix` o similar si necesitás dos.

```bash
cd elixir                          # (o kubernetes, raft)
mix deps.get
mix test
mix run --no-halt                  # en http://localhost:4000
```

---

## Tests

Cada proyecto tiene su suite. Los números son los de la punta de esta rama:

| Proyecto | Comando | Tests |
|---|---|---|
| `elixir` | `cd elixir && mix test` | 133 |
| `kubernetes` | `cd kubernetes && mix test` | 107 |
| `raft` | `cd raft && mix test` | 151 |
| `raft/lab` (Elixir) | `cd raft/lab && mix test` | 73 |
| `raft/lab` (JS) | `cd raft/lab && node --test "test/js/*.test.js"` | 181 |

---

## Nombres de los contenedores

Docker Compose nombra los contenedores `<carpeta>-<servicio>-<n>`, y esta carpeta se llama distinto que las de `../checkpoint-*/`:

| En `../checkpoint-*/` | En `entrega-final/` |
|---|---|
| `checkpoint-2-app-1` | `elixir-app-1` |
| `checkpoint-kubernetes-app-1` | `kubernetes-app-1` |
| `checkpoint-raft-app-1` | `raft-app-1` |

El plano de control de cada proyecto solo toca los contenedores de su propio proyecto, así que eso sigue funcionando sin cambiar nada. Los README, las colecciones de Postman y el laboratorio de esta carpeta usan los nombres de la derecha.

---

## Relación con `../checkpoint-*/`

Las carpetas `../checkpoint-2/`, `../checkpoint-kubernetes/` y `../checkpoint-raft/` **siguen existiendo**, con el mismo código y su estructura original. `entrega-final/` es una copia reordenada de las tres, pensada para levantarlas juntas. Los cambios que se hagan en una no se reflejan en la otra.

Ojo con los puertos: `elixir` usa el 4000 y el 4001, **igual que `../checkpoint-2/`**, así que no se pueden levantar los dos a la vez. `kubernetes` (4500) y `raft` (4480) sí conviven con sus `checkpoint-*` correspondientes.

## Qué NO está acá

- **`../checkpoint-1/`**: el checkpoint 1, como histórico.
- **`../docs/`**: los diagramas de arquitectura generales.
- **`simulador/`**: el generador de carga suelto no forma parte de esta carpeta. El generador de picos que usa la demo de monitoreo es `elixir/monitoring/demo-pico.mjs`.
