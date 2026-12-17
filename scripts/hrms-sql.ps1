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
        Add-Type -AssemblyName System.Security
        $scope=[System.Security.Cryptography.DataProtectionScope]::CurrentUser
        if ($query.password) {
            $stage='protect'
            $bytes=[Text.Encoding]::Unicode.GetBytes([string]$query.password)
            $sealed='dpapi:'+ [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect($bytes,$null,$scope))
        } else {
            $stage='restore'
            $sealed=$query.sealed
            if ($sealed -like 'dpapi:*') {
                $bytes=[Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($sealed.Substring(6)),$null,$scope)
            } else {
                # Previously saved Windows SecureString format.
                $secure=ConvertTo-SecureString -String $sealed
            }
        }
        $stage='credential'
        if ($null -ne $bytes) {
            $secure=[Security.SecureString]::new()
            foreach ($letter in [Text.Encoding]::Unicode.GetChars($bytes)) { $secure.AppendChar($letter) }
        }
        $secure.MakeReadOnly()
        $cred=[System.Data.SqlClient.SqlCredential]::new($s.username,$secure)
    } else { throw 'auth' }
    $stage='connect'
    $db=[System.Data.SqlClient.SqlConnection]::new($builder.ConnectionString)
    if ($cred) { $db.Credential=$cred }
    $stage='open'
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
    if ($s.view.id -eq -1) {
        $stage='read'
        $source=[IO.File]::ReadAllText((Join-Path $PSScriptRoot 'hrms-active.sql'))
        # Include known staff in the read even when they leave the active roster.
        $cmd.Parameters.Add('@linked',[Data.SqlDbType]::NVarChar,-1).Value=if($query.action -eq 'read') {
            ConvertTo-Json -Compress -InputObject @($query.linked)
        } else { '[]' }
        $cmd.Parameters.Add('@today',[Data.SqlDbType]::Date).Value=[TimeZoneInfo]::ConvertTimeBySystemTimeZoneId([datetime]::UtcNow,'India Standard Time').Date
        if ($query.action -eq 'columns') {
            $cmd.CommandText="SELECT BranchName, COUNT(*) FROM ($source) roster GROUP BY BranchName ORDER BY BranchName"
            $reader=$cmd.ExecuteReader()
            $branches=[Collections.Generic.List[object]]::new()
            while ($reader.Read()) { $branches.Add(@{name=$reader.GetString(0);count=$reader.GetInt32(1)}) }
            $reader.Close()
            Write-Response @{branches=$branches}
            return
        }
        if ($query.action -ne 'read') { throw 'action' }
        $fields=@($s.mapping.PSObject.Properties)
        $cmd.CommandText="SELECT TOP (25001) * FROM ($source) roster"
    } else {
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
    }
    $reader=$cmd.ExecuteReader()
    $ordinals=@(foreach ($item in $fields) { $reader.GetOrdinal([string]$item.Value) })
    $rows=[Collections.Generic.List[object]]::new()
    while ($reader.Read()) {
        if ($rows.Count -ge 25000) { Write-Response @{error='The view exceeds 25,000 employees. Narrow the HRMS view.'};return }
        $row=@{}
        for ($i=0; $i -lt $fields.Count; $i++) {
            $value=$reader.GetValue($ordinals[$i])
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
    $cause=$_.Exception
    $numbers=@()
    $messages=@()
    while ($null -ne $cause) {
        $messages+=$cause.Message
        if ($cause -is [System.Data.SqlClient.SqlException]) {
            foreach ($entry in $cause.Errors) { $numbers+=$entry.Number }
        } elseif ($cause -is [System.ComponentModel.Win32Exception]) {
            $numbers+=$cause.NativeErrorCode
        }
        $cause=$cause.InnerException
    }
    $reason=switch ($stage) {
        'protect' { 'Windows could not protect the new password. Run Gatepass with a loaded Windows user profile or select Windows authentication.' }
        'restore' { 'Windows could not open the saved password. Edit the connection and enter the SQL password again.' }
        'credential' { 'The SQL client could not prepare the login. Check the login name and password length.' }
        'connect' { 'The SQL client could not initialise the connection settings.' }
        'metadata' { 'Cannot read view metadata. Check the account permissions.' }
        'read' { 'Cannot read the employee source. Check SELECT access, column types and query duration.' }
        default { 'SQL Server settings or the Windows provider are unavailable.' }
    }
    if ($stage -eq 'open') {
        $detail=$messages -join ' '
        $reason=switch -Regex ($detail) {
            'certificate chain|untrusted root|authority that is not trusted' { 'Windows does not trust the SQL Server certificate chain. Ask IT to verify the issuing CA and intermediate certificates on the Gatepass computer.';break }
            'principal name is incorrect|name mismatch|CN name' { 'Server identity mismatch. Use the DNS name on the SQL certificate. For Windows authentication ask IT to verify the SQL service identity.';break }
            'expired|not yet valid' { 'Check certificate validity dates and the system clock.';break }
            'certificate|SSL Provider|TLS' { 'TLS negotiation failed. Ask IT to verify the SQL Server certificate and supported TLS versions.';break }
            'SSPI|Kerberos' { 'Windows authentication failed. Check the Gatepass service account and SQL service identity.';break }
            default {
                if ($numbers -contains 4060 -or $numbers -contains 916) { 'SQL Server cannot open this database for the login. Verify the database name and user mapping.' }
                elseif ($numbers -contains 18456 -or $numbers -contains 18452) { 'SQL Server rejected the login. Verify the authentication mode and ask the DBA for the login failure state.' }
                elseif ($numbers -contains 11001 -or $detail -match 'no such host') { 'Windows cannot resolve the SQL Server host. Check the DNS name and company network connection.' }
                elseif ($numbers -contains 10061 -or $detail -match 'actively refused') { 'The TCP connection was refused. Verify the SQL instance TCP port and whether it is listening.' }
                elseif ($numbers -contains -2 -or $numbers -contains 10060 -or $detail -match 'timeout|timed out') { 'The SQL connection timed out. Confirm the instance TCP port and network access from the Gatepass computer.' }
                else { 'The SQL client could not open the connection. Ask IT to check the SQL Server log for this attempt.' }
            }
        }
        if ($numbers.Count) { $reason+=' (Error codes '+(($numbers | Select-Object -Unique) -join ', ')+')' }
    }
    Write-Response @{error=$reason}
} finally {
    if ($null -ne $bytes) { [Array]::Clear($bytes,0,$bytes.Length) }
    if ($db) { $db.Dispose() }
    if ($secure) { $secure.Dispose() }
}
