$ErrorActionPreference='Stop'
$repo=Split-Path -Parent $PSScriptRoot
$work=Join-Path $repo ('android-app/dist/catalog-prepare-test-'+[guid]::NewGuid().ToString('N'))
[IO.Directory]::CreateDirectory($work)|Out-Null
$utf8=[Text.UTF8Encoding]::new($true)
$baseline=[IO.File]::ReadAllText((Join-Path $PSScriptRoot 'fixtures/catalog-handlers-before.bsl'))
$custom="`nФункция ПриемкаСписок(Запрос)`n    // доработка шефа сохраняется целиком`n    Возврат Новый Структура;`nКонецФункции`n`nФункция ДругаяДоработка() Экспорт`n    Возврат Истина;`nКонецФункции`n"
$inputPath=Join-Path $work 'source.bsl'
[IO.File]::WriteAllText($inputPath,($baseline+$custom),$utf8)
$hash=(Get-FileHash -LiteralPath $inputPath).Hash
$destination=Join-Path $work 'ready'
& (Join-Path $repo '1c/catalog/Prepare.ps1') -Module $inputPath -OutputDirectory $destination|Out-Null
$readyPath=Join-Path $destination 'HTTP-service.bsl'
$ready=[IO.File]::ReadAllText($readyPath)
if(-not $ready.Contains($custom)){throw 'Unrelated custom functions were modified'}
if(-not $ready.Contains('НЕ Ном.Архив')){throw 'Archive condition missing'}
if((Get-FileHash -LiteralPath $inputPath).Hash -ne $hash){throw 'Input source changed'}
& (Join-Path $repo '1c/catalog/Prepare.ps1') -Module $readyPath -OutputDirectory (Join-Path $work 'repeat')|Out-Null
if([IO.File]::ReadAllText((Join-Path $work 'repeat/HTTP-service.bsl')) -ne $ready){throw 'Preparation is not idempotent'}
$edited=Join-Path $work 'edited.bsl'
[IO.File]::WriteAllText($edited,$baseline.Replace('Функция ТоварыПоиск(',"// custom`nФункция ТоварыПоиск(").Replace('СтрокаПоиска = СокрЛП(СтрокаПоиска);',"СтрокаПоиска = СокрЛП(СтрокаПоиска); // изменено"),$utf8)
$rejected=$false
try{& (Join-Path $repo '1c/catalog/Prepare.ps1') -Module $edited -OutputDirectory (Join-Path $work 'rejected')|Out-Null}catch{$rejected=$_.Exception.Message -like '*другие изменения*'}
if(-not $rejected -or (Test-Path -LiteralPath (Join-Path $work 'rejected/HTTP-service.bsl'))){throw 'Unknown edits must be rejected without partial output'}
Write-Output 'PASS: original module preserved, custom receipt functions untouched, archive patch applied, repeat preparation unchanged and unknown handler edits rejected'
