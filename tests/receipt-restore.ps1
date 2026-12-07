$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$repo = Split-Path -Parent $PSScriptRoot
$work = Join-Path $repo ('android-app/dist/restore-test-' + [guid]::NewGuid().ToString('N'))
[IO.Directory]::CreateDirectory($work) | Out-Null
$encoding = [Text.UTF8Encoding]::new($false)
$baseline = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'fixtures/receipt-handlers-before.bsl'))
$custom = "`nФункция ФункцияШефа() Экспорт`n    Возврат Истина;`nКонецФункции`n"
$metadata = '<MetaDataObject><Document><ChildObjects><Attribute><Properties><Name>Принят</Name><Type>xs:boolean</Type></Properties></Attribute></ChildObjects></Document></MetaDataObject>'

function Write-Fixture([string]$Path, [string]$Http, [string]$MetadataText=$metadata) {
    $zip = [IO.Compression.ZipFile]::Open($Path, [IO.Compression.ZipArchiveMode]::Create)
    try {
        $entries = @{
            'база/Documents/ПопередняПриходнаяНакладная.xml' = $encoding.GetBytes($MetadataText)
            'база/HTTPServices/progresselectrosite/Ext/Module.bsl' = $encoding.GetBytes($Http)
        }
        foreach ($pair in $entries.GetEnumerator()) {
            $stream = $zip.CreateEntry($pair.Key).Open()
            try { $stream.Write($pair.Value, 0, $pair.Value.Length) } finally { $stream.Dispose() }
        }
    } finally { $zip.Dispose() }
}
function Assert-True([bool]$Condition, [string]$Message) { if (!$Condition) { throw $Message } }

$archive = Join-Path $work 'fixture.zip'
Write-Fixture $archive ($baseline + $custom)
$before = (Get-FileHash -LiteralPath $archive).Hash
$output = Join-Path $work 'ready'
& (Join-Path $repo '1c/receipts/Prepare.ps1') -Archive $archive -OutputDirectory $output | Out-Null
$http = [IO.File]::ReadAllText((Join-Path $output 'HTTP-service.bsl')).TrimStart([char]0xFEFF)
Assert-True ($http.Contains($custom)) 'An unrelated custom function must survive unchanged'
Assert-True ($http.Contains('Объект.Принят = Данные.complete;')) 'Acceptance flag update missing'
Assert-True (!(Test-Path -LiteralPath (Join-Path $output 'Receipt-list-form.bsl'))) 'No form module may be produced'
Assert-True ((@(Get-ChildItem -LiteralPath $output -Filter '*.bsl')).Count -eq 1) 'Only the HTTP module may be produced'
Assert-True ($http.Contains('Функция ПЭСтатусПриемки()')) 'The status helper must be part of the HTTP module'
Assert-True ((Get-FileHash -LiteralPath $archive).Hash -eq $before) 'Original export must not change'

$repeat = Join-Path $work 'repeat.zip'
Write-Fixture $repeat $http
& (Join-Path $repo '1c/receipts/Prepare.ps1') -Archive $repeat -OutputDirectory (Join-Path $work 'repeat') | Out-Null
$repeated = [IO.File]::ReadAllText((Join-Path $work 'repeat/HTTP-service.bsl')).TrimStart([char]0xFEFF)
Assert-True ($repeated -eq $http) 'Repeating preparation must not duplicate helpers or modify custom functions'

$changed = Join-Path $work 'customized-handler.zip'
Write-Fixture $changed ($baseline.Replace('Функция ПриемкаСписок(Запрос)', "Функция ПриемкаСписок(Запрос)`n    // новое изменение шефа") + $custom)
$rejected = $false
try { & (Join-Path $repo '1c/receipts/Prepare.ps1') -Archive $changed -OutputDirectory (Join-Path $work 'rejected') | Out-Null }
catch { $rejected = $_.Exception.Message -like '*другие изменения*' }
Assert-True $rejected 'Unknown custom changes inside a target handler must stop replacement'
Assert-True (!(Test-Path -LiteralPath (Join-Path $work 'rejected/HTTP-service.bsl'))) 'Rejected input must not produce partial output'

$missing = Join-Path $work 'missing-flag.zip'
Write-Fixture $missing ($baseline + $custom) '<MetaDataObject><Document><ChildObjects/></Document></MetaDataObject>'
$rejected = $false
try { & (Join-Path $repo '1c/receipts/Prepare.ps1') -Archive $missing -OutputDirectory (Join-Path $work 'missing') | Out-Null }
catch { $rejected = $_.Exception.Message -like '*нет булева реквизита*' }
Assert-True $rejected 'A configuration without the expected flag must be rejected'
Write-Output 'PASS: original archive intact, custom HTTP functions preserved, only HTTP output without form inputs, idempotent helpers, unknown edits and missing flag rejected without partial output'
