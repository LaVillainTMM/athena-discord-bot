param([Parameter(Mandatory=$true)][string]$Request64)
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
try {
    Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
    Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class FrostyWindow {
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr hwnd, uint cmd);
}
"@
    $q=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($Request64)) | ConvertFrom-Json
    if ($q.operation -cnotin @('audit','import','activate','deactivate','remove')) { throw 'Unsupported action' }
    function Element($hwnd) {
        [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr]$hwnd)
    }
    function FindId($e,[string]$id) {
        $cond=[System.Windows.Automation.PropertyCondition]::new(
            [System.Windows.Automation.AutomationElement]::AutomationIdProperty,$id)
        $hits=$e.FindAll([System.Windows.Automation.TreeScope]::Descendants,$cond)
        if ($hits.Count -ne 1) { throw "Missing or ambiguous control: $id" }
        $hits.Item(0)
    }
    function Pattern($e,$p) {
        $v=$null
        if (!$e.TryGetCurrentPattern($p,[ref]$v)) { throw 'Required UIA pattern missing' }
        $v
    }
    function Ready($e) {
        if (!$e.Current.IsEnabled -or $e.Current.IsOffscreen) { throw 'Control is not available' }
    }
    function Click($e) {
        Ready $e
        (Pattern $e ([System.Windows.Automation.InvokePattern]::Pattern)).Invoke()
    }
    function Children($e) {
        $e.FindAll([System.Windows.Automation.TreeScope]::Children,
            [System.Windows.Automation.Condition]::TrueCondition) | ForEach-Object { $_ }
    }
    function ModRows($list) {
        # Refuse virtualized or filtered scrolling lists rather than infer hidden contents.
        $scroll=$null
        if ($list.TryGetCurrentPattern([System.Windows.Automation.ScrollPattern]::Pattern,[ref]$scroll)) {
            if ($scroll.Current.VerticallyScrollable -or $scroll.Current.HorizontallyScrollable) {
                throw 'Resize Frosty or use a small test pack: scrolling list cannot be fully verified'
            }
        }
        foreach ($row in @(Children $list)) {
            if ($row.Current.ControlType -in @(
                [System.Windows.Automation.ControlType]::ListItem,
                [System.Windows.Automation.ControlType]::DataItem)) {
                if ($row.Current.IsOffscreen -or !$row.Current.Name) { throw 'Hidden or unnamed row' }
                $row
            }
        }
    }
    function Checkbox($row) {
        $cond=[System.Windows.Automation.PropertyCondition]::new(
            [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
            [System.Windows.Automation.ControlType]::CheckBox)
        $hits=$row.FindAll([System.Windows.Automation.TreeScope]::Descendants,$cond)
        if ($hits.Count -ne 1) { throw 'No unique applied-mod checkbox' }
        $hits.Item(0)
    }
    function Selection($e) {
        $items=(Pattern $e ([System.Windows.Automation.SelectionPattern]::Pattern)).Current.GetSelection()
        if ($items.Count -ne 1 -or !$items[0].Current.Name) { throw 'No unique selection' }
        $items[0].Current.Name
    }
    function Snapshot($hwnd) {
        $e=Element $hwnd
        $p=Get-Process -Id $e.Current.ProcessId
        if ($p.Path -ine $q.exe -or $p.ProcessName -ine 'FrostyModManager' -or
            $e.Current.Name -cnotmatch '^Frosty Mod Manager - 1\.0\.6\.3 \(.+\)$') {
            throw 'Wrong executable, profile or unsupported Frosty version'
        }
        $available=@(ModRows (FindId $e 'availableModsList') | ForEach-Object {
            [ordered]@{name=$_.Current.Name;enabled=$null}
        })
        $applied=@(ModRows (FindId $e 'appliedModsList') | ForEach-Object {
            $state=(Pattern (Checkbox $_) ([System.Windows.Automation.TogglePattern]::Pattern)).Current.ToggleState
            if ($state.ToString() -notin @('On','Off')) { throw 'Ambiguous mod state' }
            [ordered]@{name=$_.Current.Name;enabled=($state.ToString() -eq 'On')}
        })
        [ordered]@{window=$hwnd.ToInt64().ToString();process=$p.Id.ToString();
            start=$p.StartTime.ToUniversalTime().Ticks.ToString();path=$p.Path;
            title=$e.Current.Name;pack=(Selection (FindId $e 'packsComboBox'));
            available=$available;applied=$applied}
    }
    function Stable($a,$b) {
        foreach ($key in @('window','process','start','path','title','pack')) {
            if ($a[$key] -cne $b.$key) { throw 'Frosty target or pack changed' }
        }
        foreach ($key in @('available','applied')) {
            $left=@($a[$key]); $right=@($b.$key)
            if ($left.Count -ne $right.Count) { throw 'Mod list changed' }
            for ($i=0;$i -lt $left.Count;$i++) {
                if ($left[$i].name -cne $right[$i].name -or $left[$i].enabled -cne $right[$i].enabled) {
                    throw 'Mod state changed after approval'
                }
            }
        }
    }
    function Foreground($hwnd) {
        if ([FrostyWindow]::GetForegroundWindow() -ne $hwnd) { throw 'Focus changed' }
    }
    function Row($list,$name) {
        $rows=@(ModRows $list | Where-Object { $_.Current.Name -ceq $name })
        if ($rows.Count -ne 1) { throw 'Exact mod title not unique' }
        $rows[0]
    }
    $fg=[FrostyWindow]::GetForegroundWindow()
    $main=$fg
    if ($q.operation -eq 'import') {
        # Owner opens the native Install Mod dialog; no arbitrary dialog automation.
        $main=[IntPtr]([long]$q.before.window)
        $dialog=Element $fg
        if ($dialog.Current.Name -cne 'Install Mod' -or
            $dialog.Current.ProcessId.ToString() -cne $q.before.process -or
            [FrostyWindow]::GetWindow($fg,4) -ne $main) { throw 'Open the approved Frosty Install Mod dialog' }
    }
    $s=Snapshot $main
    if ($q.operation -ne 'audit') { Stable $s $q.before }
    $root=Element $main
    if ($q.operation -eq 'import') {
        if (!(Test-Path -LiteralPath $q.source -PathType Leaf) -or
            [IO.Path]::GetExtension($q.source) -ine '.fbmod' -or
            (Get-FileHash -Algorithm SHA256 -LiteralPath $q.source).Hash -ine $q.sha) { throw 'Approved mod file changed' }
        $fields=@()
        foreach ($id in @('1148','1001')) {
            $cond=[System.Windows.Automation.PropertyCondition]::new(
                [System.Windows.Automation.AutomationElement]::AutomationIdProperty,$id)
            $hits=$dialog.FindAll([System.Windows.Automation.TreeScope]::Descendants,$cond)
            foreach ($item in $hits) {
                if ($item.Current.ControlType -eq [System.Windows.Automation.ControlType]::Edit) { $fields+=,$item }
            }
        }
        if ($fields.Count -ne 1) { throw 'Native filename input not uniquely exposed' }
        $open=FindId $dialog '1'
        if ($open.Current.Name -cne 'Open' -or $open.Current.ControlType -ne [System.Windows.Automation.ControlType]::Button) {
            throw 'Unexpected dialog button'
        }
        Foreground $fg
        Ready $fields[0]
        $v=Pattern $fields[0] ([System.Windows.Automation.ValuePattern]::Pattern)
        if ($v.Current.IsReadOnly) { throw 'Filename field read-only' }
        $v.SetValue($q.source)
        if ($v.Current.Value -cne $q.source) { throw 'Filename did not verify' }
        Foreground $fg
        Click $open
    } elseif ($q.operation -ne 'audit') {
        Foreground $main
        $applied=FindId $root 'appliedModsList'
        $existing=@($s.applied | Where-Object { $_.name -ceq $q.name })
        if ($q.operation -eq 'activate' -and !$existing.Count) {
            $list=FindId $root 'availableModsList'
            $item=Row $list $q.name
            Ready $item
            (Pattern $item ([System.Windows.Automation.SelectionItemPattern]::Pattern)).Select()
            if ((Selection $list) -cne $q.name) { throw 'Selection did not verify' }
            Foreground $main
            Click (FindId $root 'addModButton')
        } elseif ($existing.Count -eq 1) {
            $item=Row $applied $q.name
            if ($q.operation -eq 'remove') {
                Ready $item
                (Pattern $item ([System.Windows.Automation.SelectionItemPattern]::Pattern)).Select()
                if ((Selection $applied) -cne $q.name) { throw 'Selection did not verify' }
                Foreground $main
                Click (FindId $root 'removeButton')
            } else {
                if ($existing[0].enabled -eq ($q.operation -eq 'activate')) { throw 'Already in requested state' }
                $cb=Checkbox $item
                Ready $cb
                Foreground $main
                (Pattern $cb ([System.Windows.Automation.TogglePattern]::Pattern)).Toggle()
            }
        } else { throw 'Approved row unavailable' }
    }
    if ($q.operation -ne 'audit') {
        Start-Sleep -Seconds 2
        Foreground $main
        $s=Snapshot $main
    }
    $s | ConvertTo-Json -Depth 8 -Compress
} catch {
    @{error=$_.Exception.Message} | ConvertTo-Json -Compress
    exit 1
}
