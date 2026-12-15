# Input and output are JSON streams. No passwords on the command line.
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
[Console]::InputEncoding=[Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
function Write-Response($Object) {
    [Console]::WriteLine((ConvertTo-Json -InputObject $Object -Depth 6 -Compress))
}
function Format-Identifier([string]$Name) { return '['+$Name.Replace(']',']]')+']' }
$stage='settings'
try {
    Add-Type -AssemblyName System.Data
    $query=ConvertFrom-Json -InputObject ([Console]::In.ReadToEnd())
    $s=$query.connection
    $builder=[System.Data.SqlClient.SqlConnectionStringBuilder]::new()
    $builder['Data Source']='tcp:'+$s.server+','+$s.port
    $builder['Initial Catalog']=$s.database
    $builder['Application Name']='Gatepass HRMS'
    $builder['Connect Timeout']=8
    $builder['ApplicationIntent']='ReadOnly'
    $builder['Encrypt']=$true
    $builder['TrustServerCertificate']=$false
    $builder['Pooling']=$false
    $sealed=$null
    if ($s.auth -eq 'windows') {
        $builder['Integrated Security']=$true
    } elseif ($s.auth -eq 'sql') {
        $stage='password'
        if ($query.password) {
            $secure=ConvertTo-SecureString -String $query.password -AsPlainText -Force
            $sealed=ConvertFrom-SecureString -SecureString $secure
        } else {
            $sealed=$query.sealed
            $secure=ConvertTo-SecureString -String $sealed
        }
        $secure.MakeReadOnly()
        $cred=[System.Data.SqlClient.SqlCredential]::new($s.username,$secure)
    } else { throw 'auth' }
    $stage='connect'
    $db=[System.Data.SqlClient.SqlConnection]::new($builder.ConnectionString)
    if ($cred) { $db.Credential=$cred }
    $db.Open()
    $stage='metadata'
    $cmd=$db.CreateCommand()
    $cmd.CommandTimeout=35
    $cmd.CommandText="SELECT v.object_id,s.name,v.name FROM sys.views v JOIN sys.schemas s ON s.schema_id=v.schema_id WHERE v.is_ms_shipped=0 AND HAS_PERMS_BY_NAME(QUOTENAME(s.name)+'.'+QUOTENAME(v.name),'OBJECT','SELECT')=1 ORDER BY s.name,v.name"
    $reader=$cmd.ExecuteReader()
    $views=[Collections.Generic.List[object]]::new()
    while ($reader.Read()) {
        $views.Add(@{id=$reader.GetInt32(0);schema=$reader.GetString(1);name=$reader.GetString(2)})
    }
    $reader.Close()
    if ($query.action -eq 'test') {
        Write-Response @{views=$views;sealed=$sealed;account=[Security.Principal.WindowsIdentity]::GetCurrent().Name}
        return
    }
    $selected=@($views | Where-Object { $_.id -eq $s.view.id -and $_.name -ceq $s.view.name -and $_.schema -ceq $s.view.schema })
    if ($selected.Count -ne 1) { Write-Response @{error='The selected view is no longer available. Test the connection again.'};return }
    $cmd.CommandText='SELECT name FROM sys.columns WHERE object_id=@id ORDER BY column_id'
    $cmd.Parameters.Add('@id',[Data.SqlDbType]::Int).Value=$selected[0].id
    $reader=$cmd.ExecuteReader()
    $columns=[Collections.Generic.List[string]]::new()
    while ($reader.Read()) { $columns.Add($reader.GetString(0)) }
    $reader.Close()
    if ($query.action -eq 'columns') { Write-Response @{columns=$columns};return }
    if ($query.action -ne 'read') { throw 'action' }
    $fields=@($s.mapping.PSObject.Properties)
    $projection=foreach ($item in $fields) {
        if (!$columns.Contains([string]$item.Value)) { Write-Response @{error='A mapped column is missing. Check the mapping.'};return }
        Format-Identifier $item.Value
    }
    $stage='read'
    $cmd.Parameters.Clear()
    $cmd.CommandText='SELECT TOP (25001) '+($projection -join ',')+' FROM '+(Format-Identifier $selected[0].schema)+'.'+(Format-Identifier $selected[0].name)
    $reader=$cmd.ExecuteReader()
    $rows=[Collections.Generic.List[object]]::new()
    while ($reader.Read()) {
        if ($rows.Count -ge 25000) { Write-Response @{error='The view exceeds 25,000 employees. Narrow the HRMS view.'};return }
        $row=@{}
        for ($i=0; $i -lt $fields.Count; $i++) {
            $value=$reader.GetValue($i)
            if ($value -is [DBNull]) { $value='' }
            elseif ($value -is [datetime] -or $value -is [datetimeoffset]) { $value=$value.ToString('yyyy-MM-dd',[Globalization.CultureInfo]::InvariantCulture) }
            elseif ($value -is [byte[]]) { throw 'binary' }
            else { $value=[Convert]::ToString($value,[Globalization.CultureInfo]::InvariantCulture) }
            if ($value.Length -gt 1024) {throw 'size'}
            $row[$fields[$i].Name]=$value.Trim()
        }
        $rows.Add($row)
    }
    $reader.Close()
    Write-Response @{rows=$rows}
} catch {
    $reason=switch ($stage) {
        'password' { 'Re-enter the SQL password under the Windows account running Gatepass.' }
        'connect' { 'SQL Server connection failed. Check the host, port, database, login and trusted TLS certificate.' }
        'metadata' { 'Cannot read view metadata. Check the account permissions.' }
        'read' { 'Cannot read the selected view. Check SELECT access, column types and query duration.' }
        default { 'SQL Server settings or the Windows provider are unavailable.' }
    }
    Write-Response @{error=$reason}
} finally {
    if ($db) { $db.Dispose() }
    if ($secure) { $secure.Dispose() }
}