param(
  [int]$Port = 8080
)

[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Root = (Resolve-Path $PSScriptRoot).Path
$DataDir = Join-Path $Root "data"
$DbPath = Join-Path $DataDir "db.json"

if (-not (Test-Path $DataDir)) {
  New-Item -ItemType Directory -Path $DataDir | Out-Null
}

function Load-Db {
  if (-not (Test-Path $DbPath)) {
    return @{ users = @(); sessions = @(); recaps = @() }
  }
  $raw = [System.IO.File]::ReadAllText($DbPath, [System.Text.Encoding]::UTF8)
  if ([string]::IsNullOrWhiteSpace($raw)) {
    return @{ users = @(); sessions = @(); recaps = @() }
  }
  $obj = $raw | ConvertFrom-Json
  return @{
    users    = @($obj.users)
    sessions = @($obj.sessions)
    recaps   = @($obj.recaps)
  }
}

function Save-Db($db) {
  $json = $db | ConvertTo-Json -Depth 12
  [System.IO.File]::WriteAllText($DbPath, $json, [System.Text.Encoding]::UTF8)
}

function New-RandomHex([int]$NumBytes) {
  $bytes = New-Object byte[] $NumBytes
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  $rng.GetBytes($bytes)
  $rng.Dispose()
  return ([System.BitConverter]::ToString($bytes) -replace '-', '').ToLowerInvariant()
}

function Hash-Password([string]$Password, [string]$SaltHex) {
  if ([string]::IsNullOrEmpty($SaltHex)) {
    $SaltHex = New-RandomHex 16
  }
  $saltBytes = New-Object byte[] ($SaltHex.Length / 2)
  for ($i = 0; $i -lt $saltBytes.Length; $i++) {
    $saltBytes[$i] = [Convert]::ToByte($SaltHex.Substring($i * 2, 2), 16)
  }
  $pbkdf2 = New-Object System.Security.Cryptography.Rfc2898DeriveBytes($Password, $saltBytes, 100000)
  $hashBytes = $pbkdf2.GetBytes(32)
  $pbkdf2.Dispose()
  $hashHex = ([System.BitConverter]::ToString($hashBytes) -replace '-', '').ToLowerInvariant()
  return @{ saltHex = $SaltHex; hashHex = $hashHex }
}

function Compare-ConstantTime([string]$A, [string]$B) {
  if ($null -eq $A -or $null -eq $B -or $A.Length -ne $B.Length) { return $false }
  $diff = 0
  for ($i = 0; $i -lt $A.Length; $i++) {
    $diff = $diff -bor ([int]$A[$i] -bxor [int]$B[$i])
  }
  return ($diff -eq 0)
}

function Read-JsonBody($Request) {
  $reader = New-Object System.IO.StreamReader($Request.InputStream, [System.Text.Encoding]::UTF8)
  $body = $reader.ReadToEnd()
  $reader.Dispose()
  if ([string]::IsNullOrWhiteSpace($body)) { return $null }
  return ($body | ConvertFrom-Json)
}

function Send-Json($Response, [int]$StatusCode, $Payload) {
  $Response.StatusCode = $StatusCode
  $Response.ContentType = "application/json; charset=utf-8"
  $json = $Payload | ConvertTo-Json -Depth 12 -Compress
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
  $Response.ContentLength64 = $bytes.Length
  $Response.OutputStream.Write($bytes, 0, $bytes.Length)
  $Response.Close()
}

function Get-SessionToken($Request) {
  $cookieHeader = $Request.Headers["Cookie"]
  if ([string]::IsNullOrEmpty($cookieHeader)) { return $null }
  foreach ($part in ($cookieHeader -split ';')) {
    $kv = $part.Trim() -split '=', 2
    if ($kv.Count -eq 2 -and $kv[0].Trim() -eq 'memora_sid') {
      return $kv[1].Trim()
    }
  }
  return $null
}

$LocalPlans = @{
  "essencial" = @{ id = "essencial"; name = "Essencial"; maxRecaps = 3; maxPhotosPerRecap = 6 }
  "pro"       = @{ id = "pro"; name = "Memora Pro"; maxRecaps = 10; maxPhotosPerRecap = 20 }
  "unlimited" = @{ id = "unlimited"; name = "Memora Unlimited"; maxRecaps = $null; maxPhotosPerRecap = $null }
}

function Get-LocalUserPlan($UserObj) {
  if ($null -ne $UserObj -and $UserObj.role -eq "admin") { return $LocalPlans["unlimited"] }
  $pid = if ($null -ne $UserObj -and $UserObj.plan) { [string]$UserObj.plan } else { "essencial" }
  if ($LocalPlans.ContainsKey($pid)) { return $LocalPlans[$pid] }
  return $LocalPlans["essencial"]
}

function Get-AuthenticatedUser($Request, $Db) {
  $token = Get-SessionToken $Request
  if ([string]::IsNullOrEmpty($token)) { return $null }
  $now = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  foreach ($s in $Db.sessions) {
    if ($s.token -eq $token -and $s.expiresAt -gt $now) {
      $uObj = $null
      foreach ($u in $Db.users) {
        if ($u.email -eq $s.email) { $uObj = $u; break }
      }
      $planCfg = Get-LocalUserPlan $uObj
      return [PSCustomObject]@{
        token     = $s.token
        email     = $s.email
        name      = $s.name
        role      = if ($s.role) { $s.role } else { "user" }
        plan      = $planCfg.id
        limits    = $planCfg
        expiresAt = $s.expiresAt
      }
    }
  }
  return $null
}

$RateLimits = @{}
$GeoCache = @{}
$script:LastGeoRequestMs = 0

$BrStateMap = @{
  "Acre" = "AC"; "Alagoas" = "AL"; "Amapá" = "AP"; "Amazonas" = "AM"
  "Bahia" = "BA"; "Ceará" = "CE"; "Distrito Federal" = "DF"; "Espírito Santo" = "ES"
  "Goiás" = "GO"; "Maranhão" = "MA"; "Mato Grosso" = "MT"; "Mato Grosso do Sul" = "MS"
  "Minas Gerais" = "MG"; "Pará" = "PA"; "Paraíba" = "PB"; "Paraná" = "PR"
  "Pernambuco" = "PE"; "Piauí" = "PI"; "Rio de Janeiro" = "RJ"; "Rio Grande do Norte" = "RN"
  "Rio Grande do Sul" = "RS"; "Rondônia" = "RO"; "Roraima" = "RR"; "Santa Catarina" = "SC"
  "São Paulo" = "SP"; "Sergipe" = "SE"; "Tocantins" = "TO"
}

function Format-NominatimLocation($Geo) {
  if ($null -eq $Geo -or $null -eq $Geo.address) { return $null }
  $a = $Geo.address

  $city = $a.city
  if (-not $city) { $city = $a.town }
  if (-not $city) { $city = $a.municipality }
  if (-not $city) { $city = $a.village }
  if (-not $city) { $city = $a.county }

  $spot = $a.tourism
  if (-not $spot) { $spot = $a.leisure }
  if (-not $spot) { $spot = $a.natural }
  if (-not $spot) { $spot = $a.beach }
  if (-not $spot) { $spot = $a.suburb }
  if (-not $spot) { $spot = $a.neighbourhood }
  if (-not $spot) { $spot = $a.city_district }

  $state = $a.state
  $country = $a.country
  $countryCode = ([string]$a.country_code).ToLowerInvariant()

  $region = ""
  $isoSub = [string]$a.'ISO3166-2-lvl4'
  if ($countryCode -eq "br" -and $isoSub -match '^BR-([A-Z]{2})$') {
    $region = $Matches[1]
  } elseif ($countryCode -eq "br" -and $state) {
    $region = if ($BrStateMap.ContainsKey($state)) { $BrStateMap[$state] } else { $state }
  } elseif ($country) {
    $region = $country
  } elseif ($state) {
    $region = $state
  }

  $cleanSpot = if ($spot) { ([string]$spot).Trim() } else { "" }
  $cleanCity = if ($city) { ([string]$city).Trim() } else { "" }

  if ($cleanSpot -and $cleanCity -and ($cleanSpot.ToLowerInvariant() -ne $cleanCity.ToLowerInvariant())) {
    $full = if ($region -and $countryCode -eq "br") { "$cleanSpot, $cleanCity - $region" } else { "$cleanSpot, $cleanCity" }
    if ($full.Length -le 48) { return $full }
  }

  if ($cleanCity -and $region) {
    return "$cleanCity, $region"
  }
  if ($cleanCity) { return $cleanCity }
  if ($cleanSpot -and $region) { return "$cleanSpot, $region" }
  if ($cleanSpot) { return $cleanSpot }
  if ($Geo.display_name) {
    $parts = ([string]$Geo.display_name) -split ','
    return ($parts[0..([Math]::Min(1, $parts.Count - 1))] -join ',').Trim()
  }
  return $null
}

function New-StrongPassword([int]$Length = 22) {
  $chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%&*-_=+'
  $bytes = New-Object byte[] $Length
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  $rng.GetBytes($bytes)
  $rng.Dispose()
  $sb = New-Object System.Text.StringBuilder
  foreach ($b in $bytes) {
    [void]$sb.Append($chars[$b % $chars.Length])
  }
  return $sb.ToString()
}

function Ensure-AdminAccount {
  $db = Load-Db
  $hasAdmin = $false
  foreach ($u in $db.users) {
    if ($u.role -eq "admin") { $hasAdmin = $true; break }
  }
  if (-not $hasAdmin) {
    $adminEmail = "admin@memora.app"
    $adminPw = New-StrongPassword 22
    $hashed = Hash-Password $adminPw ""
    $now = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    $adminUser = [PSCustomObject]@{
      name      = "Administrador"
      email     = $adminEmail
      role      = "admin"
      saltHex   = $hashed.saltHex
      hashHex   = $hashed.hashHex
      createdAt = $now
    }
    $db.users = @($db.users) + @($adminUser)
    Save-Db $db

    $credPath = Join-Path $DataDir "admin-credentials.txt"
    $credText = "Conta Admin Inicial - Memora Recap`r`nE-mail: $adminEmail`r`nSenha: $adminPw`r`nGuarde esta senha em local seguro e apague este arquivo ao publicar."
    [System.IO.File]::WriteAllText($credPath, $credText, [System.Text.Encoding]::UTF8)
  }
}

Ensure-AdminAccount

$Listener = New-Object System.Net.HttpListener
$Listener.Prefixes.Add("http://localhost:$Port/")
$Listener.Start()

Write-Host "Memora Recap rodando em http://localhost:$Port/ (Ctrl+C para parar)"

$MimeTypes = @{
  ".html" = "text/html; charset=utf-8"
  ".css"  = "text/css; charset=utf-8"
  ".js"   = "application/javascript; charset=utf-8"
  ".json" = "application/json; charset=utf-8"
  ".png"  = "image/png"
  ".jpg"  = "image/jpeg"
  ".jpeg" = "image/jpeg"
  ".webp" = "image/webp"
  ".svg"  = "image/svg+xml"
}

try {
  while ($Listener.IsListening) {
    $Context = $Listener.GetContext()
    $Request = $Context.Request
    $Response = $Context.Response

    $Response.Headers.Add("X-Content-Type-Options", "nosniff")
    $Response.Headers.Add("X-Frame-Options", "DENY")
    $Response.Headers.Add("Referrer-Policy", "no-referrer")
    $Response.Headers.Add("Permissions-Policy", "camera=(), microphone=(), geolocation=()")

    $Path = $Request.Url.AbsolutePath
    $Method = $Request.HttpMethod.ToUpperInvariant()

    # ==================== API ROUTES ====================
    if ($Path.StartsWith("/api/")) {
      try {
        $db = Load-Db
        $now = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()

        if ($Path -eq "/api/register" -and $Method -eq "POST") {
          $body = Read-JsonBody $Request
          $name = ([string]$body.name).Trim()
          $email = ([string]$body.email).Trim().ToLowerInvariant()
          $pw = [string]$body.password

          if ($name.Length -lt 2 -or $name.Length -gt 60) {
            Send-Json $Response 400 @{ error = "Informe seu nome (mínimo 2 caracteres)." }
            continue
          }
          if ($email -notmatch '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$') {
            Send-Json $Response 400 @{ error = "Informe um e-mail válido." }
            continue
          }
          if ($pw.Length -lt 8) {
            Send-Json $Response 400 @{ error = "A senha deve ter pelo menos 8 caracteres." }
            continue
          }

          $exists = $false
          foreach ($u in $db.users) {
            if ($u.email -eq $email) { $exists = $true; break }
          }
          if ($exists) {
            Send-Json $Response 409 @{ error = "Este e-mail já está cadastrado." }
            continue
          }

          $hashed = Hash-Password $pw ""
          $newUser = [PSCustomObject]@{
            name      = $name
            email     = $email
            role      = "user"
            plan      = "essencial"
            saltHex   = $hashed.saltHex
            hashHex   = $hashed.hashHex
            createdAt = $now
          }
          $token = New-RandomHex 32
          $newSession = [PSCustomObject]@{
            token     = $token
            email     = $email
            name      = $name
            role      = "user"
            expiresAt = $now + (12 * 3600 * 1000)
          }

          $db.users = @($db.users) + @($newUser)
          $db.sessions = @($db.sessions | Where-Object { $_.expiresAt -gt $now }) + @($newSession)
          Save-Db $db

          $Response.Headers.Add("Set-Cookie", "memora_sid=$token; HttpOnly; SameSite=Lax; Path=/; Max-Age=43200")
          Send-Json $Response 201 @{ user = @{ name = $name; email = $email; role = "user"; plan = "essencial"; limits = $LocalPlans["essencial"] } }
          continue
        }

        if ($Path -eq "/api/login" -and $Method -eq "POST") {
          $body = Read-JsonBody $Request
          $email = ([string]$body.email).Trim().ToLowerInvariant()
          $pw = [string]$body.password

          if ($RateLimits.ContainsKey($email)) {
            $rl = $RateLimits[$email]
            if ($rl.lockedUntil -gt $now) {
              $secs = [Math]::Ceiling(($rl.lockedUntil - $now) / 1000)
              Send-Json $Response 429 @{ error = "Muitas tentativas. Aguarde ${secs}s." }
              continue
            }
          }

          $foundUser = $null
          foreach ($u in $db.users) {
            if ($u.email -eq $email) { $foundUser = $u; break }
          }

          $ok = $false
          if ($null -ne $foundUser) {
            $check = Hash-Password $pw $foundUser.saltHex
            $ok = Compare-ConstantTime $check.hashHex $foundUser.hashHex
          }

          if (-not $ok) {
            $attempts = if ($RateLimits.ContainsKey($email)) { $RateLimits[$email].attempts + 1 } else { 1 }
            $lockedUntil = if ($attempts -ge 5) { $now + 60000 } else { 0 }
            $RateLimits[$email] = @{ attempts = $attempts; lockedUntil = $lockedUntil }
            Send-Json $Response 401 @{ error = "E-mail ou senha incorretos." }
            continue
          }

          $RateLimits.Remove($email)
          $role = if ($foundUser.role) { $foundUser.role } else { "user" }
          $token = New-RandomHex 32
          $newSession = [PSCustomObject]@{
            token     = $token
            email     = $foundUser.email
            name      = $foundUser.name
            role      = $role
            expiresAt = $now + (12 * 3600 * 1000)
          }
          $db.sessions = @($db.sessions | Where-Object { $_.expiresAt -gt $now }) + @($newSession)
          Save-Db $db

          $planCfg = Get-LocalUserPlan $foundUser
          $Response.Headers.Add("Set-Cookie", "memora_sid=$token; HttpOnly; SameSite=Lax; Path=/; Max-Age=43200")
          Send-Json $Response 200 @{ user = @{ name = $foundUser.name; email = $foundUser.email; role = $role; plan = $planCfg.id; limits = $planCfg } }
          continue
        }

        if ($Path -eq "/api/logout" -and $Method -eq "POST") {
          $token = Get-SessionToken $Request
          if (-not [string]::IsNullOrEmpty($token)) {
            $db.sessions = @($db.sessions | Where-Object { $_.token -ne $token })
            Save-Db $db
          }
          $Response.Headers.Add("Set-Cookie", "memora_sid=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0")
          Send-Json $Response 200 @{ ok = $true }
          continue
        }

        if ($Path -eq "/api/auth/google" -and $Method -eq "GET") {
          $Response.StatusCode = 302
          $Response.Headers.Add("Location", "/?auth_notice=google_unconfigured#auth")
          $Response.Close()
          continue
        }

        if ($Path -eq "/api/account" -and $Method -eq "POST") {
          $sess = Get-AuthenticatedUser $Request $db
          if ($null -eq $sess) {
            Send-Json $Response 401 @{ error = "Não autenticado." }
            continue
          }
          $body = Read-JsonBody $Request
          $action = [string]$body.action
          if ($action -eq "profile") {
            $newName = ([string]$body.name).Trim()
            $newEmail = ([string]$body.email).Trim().ToLowerInvariant()
            if ($newName.Length -lt 2 -or $newName.Length -gt 60) {
              Send-Json $Response 400 @{ error = "Informe um nome válido (mínimo 2 caracteres)." }
              continue
            }
            if ($newEmail -notmatch '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$') {
              Send-Json $Response 400 @{ error = "Informe um e-mail válido." }
              continue
            }
            if ($newEmail -ne $sess.email) {
              foreach ($u in $db.users) {
                if ($u.email -eq $newEmail) {
                  Send-Json $Response 409 @{ error = "Este e-mail já está em uso por outra conta." }
                  continue
                }
              }
            }
            foreach ($u in $db.users) {
              if ($u.email -eq $sess.email) {
                $u.name = $newName
                $u.email = $newEmail
              }
            }
            foreach ($s in $db.sessions) {
              if ($s.email -eq $sess.email) {
                $s.name = $newName
                $s.email = $newEmail
              }
            }
            foreach ($r in $db.recaps) {
              if ($r.ownerEmail -eq $sess.email) {
                $r.ownerEmail = $newEmail
              }
            }
            Save-Db $db
            Send-Json $Response 200 @{ ok = $true; user = @{ name = $newName; email = $newEmail; role = $sess.role; plan = $sess.plan; limits = $sess.limits } }
            continue
          }
          if ($action -eq "password") {
            $curPw = [string]$body.currentPassword
            $newPw = [string]$body.newPassword
            if ($newPw.Length -lt 8) {
              Send-Json $Response 400 @{ error = "A nova senha deve ter pelo menos 8 caracteres." }
              continue
            }
            $uTarget = $null
            foreach ($u in $db.users) {
              if ($u.email -eq $sess.email) { $uTarget = $u; break }
            }
            $check = Hash-Password $curPw $uTarget.saltHex
            if (-not (Compare-ConstantTime $check.hashHex $uTarget.hashHex)) {
              Send-Json $Response 401 @{ error = "Senha atual incorreta." }
              continue
            }
            $hashed = Hash-Password $newPw ""
            $uTarget.saltHex = $hashed.saltHex
            $uTarget.hashHex = $hashed.hashHex
            Save-Db $db
            Send-Json $Response 200 @{ ok = $true }
            continue
          }
          Send-Json $Response 400 @{ error = "Ação inválida." }
          continue
        }

        if ($Path -eq "/api/me" -and $Method -eq "GET") {
          $sess = Get-AuthenticatedUser $Request $db
          if ($null -eq $sess) {
            Send-Json $Response 401 @{ error = "Não autenticado." }
            continue
          }
          $role = if ($sess.role) { $sess.role } else { "user" }
          Send-Json $Response 200 @{ user = @{ name = $sess.name; email = $sess.email; role = $role; plan = $sess.plan; limits = $sess.limits } }
          continue
        }

        if ($Path -eq "/api/reverse-geocode" -and $Method -eq "GET") {
          $latRaw = $Request.QueryString["lat"]
          $lonRaw = $Request.QueryString["lon"]
          $latVal = 0.0
          $lonVal = 0.0
          $inv = [System.Globalization.CultureInfo]::InvariantCulture
          $okLat = [double]::TryParse($latRaw, [System.Globalization.NumberStyles]::Float, $inv, [ref]$latVal)
          $okLon = [double]::TryParse($lonRaw, [System.Globalization.NumberStyles]::Float, $inv, [ref]$lonVal)
          if (-not $okLat -or -not $okLon -or $latVal -lt -90 -or $latVal -gt 90 -or $lonVal -lt -180 -or $lonVal -gt 180) {
            Send-Json $Response 400 @{ error = "Coordenadas inválidas." }
            continue
          }

          $latKey = ([Math]::Round($latVal, 3)).ToString("0.000", $inv)
          $lonKey = ([Math]::Round($lonVal, 3)).ToString("0.000", $inv)
          $cacheKey = "$latKey,$lonKey"

          if ($GeoCache.ContainsKey($cacheKey)) {
            Send-Json $Response 200 @{ location = $GeoCache[$cacheKey]; cached = $true }
            continue
          }

          try {
            $sinceLast = $now - $script:LastGeoRequestMs
            if ($sinceLast -lt 1050) {
              Start-Sleep -Milliseconds (1050 - $sinceLast)
            }
            $script:LastGeoRequestMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()

            $latStr = $latVal.ToString("0.######", $inv)
            $lonStr = $lonVal.ToString("0.######", $inv)
            $nomUrl = "https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=$latStr&lon=$lonStr&zoom=16&addressdetails=1"
            $nomHeaders = @{
              "User-Agent"      = "MemoraRecap/1.0 (local photo recap)"
              "Accept-Language" = "pt-BR,pt;q=0.9"
            }
            $geo = Invoke-RestMethod -Uri $nomUrl -Headers $nomHeaders -TimeoutSec 10
            $formatted = Format-NominatimLocation $geo
            if ($formatted) {
              $GeoCache[$cacheKey] = $formatted
            }
            Send-Json $Response 200 @{ location = $formatted; cached = $false }
          } catch {
            Send-Json $Response 200 @{ location = $null; cached = $false }
          }
          continue
        }

        if ($Path -eq "/api/music-resolve" -and $Method -eq "GET") {
          $targetUrl = $Request.QueryString["url"]
          if ([string]::IsNullOrWhiteSpace($targetUrl)) {
            Send-Json $Response 400 @{ error = "URL ausente." }
            continue
          }
          $oembedUrl = $null
          if ($targetUrl -match '^https://open\.spotify\.com/') {
            $oembedUrl = "https://open.spotify.com/oembed?url=$([Uri]::EscapeDataString($targetUrl))"
          } elseif ($targetUrl -match '^https://(www\.|m\.|music\.)?(youtube\.com|youtu\.be)/') {
            $oembedUrl = "https://www.youtube.com/oembed?url=$([Uri]::EscapeDataString($targetUrl))&format=json"
          }
          if ($null -eq $oembedUrl) {
            Send-Json $Response 400 @{ error = "Link não suportado." }
            continue
          }
          try {
            $meta = Invoke-RestMethod -Uri $oembedUrl -TimeoutSec 6
            $rawTitle = ([string]$meta.title) -replace '\([^)]*\)|\[[^\]]*\]|Official Video|Clipe Oficial|Lyric Video|Audio|Lyrics|Letra|\|.*', ''
            $rawTitle = ($rawTitle -replace '[-–—]', ' ' -replace '\s+', ' ').Trim()
            $author = ([string]$meta.author_name -replace ' - Topic|VEVO|Oficial|Official', '').Trim()
            $query = if ($rawTitle.Length -ge 8) { $rawTitle } else { "$rawTitle $author".Trim() }
            $it = Invoke-RestMethod -Uri ("https://itunes.apple.com/search?term=" + [Uri]::EscapeDataString($query) + "&media=music&entity=song&limit=1") -TimeoutSec 6
            if (-not ($it.results -and $it.results.Count -gt 0) -and $author) {
              $it = Invoke-RestMethod -Uri ("https://itunes.apple.com/search?term=" + [Uri]::EscapeDataString("$rawTitle $author") + "&media=music&entity=song&limit=1") -TimeoutSec 6
            }
            $preview = if ($it.results -and $it.results.Count -gt 0) { $it.results[0].previewUrl } else { $null }
            Send-Json $Response 200 @{ title = $meta.title; previewUrl = $preview }
          } catch {
            Send-Json $Response 200 @{ title = ""; previewUrl = $null }
          }
          continue
        }

        if ($Path -eq "/api/admin/users" -and $Method -eq "GET") {
          $sess = Get-AuthenticatedUser $Request $db
          if ($null -eq $sess -or $sess.role -ne "admin") {
            Send-Json $Response 403 @{ error = "Acesso restrito ao administrador." }
            continue
          }
          $list = @()
          foreach ($u in $db.users) {
            $pc = Get-LocalUserPlan $u
            $rc = @($db.recaps | Where-Object { $_.ownerEmail -eq $u.email }).Count
            $list += @{ email = $u.email; name = $u.name; role = $(if ($u.role) { $u.role } else { "user" }); plan = $pc.id; recapCount = $rc; createdAt = $u.createdAt }
          }
          Send-Json $Response 200 @{ users = $list }
          continue
        }

        if ($Path -eq "/api/admin/users" -and $Method -eq "POST") {
          $sess = Get-AuthenticatedUser $Request $db
          if ($null -eq $sess -or $sess.role -ne "admin") {
            Send-Json $Response 403 @{ error = "Acesso restrito ao administrador." }
            continue
          }
          $body = Read-JsonBody $Request
          $em = ([string]$body.email).Trim().ToLowerInvariant()
          $pl = ([string]$body.plan).Trim().ToLowerInvariant()
          if (-not $LocalPlans.ContainsKey($pl)) {
            Send-Json $Response 400 @{ error = "Plano inválido." }
            continue
          }
          $found = $false
          foreach ($u in $db.users) {
            if ($u.email -eq $em) {
              $u | Add-Member -NotePropertyName "plan" -NotePropertyValue $pl -Force
              $found = $true
              break
            }
          }
          if (-not $found) {
            Send-Json $Response 404 @{ error = "Usuário não encontrado." }
            continue
          }
          Save-Db $db
          Send-Json $Response 200 @{ ok = $true }
          continue
        }

        if ($Path -eq "/api/admin/stats" -and $Method -eq "GET") {
          $sess = Get-AuthenticatedUser $Request $db
          if ($null -eq $sess -or $sess.role -ne "admin") {
            Send-Json $Response 403 @{ error = "Acesso restrito ao administrador." }
            continue
          }
          Send-Json $Response 200 @{
            totalUsers  = @($db.users).Count
            totalRecaps = @($db.recaps).Count
            activeSessions = @($db.sessions | Where-Object { $_.expiresAt -gt $now }).Count
          }
          continue
        }

        if ($Path -eq "/api/share" -and $Method -eq "POST") {
          $sess = Get-AuthenticatedUser $Request $db
          if ($null -eq $sess) {
            Send-Json $Response 401 @{ error = "Não autenticado." }
            continue
          }
          $body = Read-JsonBody $Request
          $recapId = [string]$body.recapId
          $target = $null
          foreach ($r in $db.recaps) {
            if ($r.id -eq $recapId -and $r.ownerEmail -eq $sess.email) { $target = $r; break }
          }
          if ($null -eq $target) {
            Send-Json $Response 404 @{ error = "Recap não encontrado." }
            continue
          }
          if (-not $target.shareToken) {
            $tok = New-RandomHex 16
            $target | Add-Member -NotePropertyName "shareToken" -NotePropertyValue $tok -Force
            Save-Db $db
          }
          Send-Json $Response 200 @{ shareToken = $target.shareToken; sharePath = "/?r=$($target.shareToken)" }
          continue
        }

        if ($Path -eq "/api/share" -and $Method -eq "GET") {
          $tok = ([string]$Request.QueryString["token"]).Trim().ToLowerInvariant()
          if ($tok -notmatch '^[a-f0-9]{16,64}$') {
            Send-Json $Response 400 @{ error = "Link inválido." }
            continue
          }
          $found = $null
          foreach ($r in $db.recaps) {
            if ($r.shareToken -eq $tok) { $found = $r; break }
          }
          if ($null -eq $found) {
            Send-Json $Response 404 @{ error = "Recap não encontrado." }
            continue
          }
          $copy = ($found | ConvertTo-Json -Depth 12 | ConvertFrom-Json)
          $copy.PSObject.Properties.Remove("ownerEmail")
          $copy | Add-Member -NotePropertyName "isSharedView" -NotePropertyValue $true -Force
          Send-Json $Response 200 @{ recap = $copy }
          continue
        }

        if ($Path -eq "/api/share" -and $Method -eq "DELETE") {
          $sess = Get-AuthenticatedUser $Request $db
          if ($null -eq $sess) {
            Send-Json $Response 401 @{ error = "Não autenticado." }
            continue
          }
          $recapId = [string]$Request.QueryString["recapId"]
          foreach ($r in $db.recaps) {
            if ($r.id -eq $recapId -and $r.ownerEmail -eq $sess.email) {
              $r.PSObject.Properties.Remove("shareToken")
              Save-Db $db
              break
            }
          }
          Send-Json $Response 200 @{ ok = $true }
          continue
        }

        if ($Path -eq "/api/recaps" -and $Method -eq "GET") {
          $sess = Get-AuthenticatedUser $Request $db
          if ($null -eq $sess) {
            Send-Json $Response 401 @{ error = "Não autenticado." }
            continue
          }
          $mine = @($db.recaps | Where-Object { $_.ownerEmail -eq $sess.email } | Sort-Object -Property createdAt -Descending)
          Send-Json $Response 200 @{ recaps = $mine }
          continue
        }

        if ($Path -eq "/api/recaps" -and $Method -eq "POST") {
          $sess = Get-AuthenticatedUser $Request $db
          if ($null -eq $sess) {
            Send-Json $Response 401 @{ error = "Não autenticado." }
            continue
          }
          $recap = Read-JsonBody $Request
          if ($null -eq $recap) {
            Send-Json $Response 400 @{ error = "Dados inválidos." }
            continue
          }
          $planCfg = $sess.limits
          $photoCount = @($recap.photos).Count
          if ($null -ne $planCfg.maxPhotosPerRecap -and $photoCount -gt $planCfg.maxPhotosPerRecap) {
            Send-Json $Response 403 @{ error = "Seu plano $($planCfg.name) permite até $($planCfg.maxPhotosPerRecap) fotos por Recap."; code = "PLAN_PHOTO_LIMIT" }
            continue
          }
          if ($null -ne $planCfg.maxRecaps) {
            $existingCount = @($db.recaps | Where-Object { $_.ownerEmail -eq $sess.email -and $_.id -ne $recap.id }).Count
            if ($existingCount -ge $planCfg.maxRecaps) {
              Send-Json $Response 403 @{ error = "Você atingiu o limite de $($planCfg.maxRecaps) Recaps do plano $($planCfg.name)."; code = "PLAN_RECAP_LIMIT" }
              continue
            }
          }
          $recap | Add-Member -NotePropertyName "ownerEmail" -NotePropertyValue $sess.email -Force
          $db.recaps = @($db.recaps | Where-Object { $_.id -ne $recap.id }) + @($recap)
          Save-Db $db
          Send-Json $Response 201 @{ recap = $recap }
          continue
        }

        if ($Path -eq "/api/recaps" -and $Method -eq "DELETE") {
          $sess = Get-AuthenticatedUser $Request $db
          if ($null -eq $sess) {
            Send-Json $Response 401 @{ error = "Não autenticado." }
            continue
          }
          $id = $Request.QueryString["id"]
          $db.recaps = @($db.recaps | Where-Object { -not ($_.id -eq $id -and $_.ownerEmail -eq $sess.email) })
          Save-Db $db
          Send-Json $Response 200 @{ ok = $true }
          continue
        }

        Send-Json $Response 404 @{ error = "Rota não encontrada." }
      } catch {
        Send-Json $Response 500 @{ error = "Erro interno no servidor." }
      }
      continue
    }

    # ==================== STATIC FILES ====================
    $RelPath = $Path.TrimStart('/')
    if ([string]::IsNullOrWhiteSpace($RelPath)) { $RelPath = "index.html" }

    # Block direct access to database directory
    if ($RelPath -match '^data(/|\\|$)' -or $RelPath -eq 'serve.ps1') {
      $Response.StatusCode = 403
      $Response.Close()
      continue
    }

    $Candidate = [System.IO.Path]::GetFullPath((Join-Path $Root $RelPath))
    if (-not $Candidate.StartsWith($Root, [System.StringComparison]::OrdinalIgnoreCase)) {
      $Response.StatusCode = 403
      $Response.Close()
      continue
    }

    if (Test-Path $Candidate -PathType Leaf) {
      $Ext = [System.IO.Path]::GetExtension($Candidate).ToLowerInvariant()
      $Response.ContentType = if ($MimeTypes.ContainsKey($Ext)) { $MimeTypes[$Ext] } else { "application/octet-stream" }
      $Bytes = [System.IO.File]::ReadAllBytes($Candidate)
      $Response.ContentLength64 = $Bytes.Length
      $Response.OutputStream.Write($Bytes, 0, $Bytes.Length)
    } else {
      $Response.StatusCode = 404
      $Msg = [System.Text.Encoding]::UTF8.GetBytes("404 - Not Found")
      $Response.OutputStream.Write($Msg, 0, $Msg.Length)
    }
    $Response.Close()
  }
} finally {
  $Listener.Stop()
}
