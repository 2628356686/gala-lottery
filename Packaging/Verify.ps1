param([string]$GenerateFor)
$ErrorActionPreference = 'Stop'
try {
    $generate = $PSBoundParameters.ContainsKey('GenerateFor')
    $root = if ($generate) { (Get-Item -LiteralPath $GenerateFor).FullName } else { $PSScriptRoot }
    $root = $root.TrimEnd('\')
    $manifest = Join-Path $root 'MD5.txt'
    if ($generate) {
        foreach ($name in 'LotteryTest.exe','LotteryTest.dll','Web\core.js','Web\app.js') {
            if (!(Test-Path -LiteralPath (Join-Path $root $name) -PathType Leaf)) { throw "缺少 $name，无法生成校验清单。" }
        }
        foreach ($name in 'Verify.ps1','验证程序.bat') {
            Copy-Item -LiteralPath (Join-Path $PSScriptRoot $name) -Destination $root -Force
        }
    } elseif (!(Test-Path -LiteralPath $manifest -PathType Leaf)) {
        throw '缺少 MD5.txt，请从原始发布包获取校验清单。'
    }
    Write-Host '正在计算程序文件的 MD5 和 SHA-256……'
    $files = foreach ($item in Get-ChildItem -LiteralPath $root -Force) {
        if ($item.Name -in 'Data','MD5.txt','桌面程序源码.zip') { continue }
        if ($item.PSIsContainer) { Get-ChildItem -LiteralPath $item.FullName -File -Recurse -Force }
        else { $item }
    }
    $rows = foreach ($file in $files) {
        $path = $file.FullName.Substring($root.Length + 1)
        $stream = $file.OpenRead()
        try {
            $md5 = (Get-FileHash -InputStream $stream -Algorithm MD5).Hash
            $stream.Position = 0
            $sha = (Get-FileHash -InputStream $stream -Algorithm SHA256).Hash
        } finally { $stream.Dispose() }
        if ($path -in 'LotteryTest.exe','LotteryTest.dll') { Write-Host "$path MD5  $md5" }
        "$md5  $sha  $path"
    }
    [string[]]$lines = $rows
    [Array]::Sort($lines, [StringComparer]::Ordinal)
    if ($generate) {
        [IO.File]::WriteAllLines($manifest, (@('MD5  SHA256  文件相对路径') + $lines), [Text.Encoding]::UTF8)
        Write-Host "已生成 $manifest"
    } else {
        $saved = [IO.File]::ReadAllLines($manifest)
        if ($saved.Length -lt 2 -or $saved[0] -cne 'MD5  SHA256  文件相对路径') { throw '清单格式错误。' }
        $diff = Compare-Object -ReferenceObject $saved[1..($saved.Length-1)] -DifferenceObject $lines -CaseSensitive
        if ($diff) {
            foreach ($entry in $diff) {
                $label = if ($entry.SideIndicator -eq '<=') { '缺少或已更改' } else { '新增或已更改' }
                Write-Host "$label  $($entry.InputObject -replace '^[0-9A-F]{32}  [0-9A-F]{64}  ','')" -ForegroundColor Yellow
            }
            throw '文件与发布清单不一致。'
        }
        Write-Host "验证通过，共 $($lines.Length) 个文件与发布清单一致。" -ForegroundColor Green
    }
    Write-Host "清单 MD5     $((Get-FileHash -LiteralPath $manifest -Algorithm MD5).Hash)"
    Write-Host "清单 SHA-256 $((Get-FileHash -LiteralPath $manifest -Algorithm SHA256).Hash)"
    exit 0
} catch {
    Write-Host "校验失败  $($_.Exception.Message)" -ForegroundColor Red
    exit 1
}
