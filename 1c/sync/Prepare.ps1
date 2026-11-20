param(
    [Parameter(Mandatory)] [string] $SourceDump,
    [Parameter(Mandatory)] [string] $OutputDirectory
)
$ErrorActionPreference = 'Stop'
$source = (Resolve-Path -LiteralPath $SourceDump).Path
$output = [IO.Path]::GetFullPath($OutputDirectory)
if ($output.StartsWith($source, [StringComparison]::OrdinalIgnoreCase)) { throw 'Use a separate output directory' }
if (Test-Path -LiteralPath $output) { throw 'Output directory must be new' }
& robocopy $source $output /E /R:1 /W:1 /NFL /NDL /NJH /NJS | Out-Null
if ($LASTEXITCODE -ge 8) { throw 'Cannot copy configuration dump' }
$ns = 'http://v8.1c.ru/8.3/MDClasses'
$v8 = 'http://v8.1c.ru/8.1/data/core'
$config = [xml](Get-Content -LiteralPath "$output/Configuration.xml" -Raw)

function Add-ConfigurationObject($kind, $name) {
    $node = $config.CreateElement($kind, $ns)
    $node.InnerText = $name
    [void]$config.DocumentElement.Configuration.ChildObjects.AppendChild($node)
}

function Add-Register($name, $dimension, $resources) {
    $doc = [xml](Get-Content -LiteralPath "$source/InformationRegisters/ПараметрыОбменаДанными.xml" -Raw)
    $register = $doc.DocumentElement.InformationRegister
    $register.SetAttribute('uuid', [guid]::NewGuid().ToString())
    $register.Properties.Name = $name
    $register.Properties.Synonym.RemoveAll()
    $register.Properties.DataLockControlMode = 'Managed'
    foreach ($type in $register.InternalInfo.ChildNodes) {
        $type.SetAttribute('name', $type.GetAttribute('name').Replace('ПараметрыОбменаДанными', $name))
        foreach ($id in $type.ChildNodes) { $id.InnerText = [guid]::NewGuid().ToString() }
    }
    $resourceTemplate = $register.ChildObjects.Resource[0].CloneNode($true)
    $dimensions = [xml](Get-Content -LiteralPath "$source/InformationRegisters/АдресныйКлассификатор.xml" -Raw)
    $dimensionTemplate = $doc.ImportNode($dimensions.DocumentElement.InformationRegister.ChildObjects.Dimension[0], $true)
    $children = $register.SelectSingleNode("*[local-name()='ChildObjects']")
    $children.RemoveAll()
    foreach ($field in @(@{Name=$dimension; Kind='Dimension'; Type='string'}) + $resources) {
        $element = if ($field.Kind -eq 'Dimension') { $dimensionTemplate.CloneNode($true) } else { $resourceTemplate.CloneNode($true) }
        $element.SetAttribute('uuid', [guid]::NewGuid().ToString())
        $element.Properties.Name = $field.Name
        $element.Properties.Synonym.RemoveAll()
        $typeNode = $element.Properties.SelectSingleNode("*[local-name()='Type']")
        $typeNode.RemoveAll()
        $type = $doc.CreateElement('v8', 'Type', $v8)
        $type.InnerText = 'xs:' + $field.Type
        [void]$typeNode.AppendChild($type)
        if ($field.Type -eq 'string') {
            $typeNode.InnerXml += '<v8:StringQualifiers xmlns:v8="' + $v8 + '"><v8:Length>36</v8:Length><v8:AllowedLength>Variable</v8:AllowedLength></v8:StringQualifiers>'
        }
        if ($field.Type -eq 'decimal') {
            $typeNode.InnerXml += '<v8:NumberQualifiers xmlns:v8="' + $v8 + '"><v8:Digits>15</v8:Digits><v8:FractionDigits>0</v8:FractionDigits><v8:AllowedSign>Nonnegative</v8:AllowedSign></v8:NumberQualifiers>'
            $element.Properties.Indexing = 'Index'
        }
        if ($field.Type -eq 'dateTime') {
            $typeNode.InnerXml += '<v8:DateQualifiers xmlns:v8="' + $v8 + '"><v8:DateFractions>DateTime</v8:DateFractions></v8:DateQualifiers>'
        }
        [void]$children.AppendChild($element)
    }
    $doc.Save("$output/InformationRegisters/$name.xml")
    Add-ConfigurationObject 'InformationRegister' $name
}

Add-Register 'ПЭСостояниеКаталога' 'Ключ' @(@{Name='Эпоха'; Type='string'}, @{Name='Ревизия'; Type='decimal'}, @{Name='Проверено'; Type='dateTime'})
Add-Register 'ПЭИзмененияКаталога' 'ИдТовара' @(@{Name='Ревизия'; Type='decimal'}, @{Name='Удален'; Type='boolean'})

$module = [xml](Get-Content -LiteralPath "$source/CommonModules/ПроцедурыОбменаССайтом.xml" -Raw)
$module.DocumentElement.CommonModule.SetAttribute('uuid', [guid]::NewGuid().ToString())
$module.DocumentElement.CommonModule.Properties.Name = 'ПЭСинхронизацияКаталога'
$module.DocumentElement.CommonModule.Properties.Synonym.RemoveAll()
$module.DocumentElement.CommonModule.Properties.ClientOrdinaryApplication = 'false'
$module.DocumentElement.CommonModule.Properties.ServerCall = 'false'
$module.DocumentElement.CommonModule.Properties.Privileged = 'true'
$module.Save("$output/CommonModules/ПЭСинхронизацияКаталога.xml")
New-Item -ItemType Directory -Path "$output/CommonModules/ПЭСинхронизацияКаталога/Ext" -Force | Out-Null
Copy-Item -LiteralPath "$PSScriptRoot/Module.bsl" -Destination "$output/CommonModules/ПЭСинхронизацияКаталога/Ext/Module.bsl"
Add-ConfigurationObject 'CommonModule' 'ПЭСинхронизацияКаталога'

function Add-Subscription($name, $event, $handler, $types) {
    $doc = [xml](Get-Content -LiteralPath "$source/EventSubscriptions/ПриУстановкеНовогоНомера.xml" -Raw)
    $subscription = $doc.DocumentElement.EventSubscription
    $subscription.SetAttribute('uuid', [guid]::NewGuid().ToString())
    $subscription.Properties.Name = $name
    $subscription.Properties.Synonym.RemoveAll()
    $subscription.Properties.Comment = ''
    $subscription.Properties.Event = $event
    $subscription.Properties.Handler = "CommonModule.ПЭСинхронизацияКаталога.$handler"
    $sourceNode = $subscription.Properties.SelectSingleNode("*[local-name()='Source']")
    $sourceNode.RemoveAll()
    foreach ($typeName in $types) {
        $node = $doc.CreateElement('v8', 'Type', $v8)
        $node.InnerText = "cfg:$typeName"
        [void]$sourceNode.AppendChild($node)
    }
    $doc.Save("$output/EventSubscriptions/$name.xml")
    Add-ConfigurationObject 'EventSubscription' $name
}

$catalogs = @('CatalogObject.Номенклатура', 'CatalogObject.ЕдиницыИзмерения', 'CatalogObject.ХранилищеДополнительнойИнформации', 'CatalogObject.ХарактеристикиНоменклатуры')
Add-Subscription 'ПЭКаталогПриЗаписи' 'OnWrite' 'СправочникПриЗаписи' $catalogs
Add-Subscription 'ПЭКаталогПередЗаписью' 'BeforeWrite' 'СправочникПередЗаписью' $catalogs
Add-Subscription 'ПЭКаталогПередУдалением' 'BeforeDelete' 'СправочникПередУдалением' $catalogs
Add-Subscription 'ПЭОстаткиПередЗаписью' 'BeforeWrite' 'РегистрПередЗаписью' @('AccumulationRegisterRecordSet.Остатки')
Add-Subscription 'ПЭЦеныПередЗаписью' 'BeforeWrite' 'РегистрПередЗаписью' @('InformationRegisterRecordSet.ЦеныНоменклатуры_переодический')

$config.Save("$output/Configuration.xml")
Copy-Item -LiteralPath "$PSScriptRoot/../Module.bsl" -Destination "$output/HTTPServices/progresselectrosite/Ext/Module.bsl"
Write-Output $output
