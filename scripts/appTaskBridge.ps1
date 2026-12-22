param(
    [ValidateSet('inspect','apply')][string]$Action,
    [Parameter(Mandatory=$true)][string]$Path64,
    [string]$Request64 = ''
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

    $path = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($Path64))
    $sensitive = 'password|credential|token|secret|security|firewall|antivirus|admin|permission|account|login|sign[ -]?in|payment|purchase|billing|delete|remove|install|update|network|proxy|sync|upload|download|send|submit|share|publish|reset|encrypt|remote'
    $viewCheck = '^(show (grid|guides|ruler|rulers|line numbers|toolbar|status bar|preview|sidebar|panel|axes|axis)|word wrap|line wrap|snap to grid|wrap text|show whitespace|show invisibles)$'
    $viewRadio = '^(list view|details view|grid view|icon view|small icons|large icons|compact view|thumbnail view|light theme|dark theme)$'
    $scrollTypes = @('ControlType.Pane','ControlType.List','ControlType.Tree','ControlType.DataGrid','ControlType.Table','ControlType.Document','ControlType.Group','ControlType.Custom')
    function Target {
        $hwnd = [AthenaForeground]::GetForegroundWindow()
        [uint32]$processId = 0
        [void][AthenaForeground]::GetWindowThreadProcessId($hwnd,[ref]$processId)
        if ($hwnd -eq [IntPtr]::Zero -or !$processId) { throw 'No target' }
        $proc = Get-Process -Id $processId
        if (!$proc.Path -or $proc.Path -ine $path) { throw 'Wrong target' }
        [pscustomobject]@{window=$hwnd.ToInt64().ToString();process=$processId.ToString();
            start=$proc.StartTime.ToUniversalTime().Ticks.ToString();path=$proc.Path}
    }
    function Same($a,$b) {
        return ($a.window -ceq $b.window -and $a.process -ceq $b.process -and $a.start -ceq $b.start -and $a.path -ieq $b.path)
    }
    $target = Target
    $req = $null
    if ($Action -eq 'apply') {
        $req = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($Request64)) | ConvertFrom-Json
        if ($req.window -cne $target.window -or $req.process -cne $target.process -or $req.start -cne $target.start) {
            throw 'Stale target'
        }
        if ($req.control.id -cnotmatch '^[A-Za-z0-9_.:][A-Za-z0-9_.:-]{0,99}$') { throw 'Invalid control ID' }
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
        if (!$name -or $name.Length -gt 100 -or $name -match $sensitive -or $name -match '[\p{C}]' -or
            $id -cnotmatch '^[A-Za-z0-9_.:][A-Za-z0-9_.:-]{0,99}$') { return }
        $p = $null
        if ($type -eq 'ControlType.TabItem' -or ($type -eq 'ControlType.RadioButton' -and $name -match $viewRadio)) {
            if (!$node.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern,[ref]$p)) { return }
            $state = if ($p.Current.IsSelected) { 'selected' } else { 'unselected' }
        } elseif ($type -eq 'ControlType.ComboBox') {
            if (!$node.TryGetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern,[ref]$p)) { return }
            $state = $p.Current.ExpandCollapseState.ToString().ToLowerInvariant()
            if ($state -notin @('expanded','collapsed')) { return }
        } elseif ($type -eq 'ControlType.CheckBox' -and $name -match $viewCheck) {
            if (!$node.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern,[ref]$p)) { return }
            $state = $p.Current.ToggleState.ToString().ToLowerInvariant()
            if ($state -notin @('on','off')) { return }
        } elseif ($type -in $scrollTypes) {
            if (!$node.TryGetCurrentPattern([System.Windows.Automation.ScrollPattern]::Pattern,[ref]$p)) { return }
            if (!$p.Current.VerticallyScrollable) { return }
            $percent = $p.Current.VerticalScrollPercent
            if ([double]::IsNaN($percent) -or $percent -lt 0 -or $percent -gt 100) { return }
            $state = $percent.ToString('0.0',[Globalization.CultureInfo]::InvariantCulture)
        } else { return }
        $rid = $node.GetRuntimeId() -join ','
        if ($rid -cnotmatch '^-?[0-9]{1,11}(,-?[0-9]{1,11}){0,15}$') { return }
        $r = $c.BoundingRectangle
        if ($r.IsEmpty -or $rootRect.IsEmpty -or !$rootRect.Contains($r)) { return }
        $bounds = @([int][Math]::Round($r.X-$rootRect.X),[int][Math]::Round($r.Y-$rootRect.Y),[int][Math]::Round($r.Width),[int][Math]::Round($r.Height))
        if ($bounds[2] -lt 1 -or $bounds[3] -lt 1 -or ($bounds | Where-Object { $_ -lt 0 -or $_ -gt 32768 })) { return }
        [pscustomobject]@{row=[pscustomobject]@{id=$id;name=$name;type=$type;rid=$rid;state=$state;bounds=$bounds};pattern=$p;node=$node}
    }
    $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
    $pending = New-Object 'System.Collections.Generic.Stack[object]'
    $first = $walker.GetFirstChild($root)
    if ($null -ne $first) { $pending.Push($first) }
    $items = New-Object 'System.Collections.Generic.List[object]'
    $counts = @{}
    $visited=0; $overflow=$false
    while ($pending.Count -gt 0 -and $visited -lt 240) {
        $node=$pending.Pop(); $visited++
        $sibling=$walker.GetNextSibling($node)
        if ($null -ne $sibling) { $pending.Push($sibling) }
        if ($node.Current.ProcessId.ToString() -ne $target.process) { continue }
        $child=$walker.GetFirstChild($node)
        if ($null -ne $child) { $pending.Push($child) }
        $id = [string]$node.Current.AutomationId
        if ($id) { if (!$counts.ContainsKey($id)) { $counts[$id]=0 }; $counts[$id]++ }
        $item=ReadControl $node
        if ($null -eq $item) { continue }
        if ($items.Count -lt 48) { $items.Add($item) } else { $overflow=$true }
    }
    if (!(Same $target (Target))) { throw 'Target changed' }
    $limited = ($pending.Count -gt 0 -or $overflow)
    $eligible = @($items | Where-Object { $counts[$_.row.id] -eq 1 })
    if ($Action -eq 'inspect') {
        @{status='inspected';window=$target.window;process=$target.process;start=$target.start;path=$path;
          controls=@($eligible | ForEach-Object { $_.row });limited=$limited} | ConvertTo-Json -Depth 6 -Compress
        return
    }
    if ($limited) { throw 'Incomplete controls' }
    $matches=@($eligible | Where-Object { $_.row.id -ceq $req.control.id })
    if ($matches.Count -ne 1) { throw 'Ambiguous or missing control' }
    $item=ReadControl $matches[0].node
    if ($null -eq $item -or $item.row.id -cne $req.control.id -or $item.row.name -cne $req.control.name -or
        $item.row.type -cne $req.control.type -or $item.row.rid -cne $req.control.rid -or
        $item.row.state -cne $req.control.state -or !(Same $target (Target))) { throw 'Control or state changed' }

    $desired=[string]$req.desired
    $type=$item.row.type; $state=$item.row.state
    if ($type -in @('ControlType.TabItem','ControlType.RadioButton') -and $state -ceq 'unselected' -and $desired -ceq 'selected') {
        $attempted=$true; $item.pattern.Select()
    } elseif ($type -eq 'ControlType.ComboBox' -and $state -ceq 'collapsed' -and $desired -ceq 'expanded') {
        $attempted=$true; $item.pattern.Expand()
    } elseif ($type -eq 'ControlType.ComboBox' -and $state -ceq 'expanded' -and $desired -ceq 'collapsed') {
        $attempted=$true; $item.pattern.Collapse()
    } elseif ($type -eq 'ControlType.CheckBox' -and (($state -ceq 'off' -and $desired -ceq 'on') -or ($state -ceq 'on' -and $desired -ceq 'off'))) {
        $attempted=$true; $item.pattern.Toggle()
    } elseif ($type -in $scrollTypes -and $desired -cin @('0','25','50','75','100')) {
        $value=[double]::Parse($state,[Globalization.CultureInfo]::InvariantCulture)
        if ([Math]::Abs($value-[double]$desired) -le 2) { throw 'No scroll change' }
        $attempted=$true; $item.pattern.SetScrollPercent(-1.0,[double]$desired)
    } else { throw 'Unsupported action' }
    Start-Sleep -Milliseconds 350
    $after=ReadControl $item.node
    if ($null -eq $after -or !(Same $target (Target)) -or $after.row.id -cne $item.row.id -or
        $after.row.name -cne $item.row.name -or $after.row.type -cne $item.row.type -or $after.row.rid -cne $item.row.rid) {
        throw 'Postcondition identity changed'
    }
    $verified = if ($type -in $scrollTypes) {
        [Math]::Abs([double]::Parse($after.row.state,[Globalization.CultureInfo]::InvariantCulture)-[double]$desired) -le 2
    } else { $after.row.state -ceq $desired }
    if (!$verified) { throw 'Postcondition not observed' }
    @{status='verified';control=$after.row} | ConvertTo-Json -Depth 5 -Compress
} catch {
    if ($attempted) { @{status='uncertain'} | ConvertTo-Json -Compress }
    else { @{status='unavailable_or_target_changed'} | ConvertTo-Json -Compress }
}
