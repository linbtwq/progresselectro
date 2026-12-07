$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$repo = Split-Path -Parent $PSScriptRoot
$work = Join-Path $repo ('android-app/dist/restore-test-' + [guid]::NewGuid().ToString('N'))
[IO.Directory]::CreateDirectory($work) | Out-Null
$encoding = [Text.UTF8Encoding]::new($false)
$baseline = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'fixtures/receipt-handlers-before.bsl'))
$custom = "`nФункция ФункцияШефа() Экспорт`n    Возврат Истина;`nКонецФункции`n"
$form = @'
Перем СуществующийФлаг;

Процедура ПриОткрытии()
    СуществующийФлаг = Истина;
КонецПроцедуры

Процедура СписокПриВыводеСтроки(Элемент, ОформлениеСтроки, ДанныеСтроки)
    СуществующаяПодсветка(ОформлениеСтроки);
КонецПроцедуры

Процедура СуществующийОбработчик()
    Возврат;
КонецПроцедуры
'@
$metadata = '<MetaDataObject><Document><ChildObjects><Attribute><Properties><Name>Принят</Name><Type>xs:boolean</Type></Properties></Attribute></ChildObjects></Document></MetaDataObject>'

function Write-Fixture([string]$Path, [string]$Http, [string]$MetadataText=$metadata) {
    $zip = [IO.Compression.ZipFile]::Open($Path, [IO.Compression.ZipArchiveMode]::Create)
    try {
        $source = $encoding.GetBytes(([char]0xFEFF).ToString() + $form)
        $header = '0' * 80 + "`r`n" + $source.Length.ToString('x8') + ' ' + $source.Length.ToString('x8') + " 7fffffff `r`n"
        $bytes = [byte[]]($encoding.GetBytes($header) + $source + $encoding.GetBytes("`r`n00000000 00000a40 7fffffff `r`n"))
        $entries = @{
            'база/Documents/ПопередняПриходнаяНакладная.xml' = $encoding.GetBytes($MetadataText)
            'база/HTTPServices/progresselectrosite/Ext/Module.bsl' = $encoding.GetBytes($Http)
            'база/Documents/ПопередняПриходнаяНакладная/Forms/ФормаСписка/Ext/Form.bin' = $bytes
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
$preparedForm = [IO.File]::ReadAllText((Join-Path $output 'Receipt-list-form.bsl')).TrimStart([char]0xFEFF)
Assert-True ($http.Contains($custom)) 'An unrelated custom function must survive unchanged'
Assert-True ($http.Contains('Объект.Принят = Данные.complete;')) 'Acceptance flag update missing'
Assert-True ($preparedForm.Contains('СуществующаяПодсветка(ОформлениеСтроки);')) 'Existing row formatting lost'
Assert-True ($preparedForm.Contains('Процедура СуществующийОбработчик()')) 'An unrelated form handler was removed'
Assert-True (([regex]::Matches($preparedForm, 'ПЭНастроитьПриемку\(\);')).Count -eq 1) 'Open handler must call the new setup once'
Assert-True (([regex]::Matches($preparedForm, 'ПЭПодсветитьПриемку\(ОформлениеСтроки, ДанныеСтроки\);')).Count -eq 1) 'Row handler must call the new formatting once'
Assert-True ((Get-FileHash -LiteralPath $archive).Hash -eq $before) 'Original export must not change'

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
Write-Output 'PASS: original archive intact, custom HTTP functions and form handlers preserved, exact setup hooks, unknown edits and missing flag rejected without partial output'
