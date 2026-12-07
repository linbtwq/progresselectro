param(
    [Parameter(Mandatory)][string]$Archive,
    [string]$OutputDirectory = (Join-Path $PSScriptRoot '../../android-app/dist/receipt-restore-ready')
)

# готовим два текста модулей из выгрузки; с самой базой этот скрипт не соединяется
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
function Read-FormModule([byte[]]$Bytes) {
    # модуль этой обычной формы хранится одним незапакованным блоком UTF-8
    $marker = $utf8.GetBytes(([char]0xFEFF).ToString() + 'Перем ')
    $offset = -1
    for ($index=0; $index -le $Bytes.Length-$marker.Length; $index++) {
        if ($Bytes[$index] -ne $marker[0]) { continue }
        $same = $true
        for ($part=1; $part -lt $marker.Length; $part++) { if ($Bytes[$index+$part] -ne $marker[$part]) { $same=$false; break } }
        if ($same) { if ($offset -ge 0) { throw 'В форме найдено несколько модулей. Нужна ручная сверка.' }; $offset=$index }
    }
    if ($offset -lt 80) { throw 'Модуль обычной формы не найден. Ничего не заменено.' }
    $header = [Text.Encoding]::ASCII.GetString($Bytes, $offset-80, 80)
    $block = [regex]::Match($header, '(?i)\r\n([0-9a-f]{8}) ([0-9a-f]{8}) 7fffffff \r\n$')
    if (!$block.Success -or $block.Groups[1].Value -ne $block.Groups[2].Value) { throw 'Другая структура формы. Нужна ручная сверка.' }
    $length = [Convert]::ToInt32($block.Groups[1].Value, 16)
    if ($offset+$length -gt $Bytes.Length) { throw 'Повреждённый блок модуля формы.' }
    return Normalize-Source ($utf8.GetString($Bytes, $offset, $length))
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
    $form = Read-FormModule (Read-Entry $zip 'база/Documents/ПопередняПриходнаяНакладная/Forms/ФормаСписка/Ext/Form.bin' -Binary)
} finally { $zip.Dispose() }

$template = Normalize-Source ([IO.File]::ReadAllText((Join-Path $PSScriptRoot '../Module.bsl')))
$knownHashes = @{
    'ПриемкаСписок' = 'ffaf7d39d450436fe222e228f129c84f7a7b5dfdcda6442b97a65964afa035ba'
    'ПриемкаДанные' = 'b819d07a853910ca4b658b30ab4d8013f772533b019fd51809060ebf103383b6'
    'ПриемкаСохранить' = 'c25dcb0057f70a7173a1606a9272c375375367b6e704cdfc9ad6a9ee910a852b'
}
foreach ($name in $knownHashes.Keys) {
    $old = Get-Handler $http $name
    $new = (Get-Handler $template $name).Value
    $hash = Source-Hash $old.Value
    if ($hash -ne $knownHashes[$name] -and $hash -ne (Source-Hash $new)) { throw "В обработчике $name есть другие изменения. Скрипт остановлен, чтобы их не затереть." }
    $http = $http.Remove($old.Index, $old.Length).Insert($old.Index, $new)
}

$additions = Normalize-Source ([IO.File]::ReadAllText((Join-Path $PSScriptRoot 'FormAdditions.bsl')))
if ($form -match 'Процедура ПЭНастроитьПриемку\(') { throw 'В форме уже есть дополнение приёмки. Нужна сверка текущего модуля.' }
foreach ($item in @(@('ПриОткрытии', '    ПЭНастроитьПриемку();'), @('СписокПриВыводеСтроки', '    ПЭПодсветитьПриемку(ОформлениеСтроки, ДанныеСтроки);'))) {
    $handler = Get-Handler $form $item[0] 'Процедура'
    $replacement = $handler.Value.Substring(0, $handler.Value.Length-'КонецПроцедуры'.Length) + $item[1] + "`nКонецПроцедуры"
    $form = $form.Remove($handler.Index, $handler.Length).Insert($handler.Index, $replacement)
}
$form = $form.TrimEnd() + "`n`n" + $additions + "`n"

# записываем результат только после всех проверок
$destination = [IO.Path]::GetFullPath($OutputDirectory)
[IO.Directory]::CreateDirectory($destination) | Out-Null
$outputEncoding = [Text.UTF8Encoding]::new($true)
[IO.File]::WriteAllText((Join-Path $destination 'HTTP-service.bsl'), $http, $outputEncoding)
[IO.File]::WriteAllText((Join-Path $destination 'Receipt-list-form.bsl'), $form, $outputEncoding)
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'README.md') -Destination (Join-Path $destination 'README.md') -Force
Write-Output "Готово: $destination"
Write-Output 'Сохранены все прочие функции HTTP-модуля и существующие обработчики формы.'
