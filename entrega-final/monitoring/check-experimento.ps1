# Mide en Prometheus lo que hace un experimento del lab.
#
#   .\monitoring\check-experimento.ps1 -Linea base              # una sola medida
#   .\monitoring\check-experimento.ps1 -Accion disaster         # ejecuta la falla y mide
#   .\monitoring\check-experimento.ps1 -Accion kill_leader -Params @{flight="LAB-1"}
#
# Cada línea muestra, en el orden en que un experimento las mueve:
#   up        nodos que Prometheus sigue viendo (por sitio)
#   req/s     tráfico HTTP que entra al cluster
#   ops/s     operaciones de vuelo (get, reserve, assign_seats...)
#   flights   grupos Raft activos
#   ok/timeout/no_quorum/error   cómo salieron esas operaciones
#   2xx/4xx/5xx                  cómo salieron los pedidos HTTP
param(
  [string]$Accion,
  [hashtable]$Params = @{},
  [int]$Segundos = 40,
  [string]$Prom = "http://localhost:9090",
  [string]$Lab = "http://127.0.0.1:4280"
)

$ErrorActionPreference = "Stop"

function Q([string]$q) {
  try {
    $r = (Invoke-RestMethod "$Prom/api/v1/query" -Body @{ query = $q } -TimeoutSec 10).data.result
    if ($r.Count -gt 0) { [string]$r[0].value[1] } else { "0" }
  } catch { "n/d" }
}
function Rate([string]$q) {
  $v = Q $q
  if ($v -eq "n/d") { "n/d" } else { [string][math]::Round([double]$v, 1) }
}
function Linea([string]$tag) {
  "{0,-8} up={1}/{2}  req/s={3,-6} ops/s={4,-6} flights={5,-3} ok={6,-5} timeout={7,-4} no_quorum={8,-4} error={9,-4} 2xx={10,-5} 4xx={11,-5} 5xx={12}" -f `
    $tag,
    (Q 'sum(up{job="levantar",site="principal"})'),
    (Q 'sum(up{job="levantar",site="contingencia"})'),
    (Rate 'sum(rate(levantar_http_requests_total[30s]))'),
    (Rate 'sum(rate(levantar_flight_operations_total[30s]))'),
    (Q 'sum(levantar_flights_active)'),
    (Q 'sum(levantar_flight_operations_total{result="ok"})'),
    (Q 'sum(levantar_flight_operations_total{result="timeout"})'),
    (Q 'sum(levantar_flight_operations_total{result="no_quorum"})'),
    (Q 'sum(levantar_flight_operations_total{result="error"})'),
    (Q 'sum(levantar_http_requests_total{status=~"2.."})'),
    (Q 'sum(levantar_http_requests_total{status=~"4.."})'),
    (Q 'sum(levantar_http_requests_total{status=~"5.."})')
}
function Targets {
  $prom = (docker ps --filter "name=prometheus" --format "{{.Names}}" | Select-Object -First 1)
  if (-not $prom) { return }
  docker exec $prom wget -qO- "http://localhost:9090/api/v1/targets?state=active" 2>$null |
    ConvertFrom-Json | Select-Object -ExpandProperty data | Select-Object -ExpandProperty activeTargets |
    Where-Object { $_.labels.job -eq "levantar" } | Sort-Object { $_.labels.site }, { $_.labels.instance } |
    ForEach-Object { "           {0,-16} site={1,-12} {2}" -f $_.labels.instance, $_.labels.site, $_.health }
}

Write-Output "=== ANTES ==="
Linea "base"

if ($Accion) {
  Write-Output "=== $Accion $(if ($Params.Count) { ($Params | ConvertTo-Json -Compress) }) ==="
  try {
    $r = Invoke-RestMethod "$Lab/api/chaos/$Accion`?wait=true" -Method Post `
      -Body ($Params | ConvertTo-Json -Compress) -ContentType "application/json" -TimeoutSec 180
    Write-Output ("ok: " + $r.message)
  } catch {
    Write-Output ("error: " + $_.Exception.Message + " | " + $_.ErrorDetails.Message)
  }
  $paso = [math]::Max(5, [math]::Floor($Segundos / 4))
  $t = 0
  while ($t -lt $Segundos) {
    Start-Sleep -Seconds $paso
    $t += $paso
    Linea ("+$($t)s")
  }
  Write-Output "=== targets ==="
  Targets
}
