# Read-only Gatepass destination inspection. No HRMS credentials or employee rows.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidateNotNullOrEmpty()][string]$Database,
    [Parameter(Mandatory)][ValidateNotNullOrEmpty()][string]$Login,
    [ValidateRange(1,65535)][int]$Port=1433,
    [switch]$TrustServerCertificate
)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Data
$config=[System.Data.SqlClient.SqlConnectionStringBuilder]::new()
$config['Data Source']="tcp:VM-CSLHR.CSL.COM,$Port"
$config['Initial Catalog']=$Database
$config['Application Name']='Gatepass destination inspection'
$config['Connect Timeout']=8
$config['Pooling']=$false
$config['Encrypt']=$true
$config['TrustServerCertificate']=$TrustServerCertificate.IsPresent
if ($TrustServerCertificate) { Write-Warning 'This check skips SQL Server certificate verification.' }
$connection=[System.Data.SqlClient.SqlConnection]::new($config.ConnectionString)
$password=Read-Host "SQL password for $Login on $Database" -AsSecureString
try {
    $password.MakeReadOnly()
    $connection.Credential=[System.Data.SqlClient.SqlCredential]::new($Login,$password)
    $connection.Open()
    $command=$connection.CreateCommand()
    $command.CommandText=@"
SELECT DB_NAME() AS DatabaseName, SERVERPROPERTY('ProductVersion') AS SqlVersion,
    DATABASEPROPERTYEX(DB_NAME(),'Updateability') AS Updateability,
    HAS_PERMS_BY_NAME(DB_NAME(),'DATABASE','CREATE TABLE') AS CanCreateTables,
    HAS_PERMS_BY_NAME(DB_NAME(),'DATABASE','CREATE VIEW') AS CanCreateViews,
    HAS_PERMS_BY_NAME('dbo','SCHEMA','ALTER') AS CanAlterDbo;
SELECT SCHEMA_NAME(schema_id) AS SchemaName, name AS ObjectName, type_desc AS ObjectType
FROM sys.objects WHERE is_ms_shipped=0 AND type IN ('U','V')
ORDER BY SchemaName,ObjectName;
"@
    $results=[System.Data.DataSet]::new()
    $adapter=[System.Data.SqlClient.SqlDataAdapter]::new($command)
    [void]$adapter.Fill($results)
    $results.Tables[0] | Format-List
    Write-Output ("Visible tables and views: " + $results.Tables[1].Rows.Count)
    $results.Tables[1] | Format-Table -AutoSize
} finally {
    $connection.Dispose()
    $password.Dispose()
}
