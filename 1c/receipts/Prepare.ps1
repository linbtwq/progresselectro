param(
    [Parameter(Mandatory)][string]$Archive,
    [string]$OutputDirectory = (Join-Path $PSScriptRoot '../../android-app/dist/receipt-http-ready')
)

# готовим только HTTP-модуль из выгрузки; с самой базой скрипт не соединяется
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
if ([type]::GetType('System.Text.CodePagesEncodingProvider')) {
    [Text.Encoding]::RegisterProvider([Text.CodePagesEncodingProvider]::Instance)
}
$archivePath = (Resolve-Path -LiteralPath $Archive).Path
$utf8 = [Text.UTF8Encoding]::new($false, $true)

function Normalize-Source([string]$Source) {
    return $Source.TrimStart([char]0xFEFF).Replace("`r`n", "`n")
}
function Source-Hash([string]$Source) {
    $algorithm = [Security.Cryptography.SHA256]::Create()
    try { return ([BitConverter]::ToString($algorithm.ComputeHash($utf8.GetBytes((Normalize-Source $Source))))).Replace('-', '').ToLowerInvariant() }
    finally { $algorithm.Dispose() }
}
function Read-Entry($Zip, [string]$Name, [switch]$Binary) {
    $entry = $Zip.Entries | Where-Object { $_.FullName.Replace('\', '/') -eq $Name } | Select-Object -First 1
    if (!$entry) { throw "В архиве не найдено: $Name" }
    $stream = $entry.Open()
    try {
        $memory = [IO.MemoryStream]::new()
        try { $stream.CopyTo($memory); $bytes = $memory.ToArray() }
        finally { $memory.Dispose() }
    } finally { $stream.Dispose() }
    if ($Binary) { return ,$bytes }
    return Normalize-Source ($utf8.GetString($bytes))
}
function Get-Handler([string]$Source, [string]$Name, [string]$Kind='Функция') {
    $end = if ($Kind -eq 'Функция') { 'КонецФункции' } else { 'КонецПроцедуры' }
    $pattern = '(?ms)^' + $Kind + '\s+' + [regex]::Escape($Name) + '\([^\n]*\n.*?^' + $end + '\b'
    $matches = [regex]::Matches($Source, $pattern)
    if ($matches.Count -ne 1) { throw "В модуле должен быть один обработчик $Name. Ничего не заменено." }
    return $matches[0]
}
$zip = [IO.Compression.ZipFile]::OpenRead($archivePath)
if (!$zip.GetEntry('база/Documents/ПопередняПриходнаяНакладная.xml')) {
    $zip.Dispose()
    $zip = [IO.Compression.ZipFile]::Open($archivePath, [IO.Compression.ZipArchiveMode]::Read, [Text.Encoding]::GetEncoding(866))
}
try {
    [xml]$metadata = Read-Entry $zip 'база/Documents/ПопередняПриходнаяНакладная.xml'
    $attributes = $metadata.SelectNodes('//*[local-name()="Document"]/*[local-name()="ChildObjects"]/*[local-name()="Attribute"]/*[local-name()="Properties"]')
    $flag = @($attributes | Where-Object { $_.Name -eq 'Принят' })
    $flagType = if ($flag.Count -eq 1) { $flag[0].SelectSingleNode('*[local-name()="Type"]') } else { $null }
    if (!$flagType -or $flagType.InnerText.Trim() -ne 'xs:boolean') { throw 'В этой выгрузке нет булева реквизита Принят. Ничего не заменено.' }
    $http = Read-Entry $zip 'база/HTTPServices/progresselectrosite/Ext/Module.bsl'
} finally { $zip.Dispose() }

$template = Normalize-Source ([IO.File]::ReadAllText((Join-Path $PSScriptRoot 'quantity-template.bsl')))
# учитываем также 0.7.36 и вручную сверенный вариант пользователя; неизвестные правки по-прежнему не затираем
$knownHashes = @{
    'ПриемкаСписок' = @('ffaf7d39d450436fe222e228f129c84f7a7b5dfdcda6442b97a65964afa035ba', 'a2dca271744b225805b1e3fcf2363299da5e17867066cbe93bfa06e0185f6434', 'f1a17ee89daf254c1cb9c1345e8f652ccaf87e374f700097439cad0c6b1cbe03', '21f0b898c9376c07721e499fce4b991e439a41b94079124aa0e5774ad7220feb')
    'ПриемкаДанные' = @('b819d07a853910ca4b658b30ab4d8013f772533b019fd51809060ebf103383b6', '9e541d47e9d4afb535a2cede29e54f114ef15d54bd1a532ec5559f087454f51e', 'c1c2322db5dc294e0205b6df3c37251952b4c0ea1af9cbd0156e312fed115007', 'bce60bc4f2e927c71f158e68c0aeb2e43d9757d108bb0a9e35b0af82dab99798', '7ff553fc04ddcd7587d94c6dd1a039bb9ca6392af55d26dda6d5044c945efd2a')
    'ПриемкаСохранить' = @('c25dcb0057f70a7173a1606a9272c375375367b6e704cdfc9ad6a9ee910a852b', 'dd46cb2e45b2e7630e7247950d1cd15f7fa418e0d0f1e077db85081d969aa09b', '085d782cb052c103cb838ee0358e3dbca48083ff6db9e5b6261b3f99fb1cc37a')
}
$quantityHashes = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'previous-quantity-hashes.json') -Raw | ConvertFrom-Json
foreach ($property in $quantityHashes.PSObject.Properties) {
    $knownHashes[$property.Name] = @($knownHashes[$property.Name]) + @($property.Value | ForEach-Object { $_.before; $_.after })
}
foreach ($name in $knownHashes.Keys) {
    if ($http -notmatch ('(?m)^Функция\s+' + [regex]::Escape($name) + '\(')) {
        if ($name -eq 'ЗаписатьШтрихкодТовара') { continue }
        if ($name -eq 'ПриемкаВерсия') {
            $http = $http.TrimEnd() + "`n`n" + (Get-Handler $template $name).Value + "`n"
            continue
        }
    }
    $old = Get-Handler $http $name
    $new = (Get-Handler $template $name).Value
    $hash = Source-Hash $old.Value
    if ($hash -notin $knownHashes[$name] -and $hash -ne (Source-Hash $new)) { throw "В обработчике $name есть другие изменения. Скрипт остановлен, чтобы их не затереть." }
    $http = $http.Remove($old.Index, $old.Length).Insert($old.Index, $new)
}

foreach ($name in @('ПЭЭтоСтатусПриемки', 'ПЭСтатусПриемки')) {
    $new = (Get-Handler $template $name).Value
    if ($http -match ('(?m)^Функция\s+' + [regex]::Escape($name) + '\(')) {
        $existing = Get-Handler $http $name
        if ((Source-Hash $existing.Value) -ne (Source-Hash $new)) { throw "В функции $name есть другие изменения. Нужна сверка перед заменой." }
    } else { $http = $http.TrimEnd() + "`n`n" + $new + "`n" }
}

# записываем результат только после всех проверок
$destination = [IO.Path]::GetFullPath($OutputDirectory)
[IO.Directory]::CreateDirectory($destination) | Out-Null
$outputEncoding = [Text.UTF8Encoding]::new($true)
[IO.File]::WriteAllText((Join-Path $destination 'HTTP-service.bsl'), $http, $outputEncoding)
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'README.md') -Destination (Join-Path $destination 'README.md') -Force
Write-Output "Готово: $destination"
Write-Output 'Подготовлен только HTTP-service.bsl. Другие функции HTTP-модуля сохранены. Формы и общие модули не изменяются.'
