[CmdletBinding(SupportsShouldProcess = $true)]
param()
$ErrorActionPreference = 'Stop'
$projectRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$projectPrefix = $projectRoot.TrimEnd('\') + '\'
# Known obsolete textures and reproducible development output only.
# Published packages, current runtime assets and user data stay intact.
$generatedPaths = @(
    'public/theme',
    'src-tauri/target/debug',
    'src-tauri/target/release/bundle',
    'src-tauri/target/release/nsis',
    'src-tauri/gen',
    '.pob-downloads',
    '.tools',
    'logs',
    'dist',
    'scripts/__pycache__',
    'artifacts/pob-inspection.html',
    'artifacts/pob-inspection.xml'
)
foreach ($relative in $generatedPaths) {
    $target = [System.IO.Path]::GetFullPath((Join-Path $projectRoot $relative))
    if (-not $target.StartsWith($projectPrefix, [System.StringComparison]::OrdinalIgnoreCase)) {
        throw "Refusing to clean a path outside the project: $target"
    }
    if (Test-Path -LiteralPath $target) {
        $entry = Get-Item -LiteralPath $target -Force
        if ($entry.Attributes -band [System.IO.FileAttributes]::ReparsePoint) {
            throw "Refusing to recursively clean a linked directory: $target"
        }
        if ($PSCmdlet.ShouldProcess($target, 'Delete obsolete or generated project files')) {
            if ($entry.PSIsContainer) {
                Remove-Item -LiteralPath $target -Recurse -Force
            } else {
                Remove-Item -LiteralPath $target -Force
            }
            Write-Output "Cleaned $relative"
        }
    }
}
