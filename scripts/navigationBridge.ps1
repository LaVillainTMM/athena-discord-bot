param(
    [ValidateSet('inspect','navigate')][string]$Action,
    [string]$Exe,
    [string]$ExpectedWindow = '',
    [string]$ExpectedProcess = '',
    [string]$ExpectedStart = '',
    [string]$ControlId = '',
    [string]$Label64 = '',
    [string]$ControlTypeName = '',
    [string]$ExpectedState = ''
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)

try {

    Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes

    Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public static class AthenaForeground {

    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(
        IntPtr hwnd,
        out uint pid
    );
}
"@

    function Target {

        $hwnd = [AthenaForeground]::GetForegroundWindow()

        [uint32]$processId = 0

        [void][AthenaForeground]::GetWindowThreadProcessId(
            $hwnd,
            [ref]$processId
        )

        if (
            $hwnd -eq [IntPtr]::Zero -or
            !$processId
        ) {
            throw 'No target'
        }

        $proc = Get-Process -Id $processId
        $name = $proc.ProcessName + '.exe'

        if ($name -ine $Exe -or !$proc.Path) {
            throw 'Wrong target'
        }

        [pscustomobject]@{
            window = $hwnd.ToInt64().ToString()
            process = $processId.ToString()
            start = $proc.StartTime.ToUniversalTime().Ticks.ToString()
            exe = $name
            path = $proc.Path
        }
    }

    function Same($a, $b) {

        return (
            $a.window -ceq $b.window -and
            $a.process -ceq $b.process -and
            $a.start -ceq $b.start -and
            $a.path -ieq $b.path
        )
    }

    $target = Target
    if ($Action -eq 'navigate') {
        if ($target.window -cne $ExpectedWindow -or $target.process -cne $ExpectedProcess -or
            $target.start -cne $ExpectedStart) { throw 'Stale target' }
        $label = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($Label64))
        if ($ControlId -cnotmatch '^[A-Za-z0-9_.:][A-Za-z0-9_.:-]{0,99}$') { throw 'Invalid control ID' }
    }
    $root = [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr]([long]$target.window))
    if ($root.Current.ProcessId.ToString() -ne $target.process) { throw 'Root mismatch' }
    $rootRect = $root.Current.BoundingRectangle
    function ReadControl($node) {
        $c = $node.Current
        if ($c.ProcessId.ToString() -ne $target.process -or !$c.IsEnabled -or $c.IsOffscreen -or $c.IsPassword) { return }
        $type = $c.ControlType.ProgrammaticName
        $name = [string]$c.Name
        $id = [string]$c.AutomationId
        if (!$name -or $name.Length -gt 100 -or $id -cnotmatch '^[A-Za-z0-9_.:][A-Za-z0-9_.:-]{0,99}$') { return }
        $pattern = $null
        if ($type -eq 'ControlType.TabItem') {
            if (!$node.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern,[ref]$pattern)) { return }
            $state = if ($pattern.Current.IsSelected) { 'selected' } else { 'unselected' }
        } elseif ($type -eq 'ControlType.ComboBox') {
            if (!$node.TryGetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern,[ref]$pattern)) { return }
            $state = $pattern.Current.ExpandCollapseState.ToString().ToLowerInvariant()
            if ($state -notin @('expanded','collapsed')) { return }
        } else { return }
        $r = $c.BoundingRectangle
        if ($r.IsEmpty -or $rootRect.IsEmpty -or !$rootRect.Contains($r)) { return }
        $bounds = @([int][Math]::Round($r.X-$rootRect.X),[int][Math]::Round($r.Y-$rootRect.Y),[int][Math]::Round($r.Width),[int][Math]::Round($r.Height))
        if ($bounds[2] -lt 1 -or $bounds[3] -lt 1 -or ($bounds | Where-Object { $_ -lt 0 -or $_ -gt 32768 })) { return }
        [pscustomobject]@{ row = [pscustomobject]@{name=$name;id=$id;type=$type;state=$state;bounds=$bounds}; pattern=$pattern; node=$node }
    }
    $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
    $pending = New-Object 'System.Collections.Generic.Stack[object]'
    $first = $walker.GetFirstChild($root)
    if ($null -ne $first) { $pending.Push($first) }
    $rows = New-Object 'System.Collections.Generic.List[object]'
    $matches = New-Object 'System.Collections.Generic.List[object]'
    $visited = 0
    $overflow = $false
    $idCount = 0
    while ($pending.Count -gt 0 -and $visited -lt 160) {
        $node = $pending.Pop(); $visited++
        $sibling = $walker.GetNextSibling($node)
        if ($null -ne $sibling) { $pending.Push($sibling) }
        if ($node.Current.ProcessId.ToString() -ne $target.process) { continue }
        $child = $walker.GetFirstChild($node)
        if ($null -ne $child) { $pending.Push($child) }
        if ($Action -eq 'navigate' -and $node.Current.AutomationId -ceq $ControlId) { $idCount++ }
        $item = ReadControl $node
        if ($null -eq $item) { continue }
        if ($rows.Count -lt 40) { $rows.Add($item.row) } else { $overflow = $true }
        if ($Action -eq 'navigate' -and $item.row.id -ceq $ControlId) { $matches.Add($item) }
    }
    if (!(Same $target (Target))) { throw 'Target changed' }
    $limited = ($pending.Count -gt 0 -or $overflow)
    if ($Action -eq 'inspect') {
        @{status='inspected';window=$target.window;process=$target.process;start=$target.start;exe=$target.exe;
          controls=@($rows.ToArray());limited=$limited} | ConvertTo-Json -Depth 6 -Compress
        return
    }
    if ($limited -or $idCount -ne 1 -or $matches.Count -ne 1) { throw 'Ambiguous or incomplete control tree' }
    $item = ReadControl $matches[0].node
    if ($null -eq $item -or $item.row.name -cne $label -or $item.row.id -cne $ControlId -or
        $item.row.type -cne $ControlTypeName -or $item.row.state -cne $ExpectedState -or !(Same $target (Target))) { throw 'Control changed' }
    $attempted = $true
    switch ($ExpectedState) {
        'unselected' { $item.pattern.Select(); $desired = 'selected' }
        'collapsed' { $item.pattern.Expand(); $desired = 'expanded' }
        'expanded' { $item.pattern.Collapse(); $desired = 'collapsed' }
        default { throw 'Operation unavailable' }
    }
    Start-Sleep -Milliseconds 250
    $after = ReadControl $item.node
    if ($null -ne $after -and (Same $target (Target)) -and $after.row.id -ceq $ControlId -and $after.row.name -ceq $label -and $after.row.type -ceq $ControlTypeName -and $after.row.state -ceq $desired) {
        @{status='verified';id=$ControlId;state=$desired} | ConvertTo-Json -Compress
    } else { @{status='uncertain';id=$ControlId} | ConvertTo-Json -Compress }
} catch {
    if ($attempted) { @{status='uncertain';id=$ControlId} | ConvertTo-Json -Compress }
    else { @{status='unavailable_or_target_changed'} | ConvertTo-Json -Compress }
}
