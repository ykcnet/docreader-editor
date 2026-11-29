# Generates a 1024x1024 app icon source PNG for `tauri icon`.
# ASCII-only on purpose: Windows PowerShell 5.1 misreads UTF-8 .ps1 files without BOM.
param(
    [string]$OutPath = "M:\dev\projects\DocReader-Editor\src-tauri\app-icon.png"
)

Add-Type -AssemblyName System.Drawing

$size = 1024
$bmp = [System.Drawing.Bitmap]::new($size, $size)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g.Clear([System.Drawing.Color]::FromArgb(255, 20, 22, 26))

# rounded background
$bgPath = [System.Drawing.Drawing2D.GraphicsPath]::new()
$bgPath.AddArc(64, 64, 180, 180, 180, 90)
$bgPath.AddArc(780, 64, 180, 180, 270, 90)
$bgPath.AddArc(780, 780, 180, 180, 0, 90)
$bgPath.AddArc(64, 780, 180, 180, 90, 90)
$bgPath.CloseFigure()
$bgBrush = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(255, 32, 58, 112))
$g.FillPath($bgBrush, $bgPath)

# paper
$paperPath = [System.Drawing.Drawing2D.GraphicsPath]::new()
$paperPath.AddArc(300, 200, 40, 40, 180, 90)
$paperPath.AddArc(684, 200, 40, 40, 270, 90)
$paperPath.AddArc(684, 784, 40, 40, 0, 90)
$paperPath.AddArc(300, 784, 40, 40, 90, 90)
$paperPath.CloseFigure()
$paperBrush = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(255, 245, 247, 250))
$g.FillPath($paperBrush, $paperPath)

# text lines
$lineBrush = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(255, 130, 140, 155))
$g.FillRectangle($lineBrush, 360, 330, 304, 22)
$g.FillRectangle($lineBrush, 360, 400, 304, 22)
$g.FillRectangle($lineBrush, 360, 470, 210, 22)
$g.FillRectangle($lineBrush, 360, 610, 304, 22)
$g.FillRectangle($lineBrush, 360, 680, 160, 22)

# accent bookmark
$barBrush = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(255, 61, 220, 132))
$g.FillRectangle($barBrush, 300, 540, 424, 34)

$g.Dispose()
$bmp.Save($OutPath, [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
Write-Output "icon written: $OutPath"
