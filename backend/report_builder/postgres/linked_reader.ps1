# Runs on LFSQLPPRO over SSH using the existing Windows SQL login.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

function Send-Response($packet) {
    [Console]::WriteLine(($packet | ConvertTo-Json -Depth 4 -Compress))
}

function New-ReportingCommand($connection, [string]$query, [int]$seconds) {
    if (!$query.StartsWith('WITH rb_guard AS MATERIALIZED (') -or $query.Length -gt 8000) {
        throw [ArgumentException]::new('Unexpected reporting query format.')
    }
    $command = $connection.CreateCommand()
    $command.CommandTimeout = $seconds
    # OPENQUERY requires a literal. Escape the already-quoted PostgreSQL statement for T-SQL.
    $command.CommandText = "SELECT rn, part, payload FROM OPENQUERY([PPRODW], '" + $query.Replace("'", "''") + "') ORDER BY rn, part"
    return $command
}

function Wait-ReportingTask($task) {
    $remaining = [int][Math]::Ceiling($deadline - $clock.Elapsed.TotalMilliseconds)
    if ($remaining -le 0 -or !$task.Wait($remaining)) {
        throw [TimeoutException]::new()
    }
}

function Read-ReportingRow($data) {
    $task = $data.ReadAsync()
    Wait-ReportingTask $task
    return $task.GetAwaiter().GetResult()
}

function Test-ReportingTimeout($problem) {
    while ($null -ne $problem) {
        if ($problem -is [TimeoutException] -or
            ($problem -is [System.Data.SqlClient.SqlException] -and $problem.Number -eq -2)) {
            return $true
        }
        $problem = $problem.InnerException
    }
    return $false
}

function Stop-ReportingRead([string]$query) {
    if (!$query) { return }
    # The active SQL Server command owns its connection. Use a second session
    # to signal only this request's tagged PostgreSQL backend before disposing it.
    $stop = [System.Data.SqlClient.SqlConnection]::new($dsn)
    try {
        $stop.Open()
        $cancel = New-ReportingCommand $stop $query 3
        try { [void]$cancel.ExecuteNonQuery() } finally { $cancel.Dispose() }
    } catch {
        # The caller can still return its timeout if the link is unreachable.
    } finally { $stop.Dispose() }
}

$dsn = 'Data Source=localhost;Initial Catalog=master;Integrated Security=SSPI;Connect Timeout=6;Application Name=Report Builder Read;Encrypt=True;TrustServerCertificate=True;ApplicationIntent=ReadOnly'
$connection = [System.Data.SqlClient.SqlConnection]::new($dsn)
$stage = 'sql_login'
try {
    $connection.Open()
    Send-Response @{ ready = $true }
    $stage = 'query_format'
    $request = ConvertFrom-Json -InputObject $reportBuilderRequest
    $deadline = 1000 * [int]$request.timeout
    $clock = [Diagnostics.Stopwatch]::StartNew()
    foreach ($query in $request.queries) {
        $stage = 'query_format'
        $command = New-ReportingCommand $connection $query ([int]$request.timeout + 4)
        $data = $null
        try {
            $stage = 'linked_query'
            $task = $command.ExecuteReaderAsync()
            Wait-ReportingTask $task
            $data = $task.GetAwaiter().GetResult()
            if (!(Read-ReportingRow $data) -or [int]$data.GetValue(0) -ne 0 -or [string]$data.GetValue(2) -cne 'on') {
                Send-Response @{ error = 'read_only' }
                return
            }
            $rows = [Collections.Generic.List[string]]::new()
            $text = [Text.StringBuilder]::new()
            $row = 1
            while (Read-ReportingRow $data) {
                $next = [int]$data.GetValue(0)
                if ($next -ne $row) {
                    $rows.Add($text.ToString())
                    [void]$text.Clear()
                    $row = $next
                }
                [void]$text.Append([string]$data.GetValue(2))
            }
            if ($text.Length) { $rows.Add($text.ToString()) }
            $stage = 'response'
            Send-Response @{ rows = $rows.ToArray() }
        } catch {
            if (!(Test-ReportingTimeout $_.Exception)) { throw }
            Stop-ReportingRead $request.cancelQuery
            Send-Response @{ error = 'timeout' }
            return
        } finally {
            if ($null -ne $data) { $data.Dispose() }
            $command.Dispose()
        }
    }
} catch {
    Send-Response @{ error = $stage }
} finally { $connection.Dispose() }
