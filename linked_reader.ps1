# Runs on LFSQLPPRO over SSH using the existing Windows SQL login.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

function Send-Response($packet) {
    [Console]::WriteLine(($packet | ConvertTo-Json -Depth 4 -Compress))
}
$dsn = 'Data Source=localhost;Initial Catalog=master;Integrated Security=SSPI;Connect Timeout=6;Application Name=Report Builder Read;Encrypt=True;TrustServerCertificate=True;ApplicationIntent=ReadOnly'
$connection = [System.Data.SqlClient.SqlConnection]::new($dsn)
try {
    $connection.Open()
    Send-Response @{ ready = $true }
    $request = ConvertFrom-Json -InputObject $reportBuilderRequest
    $query = [string]$request.query
    if (!$query.StartsWith('WITH rb_guard AS MATERIALIZED (') -or $query.Length -gt 8000) {
        Send-Response @{ error = 'query_format' }
        return
    }
    $command = $connection.CreateCommand()
    try {
        $command.CommandTimeout = [int]$request.timeout
        # OPENQUERY requires a literal. Escape the already-quoted PostgreSQL statement for T-SQL.
        $command.CommandText = "SELECT rn, part, payload FROM OPENQUERY([PPRODW], '" + $query.Replace("'", "''") + "') ORDER BY rn, part"
        $data = $command.ExecuteReader()
        try {
            if (!$data.Read() -or [int]$data.GetValue(0) -ne 0 -or [string]$data.GetValue(2) -cne 'on') {
                Send-Response @{ error = 'read_only' }
                return
            }
            $rows = [Collections.Generic.List[string]]::new()
            $text = [Text.StringBuilder]::new()
            $row = 1
            while ($data.Read()) {
                $next = [int]$data.GetValue(0)
                if ($next -ne $row) {
                    $rows.Add($text.ToString())
                    [void]$text.Clear()
                    $row = $next
                }
                [void]$text.Append([string]$data.GetValue(2))
            }
            if ($text.Length) { $rows.Add($text.ToString()) }
            Send-Response @{ rows = $rows.ToArray() }
        } finally { $data.Dispose() }
    } finally { $command.Dispose() }
} catch {
    $problem = $_.Exception.GetBaseException()
    $code = if ($problem -is [System.Data.SqlClient.SqlException]) { $problem.Number } else { 'connection' }
    $kind = if ($code -eq -2) { 'timeout' } else { [string]$code }
    Send-Response @{ error = $kind }
} finally { $connection.Dispose() }
