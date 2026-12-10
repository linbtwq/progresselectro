param(
    [Parameter(Mandatory)][string]$Module,
    [string]$OutputDirectory = (Join-Path $PSScriptRoot '../../android-app/dist/catalog-http-ready')
)

# переносим только проверенные изменения поиска; приёмку и прочие доработки не заменяем
$ErrorActionPreference = 'Stop'
$inputPath = (Resolve-Path -LiteralPath $Module).Path
$http = [IO.File]::ReadAllText($inputPath).TrimStart([char]0xFEFF).Replace("`r`n", "`n")
$updated = [IO.File]::ReadAllText((Join-Path $PSScriptRoot '../Module.bsl')).TrimStart([char]0xFEFF).Replace("`r`n", "`n")
$previousHashes = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'previous-hashes.json') -Raw | ConvertFrom-Json

function Source-Hash([string]$Source) {
    $algorithm = [Security.Cryptography.SHA256]::Create()
    try { return ([BitConverter]::ToString($algorithm.ComputeHash([Text.Encoding]::UTF8.GetBytes($Source.Trim())))).Replace('-', '').ToLowerInvariant() }
    finally { $algorithm.Dispose() }
}

foreach ($property in $previousHashes.PSObject.Properties) {
    $pattern = '(?m)^(?:Функция|Процедура)\s+' + [regex]::Escape($property.Name) + '\([\s\S]*?^Конец(?:Функции|Процедуры)'
    $old = [regex]::Matches($http, $pattern)
    $new = [regex]::Matches($updated, $pattern)
    if ($old.Count -ne 1 -or $new.Count -ne 1) { throw "Неоднозначная или отсутствующая функция: $($property.Name). Файл не создан." }
    $hash = Source-Hash $old[0].Value
    if ($hash -eq (Source-Hash $new[0].Value)) { continue }
    if ($hash -ne $property.Value) { throw "В функции $($property.Name) есть другие изменения. Нужно совместить их вручную. Файл не создан." }
    $http = $http.Substring(0, $old[0].Index) + $new[0].Value + $http.Substring($old[0].Index + $old[0].Length)
}

$destination = [IO.Path]::GetFullPath($OutputDirectory)
if ([IO.Path]::GetFullPath((Join-Path $destination 'HTTP-service.bsl')) -eq $inputPath) { throw 'Выбери отдельную папку: исходный модуль не перезаписывается.' }
[IO.Directory]::CreateDirectory($destination) | Out-Null
[IO.File]::WriteAllText((Join-Path $destination 'HTTP-service.bsl'), $http, [Text.UTF8Encoding]::new($true))
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'README.md') -Destination (Join-Path $destination 'README.md') -Force
Write-Output "Готово: $(Join-Path $destination 'HTTP-service.bsl')"
Write-Output 'Изменён только HTTP-модуль. Приёмка, статусы, формы и другие функции сохранены.'
