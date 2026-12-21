[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$projectRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
Push-Location $projectRoot
try {
    if (-not (Test-Path -LiteralPath 'node_modules/.bin/tauri.cmd')) {
        throw 'Dependencies are missing. Run npm install first.'
    }
    # Default Tauri build is Release; no installer tools or Debug output needed.
    & npm.cmd run tauri -- build --no-bundle --ci
    if ($LASTEXITCODE -ne 0) { throw 'Release build failed; the previous ZIP has not been changed.' }

    $targetRoot = if ($env:CARGO_TARGET_DIR) { [System.IO.Path]::GetFullPath($env:CARGO_TARGET_DIR) } else { Join-Path $projectRoot 'src-tauri/target' }
    $executable = Join-Path $targetRoot 'release/poehub.exe'
    $resources = Join-Path $projectRoot 'src-tauri/resources'
    foreach ($required in @($executable, (Join-Path $resources 'poe1/manifest.xml'), (Join-Path $resources 'poe2/manifest.xml'), (Join-Path $resources 'locale/poe2/aliases.json'))) {
        if (-not (Test-Path -LiteralPath $required -PathType Leaf)) { throw "Missing package resource: $required" }
    }
    $reader = [System.IO.BinaryReader]::new([System.IO.File]::OpenRead($executable))
    try {
        if ($reader.ReadUInt16() -ne 0x5A4D) { throw 'Invalid application executable.' }
        $reader.BaseStream.Position = 0x3C
        $offset = $reader.ReadUInt32()
        $reader.BaseStream.Position = $offset
        if ($reader.ReadUInt32() -ne 0x4550) { throw 'Invalid PE executable.' }
        $architecture = switch ($reader.ReadUInt16()) {
            0x8664 { 'x64' }
            0xAA64 { 'arm64' }
            default { throw 'Unsupported Windows executable architecture.' }
        }
    } finally { $reader.Dispose() }

    $version = (Get-Content -LiteralPath 'src-tauri/tauri.conf.json' -Raw | ConvertFrom-Json).version
    if ($version -notmatch '^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$') { throw 'Invalid application version.' }
    $outputDirectory = Join-Path $projectRoot 'artifacts'
    New-Item -ItemType Directory -Path $outputDirectory -Force | Out-Null
    $destination = Join-Path $outputDirectory "poeHub-$version-win-$architecture-portable.zip"
    Add-Type -AssemblyName System.IO.Compression
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $stream = [System.IO.File]::Open($destination, [System.IO.FileMode]::Create, [System.IO.FileAccess]::Write)
    $archive = [System.IO.Compression.ZipArchive]::new($stream, [System.IO.Compression.ZipArchiveMode]::Create, $false)
    try {
        [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $executable, 'poeHub.exe', [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
        foreach ($file in Get-ChildItem -LiteralPath $resources -Recurse -File) {
            $relative = $file.FullName.Substring($resources.Length).TrimStart([char[]]'\/').Replace('\', '/')
            [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $file.FullName, "pob/$relative", [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
        }
        foreach ($dll in Get-ChildItem -LiteralPath (Split-Path $executable) -Filter '*.dll' -File) {
            [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $dll.FullName, $dll.Name, [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
        }
        $readme = $archive.CreateEntry('README.txt')
        $writer = [System.IO.StreamWriter]::new($readme.Open(), [System.Text.UTF8Encoding]::new($false))
        try { $writer.Write("poeHub $version - Windows $architecture Release portable`r`n`r`nExtract the entire ZIP, then double-click poeHub.exe.`r`nKeep the pob folder next to poeHub.exe.`r`nRequires Microsoft Edge WebView2 Runtime (usually included with Windows 10/11).`r`nNo account credentials or local builds are included.`r`n") } finally { $writer.Dispose() }
    } finally { $archive.Dispose(); $stream.Dispose() }
    $algorithm = [System.Security.Cryptography.SHA256]::Create()
    $hashStream = [System.IO.File]::OpenRead($destination)
    try { $hash = [System.BitConverter]::ToString($algorithm.ComputeHash($hashStream)).Replace('-', '').ToLowerInvariant() }
    finally { $hashStream.Dispose(); $algorithm.Dispose() }
    [System.IO.File]::WriteAllText($destination + '.sha256', $hash + '  ' + [System.IO.Path]::GetFileName($destination), [System.Text.Encoding]::ASCII)
    Write-Output "Portable Release ZIP: $destination"
    Write-Output ("Size: {0:N1} MiB" -f ((Get-Item -LiteralPath $destination).Length / 1MB))
} finally { Pop-Location }
