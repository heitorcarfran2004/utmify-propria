# Ajudante de tela do agente de acesso remoto (Windows, sem nada para instalar).
# Fica aberto lendo um comando JSON por linha na entrada e devolve uma linha JSON por comando.
#   {"c":"print","monitor":0,"largura":1280,"qualidade":55}  -> {"ok":true,"w":..,"h":..,"img":"<jpeg base64>"}
#   {"c":"clique","x":0.5,"y":0.5,"botao":"esq|dir","duplo":false,"monitor":0}
#   {"c":"rolar","delta":-3,"x":0.5,"y":0.5,"monitor":0}
#   {"c":"digitar","texto":"oi"}   {"c":"tecla","tecla":"enter|esc|tab|apagar|ctrl+c|alt+tab|win|..."}
#   {"c":"acordado","on":true}     {"c":"monitores"}
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing, System.Windows.Forms
Add-Type @"
using System; using System.Runtime.InteropServices;
public static class W {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint x, uint y, int d, UIntPtr e);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint f, UIntPtr e);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out PT p);
  [DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint f);
  public struct PT { public int X; public int Y; }
}
"@
[W]::SetProcessDPIAware() | Out-Null
$jpeg = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }

function Tela($i) {
  $s = [System.Windows.Forms.Screen]::AllScreens
  $prim = @($s | Where-Object { $_.Primary })[0]
  $ord = @($prim) + @($s | Where-Object { -not $_.Primary })
  if ($i -ge 0 -and $i -lt $ord.Count) { return $ord[$i].Bounds }
  return $prim.Bounds
}
function Ponto($cmd) {
  $b = Tela ([int]$cmd.monitor)
  $x = [int]($b.Left + [double]$cmd.x * $b.Width); $y = [int]($b.Top + [double]$cmd.y * $b.Height)
  [W]::SetCursorPos($x, $y) | Out-Null
}
function Teclas($t) {
  $m = @{ 'enter' = '{ENTER}'; 'esc' = '{ESC}'; 'tab' = '{TAB}'; 'apagar' = '{BACKSPACE}'; 'del' = '{DELETE}'; 'cima' = '{UP}'; 'baixo' = '{DOWN}';
    'esquerda' = '{LEFT}'; 'direita' = '{RIGHT}'; 'ctrl+c' = '^c'; 'ctrl+v' = '^v'; 'ctrl+a' = '^a'; 'ctrl+z' = '^z'; 'ctrl+s' = '^s'; 'ctrl+w' = '^w';
    'ctrl+t' = '^t'; 'ctrl+l' = '^l'; 'alt+tab' = '%{TAB}'; 'alt+f4' = '%{F4}'; 'f5' = '{F5}'; 'home' = '{HOME}'; 'end' = '{END}'; 'pgup' = '{PGUP}'; 'pgdn' = '{PGDN}' }
  if ($t -eq 'win') { [W]::keybd_event(0x5B, 0, 0, [UIntPtr]::Zero); [W]::keybd_event(0x5B, 0, 2, [UIntPtr]::Zero); return }
  if ($m.ContainsKey($t)) { [System.Windows.Forms.SendKeys]::SendWait($m[$t]); return }
  throw "tecla desconhecida: $t"
}

while ($true) {
  $linha = [Console]::In.ReadLine()
  if ($null -eq $linha) { break }
  if (-not $linha.Trim()) { continue }
  try {
    $c = $linha | ConvertFrom-Json
    $out = @{ ok = $true }
    switch ($c.c) {
      'print' {
        $b = Tela ([int]$c.monitor)
        $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
        $g = [System.Drawing.Graphics]::FromImage($bmp)
        $g.CopyFromScreen($b.Left, $b.Top, 0, 0, $bmp.Size)
        # cursor: bolinha vermelha onde o mouse esta
        $p = New-Object W+PT; [W]::GetCursorPos([ref]$p) | Out-Null
        $cx = $p.X - $b.Left; $cy = $p.Y - $b.Top
        if ($cx -ge 0 -and $cy -ge 0 -and $cx -lt $b.Width -and $cy -lt $b.Height) {
          $r = [Math]::Max(7, [int]($b.Width / 180))
          $g.FillEllipse((New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(170, 229, 38, 45))), $cx - $r, $cy - $r, 2 * $r, 2 * $r)
          $g.DrawEllipse((New-Object System.Drawing.Pen ([System.Drawing.Color]::White), 2), $cx - $r, $cy - $r, 2 * $r, 2 * $r)
        }
        $g.Dispose()
        $larg = [Math]::Min([int]$c.largura, $b.Width); if ($larg -le 0) { $larg = [Math]::Min(1280, $b.Width) }
        $alt = [int]($b.Height * $larg / $b.Width)
        $peq = New-Object System.Drawing.Bitmap $larg, $alt
        $g2 = [System.Drawing.Graphics]::FromImage($peq)
        $g2.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBilinear
        $g2.DrawImage($bmp, 0, 0, $larg, $alt); $g2.Dispose(); $bmp.Dispose()
        $ep = New-Object System.Drawing.Imaging.EncoderParameters 1
        $q = [int]$c.qualidade; if ($q -lt 20 -or $q -gt 95) { $q = 55 }
        $ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality), ([long]$q)
        $ms = New-Object System.IO.MemoryStream
        $peq.Save($ms, $jpeg, $ep); $peq.Dispose()
        $out.w = $b.Width; $out.h = $b.Height; $out.img = [Convert]::ToBase64String($ms.ToArray())
      }
      'clique' {
        Ponto $c
        if ($c.botao -eq 'dir') { $d = 0x8; $u = 0x10 } else { $d = 0x2; $u = 0x4 }
        $n = 1; if ($c.duplo) { $n = 2 }
        for ($k = 0; $k -lt $n; $k++) { [W]::mouse_event($d, 0, 0, 0, [UIntPtr]::Zero); [W]::mouse_event($u, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 60 }
      }
      'rolar' { if ($null -ne $c.x) { Ponto $c }; [W]::mouse_event(0x800, 0, 0, [int]$c.delta * 120, [UIntPtr]::Zero) }
      'digitar' {
        $t = [string]$c.texto -replace '([\+\^%~\(\)\{\}\[\]])', '{$1}'
        $t = $t -replace "`r?`n", '{ENTER}'
        [System.Windows.Forms.SendKeys]::SendWait($t)
      }
      'tecla' { Teclas ([string]$c.tecla) }
      'acordado' { if ($c.on) { [W]::SetThreadExecutionState(0x80000001) | Out-Null } else { [W]::SetThreadExecutionState(0x80000000) | Out-Null } }
      'monitores' { $s = [System.Windows.Forms.Screen]::AllScreens; $out.monitores = @(@($s | Where-Object { $_.Primary }) + @($s | Where-Object { -not $_.Primary }) | ForEach-Object { @{ nome = $_.DeviceName; principal = $_.Primary; w = $_.Bounds.Width; h = $_.Bounds.Height } }) }
      default { throw "comando desconhecido: $($c.c)" }
    }
  } catch {
    $out = @{ ok = $false; erro = $_.Exception.Message }
  }
  [Console]::Out.WriteLine(($out | ConvertTo-Json -Compress -Depth 4))
  [Console]::Out.Flush()
}
