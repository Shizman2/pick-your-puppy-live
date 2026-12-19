<#
.SYNOPSIS
  One-time setup of the Roezan "message.receive" webhook for PUPPY keyword
  leads, with a signing secret shared by Netlify and Roezan.

.DESCRIPTION
  Run it in its own PowerShell window (not pasted line by line):
      powershell -ExecutionPolicy Bypass -File .\scripts\roezan-keyword-webhook-setup.ps1

  1. Makes a new random signing secret (or, with -UseExistingSecret, asks
     for the one already in Netlify, hidden). It is never shown, logged or
     written to disk: it lives only in this window's memory.
  2. Puts it on the clipboard once for you to paste into Netlify, then
     clears the clipboard. Because the script keeps it in memory, copying
     your Roezan API key afterwards can't lose it.
  3. Waits for the Netlify deploy and proves the live site has the same
     secret: it sends one signed test request that is NOT a keyword text,
     which the site acknowledges without touching the CRM.
  4. Asks for your Roezan API key (hidden) and creates the webhook, or
     updates the secret of the one that already exists for this URL (so
     there is never a duplicate subscription).
  Nothing here sends a text message.

  Order matters: Roezan marks a webhook "broken" (it then receives nothing)
  after repeated failures or a 404, so the webhook is only created after
  step 3 succeeds.
#>
param(
  [switch]$UseExistingSecret,
  [string]$SiteUrl = "https://thepuppyplugs.com",
  [string]$RoezanUrl = "https://app.roezan.com"
)

$ErrorActionPreference = "Stop"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$HookUrl = "$($SiteUrl.TrimEnd('/'))/api/webhooks/roezan"
$Marshal = [Runtime.InteropServices.Marshal]

function Use-Plain([Security.SecureString]$Secure, [scriptblock]$Action) {
  # Decrypts only for the duration of $Action, then wipes the unmanaged copy.
  $ptr = $Marshal::SecureStringToBSTR($Secure)
  try { & $Action ($Marshal::PtrToStringBSTR($ptr)) } finally { $Marshal::ZeroFreeBSTR($ptr) }
}

function Clear-ClipboardSafe {
  try { Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Clipboard]::Clear() }
  catch { Set-Clipboard -Value " " }
}

function Get-Signature([string]$Secret, [string]$Body) {
  $hmac = New-Object System.Security.Cryptography.HMACSHA256 (,[Text.Encoding]::UTF8.GetBytes($Secret))
  try { "sha256=" + (-join ($hmac.ComputeHash([Text.Encoding]::UTF8.GetBytes($Body)) | ForEach-Object { $_.ToString("x2") })) }
  finally { $hmac.Dispose() }
}

function Get-StatusCode($ErrorRecord) {
  $r = $ErrorRecord.Exception.Response
  if ($r) { return [int]$r.StatusCode }
  return 0
}

function Invoke-Roezan([Security.SecureString]$Key, [string]$Method, [string]$Path, $Body) {
  Use-Plain $Key {
    param($plainKey)
    $req = @{ Method = $Method; Uri = "$($RoezanUrl.TrimEnd('/'))$Path"; Headers = @{ "x-api-key" = $plainKey } }
    if ($null -ne $Body) { $req.ContentType = "application/json"; $req.Body = $Body }
    Invoke-RestMethod @req
  }
}

function Read-SecretInput([string]$Label, [scriptblock]$Validate) {
  # Windows PowerShell 5.1's hidden prompt (Read-Host -AsSecureString) does
  # not paste with Ctrl+V: it types an invisible control character instead,
  # which later breaks the request. So the value is read straight from the
  # clipboard (never shown) and the clipboard is cleared right away.
  while ($true) {
    Write-Host "Copy the $Label to the clipboard, then press Enter here."
    $a = Read-Host "(It is read from the clipboard, never shown, and the clipboard is cleared. M = type it instead, Q = stop)"
    if ($a -match '^[Qq]') { return $null }
    if ($a -match '^[Mm]') {
      $typed = Read-Host "Type it (input hidden; right-click pastes here, Ctrl+V does not)" -AsSecureString
      $plain = Use-Plain $typed { param($p) $p }
      $typed.Dispose()
    } else {
      $plain = Get-Clipboard -Raw
      Clear-ClipboardSafe
    }
    $plain = if ($plain) { $plain.Trim() } else { "" }
    $problem = $null
    if (-not $plain) { $problem = "Nothing was found on the clipboard." }
    elseif ($plain -match '[\x00-\x20\x7F]') { $problem = "It contains spaces or invisible control characters." }
    else { $problem = & $Validate $plain }
    if ($problem) {
      $plain = $null
      Write-Host "$problem Nothing was sent. Try again." -ForegroundColor Red
      continue
    }
    $secure = New-Object Security.SecureString
    foreach ($ch in $plain.ToCharArray()) { $secure.AppendChar($ch) }
    $plain = $null
    $secure.MakeReadOnly()
    return $secure
  }
}

function Get-RoezanError($ErrorRecord) {
  $code = Get-StatusCode $ErrorRecord
  switch ($code) {
    401 { return "Roezan rejected the API key (401). Check you copied the whole key." }
    403 { return "This API key isn't allowed to manage webhooks (403)." }
    0 { return "Couldn't reach Roezan: $($ErrorRecord.Exception.Message)" }
    default {
      $detail = "$($ErrorRecord.ErrorDetails.Message)"
      if ($detail.Length -gt 200) { $detail = $detail.Substring(0, 200) }
      return "Roezan answered $code. $detail"
    }
  }
}

Write-Host ""
Write-Host "Roezan PUPPY keyword webhook setup" -ForegroundColor Cyan
Write-Host "Webhook URL: $HookUrl"
Write-Host ""

# ---- Step 1: the signing secret --------------------------------------------
if ($UseExistingSecret) {
  Write-Host "STEP 1 of 3 - the existing secret" -ForegroundColor Yellow
  $secret = Read-SecretInput "ROEZAN_WEBHOOK_SECRET value that is in Netlify" {
    param($v)
    if ($v -notmatch '^[0-9a-fA-F]{64}$') { "That doesn't look like the secret this script makes (64 characters, 0-9 and a-f)." }
  }
  if (-not $secret) { Write-Host "Stopped. Nothing was changed."; exit 1 }
  Write-Host "Secret read. Step 2 checks that it matches the live site before anything is created in Roezan." -ForegroundColor Green
} else {
  $bytes = New-Object byte[] 32
  $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
  try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
  $secret = New-Object Security.SecureString
  foreach ($b in $bytes) { foreach ($c in $b.ToString("x2").ToCharArray()) { $secret.AppendChar($c) } }
  [Array]::Clear($bytes, 0, $bytes.Length)
  $secret.MakeReadOnly()

  Write-Host "STEP 1 of 3 - Netlify" -ForegroundColor Yellow
  Use-Plain $secret { param($p) Set-Clipboard -Value $p }
  Write-Host "A new secret is on your clipboard (it is not shown here)."
  Write-Host "In Netlify: Site configuration > Environment variables > Add a variable"
  Write-Host "  Key:   ROEZAN_WEBHOOK_SECRET"
  Write-Host "  Value: paste (Ctrl+V), tick 'Contains secret values', and save."
  Write-Host "Then: Deploys > Trigger deploy > Deploy site."
  while ((Read-Host "Press Enter after you have pasted and saved it in Netlify (or type C to copy it again)") -match '^[Cc]') {
    Use-Plain $secret { param($p) Set-Clipboard -Value $p }
    Write-Host "Copied to the clipboard again."
  }
  Clear-ClipboardSafe
  Write-Host "Clipboard cleared. The secret is kept in this window until it closes, so you can copy other things now." -ForegroundColor Green
}

# ---- Step 2: prove the live site has the same secret ------------------------
Write-Host ""
Write-Host "STEP 2 of 3 - check the live site" -ForegroundColor Yellow
$ok = $false
while (-not $ok) {
  $answer = Read-Host "Press Enter once the Netlify deploy is Published (C = copy the secret again, Q = stop)"
  if ($answer -match '^[Qq]') { Write-Host "Stopped. Nothing was created in Roezan."; exit 1 }
  if ($answer -match '^[Cc]') {
    Use-Plain $secret { param($p) Set-Clipboard -Value $p }
    [void](Read-Host "Copied. Paste it into Netlify (ROEZAN_WEBHOOK_SECRET), save, redeploy, then press Enter here")
    Clear-ClipboardSafe
    Write-Host "Clipboard cleared."
    continue
  }
  # A signed request that is deliberately NOT a keyword text: the site checks
  # the signature and acknowledges it without touching the CRM.
  $body = '{"event":"message.receive","content":"setup check (not a keyword)","from":null,"received":"' + (Get-Date).ToUniversalTime().ToString("o") + '"}'
  $sig = Use-Plain $secret { param($p) Get-Signature $p $body }
  try {
    $r = Invoke-RestMethod -Method Post -Uri $HookUrl -ContentType "application/json" -Body $body -Headers @{ "X-Roezan-Signature" = $sig }
    if ($r.ignored -eq "not_keyword") { $ok = $true; Write-Host "The live site accepted the signature: Netlify has the same secret." -ForegroundColor Green }
    else { Write-Host "Unexpected answer from the site; try again in a minute." }
  } catch {
    switch (Get-StatusCode $_) {
      401 { Write-Host "The site rejected the signature: the deploy isn't finished yet, or Netlify has a different value. Check ROEZAN_WEBHOOK_SECRET and redeploy." -ForegroundColor Red }
      503 { Write-Host "The site has no ROEZAN_WEBHOOK_SECRET yet: save it in Netlify and trigger a deploy." -ForegroundColor Red }
      404 { Write-Host "The webhook isn't deployed yet: push and publish the code first." -ForegroundColor Red }
      default { Write-Host "Couldn't reach the site ($($_.Exception.Message)). Try again." -ForegroundColor Red }
    }
  }
}

# ---- Step 3: create (or update) the Roezan webhook --------------------------
Write-Host ""
Write-Host "STEP 3 of 3 - Roezan" -ForegroundColor Yellow
$result = $null
while ($null -eq $result) {
  $key = Read-SecretInput "Roezan API key (Roezan: Settings > Profile > API Key)" {
    param($v)
    if ($v.Length -lt 16) { "That doesn't look like a Roezan API key." }
  }
  if (-not $key) { Write-Host "Stopped. Nothing was created in Roezan."; exit 1 }
  try {
    # Windows PowerShell 5.1 returns a JSON array as ONE object; ForEach-Object expands it into the individual webhooks.
    $hooks = @(Invoke-Roezan $key "GET" "/api/integrations/hooks" $null | ForEach-Object { $_ })
    $existing = @($hooks | Where-Object { $_.event -eq "message.receive" -and (($_.target_url, $_.hookUrl) -contains $HookUrl) })
    if ($existing.Count -gt 0) {
      $h = $existing[0]
      Write-Host "A message.receive webhook for this URL already exists (id $($h.id))."
      $answer = Read-Host "Set its signing secret to this one? (Y/N)"
      if ($answer -notmatch '^[Yy]') { Write-Host "No changes made."; exit 0 }
      $body = Use-Plain $secret { param($p) @{ signingSecret = $p } | ConvertTo-Json -Compress }
      $result = Invoke-Roezan $key "PATCH" "/api/integrations/hooks/$($h.id)" $body
    } else {
      $body = Use-Plain $secret { param($p) @{ event = "message.receive"; hookUrl = $HookUrl; name = "Puppy Plugs CRM - PUPPY keyword leads"; signingSecret = $p } | ConvertTo-Json -Compress }
      $result = Invoke-Roezan $key "POST" "/api/integrations/hooks" $body
    }
  } catch {
    Write-Host (Get-RoezanError $_) -ForegroundColor Red
    Write-Host "Nothing was saved in Roezan. The signing secret is still in this window, so you can try the key again." -ForegroundColor Yellow
    $key.Dispose()
    $result = $null
  } finally {
    $body = $null
  }
}

# Roezan never returns the secret; show only what confirms the setup.
$out = if ($result.PSObject.Properties.Name -contains "id") { $result } elseif ($result.data) { $result.data } else { $result }
Write-Host ""
Write-Host "Done." -ForegroundColor Green
Write-Host ("  id:               {0}" -f $out.id)
Write-Host ("  event:            {0}" -f $out.event)
Write-Host ("  url:              {0}" -f ($(if ($out.target_url) { $out.target_url } else { $out.hookUrl })))
Write-Host ("  signingSecretSet: {0}" -f $out.metadata.signingSecretSet)
Write-Host ("  broken:           {0}" -f $out.broken)
Write-Host ""
Write-Host "Test it: text PUPPY to your Roezan number from your phone."

$secret.Dispose(); $key.Dispose()
Remove-Variable secret, key -ErrorAction SilentlyContinue
