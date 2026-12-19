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
    $req = @{ Method = $Method; Uri = "$($RoezanUrl.TrimEnd('/'))$Path"; Headers = @{ "x-api-key" = $plainKey; Accept = "application/json" } }
    if ($null -ne $Body) { $req.ContentType = "application/json"; $req.Body = $Body }
    Invoke-RestMethod @req
  }
}

Write-Host ""
Write-Host "Roezan PUPPY keyword webhook setup" -ForegroundColor Cyan
Write-Host "Webhook URL: $HookUrl"
Write-Host ""

# ---- Step 1: the signing secret --------------------------------------------
if ($UseExistingSecret) {
  $secret = Read-Host "Paste the ROEZAN_WEBHOOK_SECRET already in Netlify (input hidden)" -AsSecureString
  if ($secret.Length -lt 32) { throw "That secret is too short (expected 64 characters)." }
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
  [void](Read-Host "Press Enter after you have pasted and saved it in Netlify")
  Clear-ClipboardSafe
  Write-Host "Clipboard cleared. The secret is kept in this window until it closes, so you can copy other things now." -ForegroundColor Green
}

# ---- Step 2: prove the live site has the same secret ------------------------
Write-Host ""
Write-Host "STEP 2 of 3 - check the live site" -ForegroundColor Yellow
$ok = $false
while (-not $ok) {
  $answer = Read-Host "Press Enter once the Netlify deploy is Published (or type Q to stop)"
  if ($answer -match '^[Qq]') { Write-Host "Stopped. Nothing was created in Roezan."; exit 1 }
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
Write-Host "Copy your Roezan API key (Roezan: Settings > Profile > API Key)."
$key = Read-Host "Paste the Roezan API key (input hidden)" -AsSecureString
Clear-ClipboardSafe

$hooks = @(Invoke-Roezan $key "GET" "/api/integrations/hooks" $null)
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
$body = $null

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
