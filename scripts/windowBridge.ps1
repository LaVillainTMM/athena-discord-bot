param(
    [ValidateSet('inspect','invoke')][string]$Action,
    [string]$Exe,
    [string]$ExpectedWindow = '',
    [string]$ExpectedProcess = '',
    [string]$ExpectedStart = '',
    [string]$ControlId = '',
    [string]$Label64 = ''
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

    if ($Action -eq 'invoke') {

        if (
            $target.window -cne $ExpectedWindow -or
            $target.process -cne $ExpectedProcess -or
            $target.start -cne $ExpectedStart
        ) {
            throw 'Stale target'
        }

        $escaped = [regex]::Escape(
            (Join-Path $env:ProgramFiles 'WindowsApps')
        )

        if (
            $target.exe -ine 'CalculatorApp.exe' -or
            $target.path -notmatch (
                '^' + $escaped +
                '\\Microsoft\.WindowsCalculator_[^\\]+\\CalculatorApp\.exe$'
            )
        ) {
            throw 'Unsupported control adapter'
        }

        if (
            $ControlId -cnotmatch '^(num[0-9]Button|plusButton|minusButton|multiplyButton|divideButton|equalButton|clearButton|clearEntryButton|decimalSeparatorButton)$'
        ) {
            throw 'Unsupported calculator control'
        }

        $label = [Text.Encoding]::UTF8.GetString(
            [Convert]::FromBase64String($Label64)
        )
    }

    $root = [System.Windows.Automation.AutomationElement]::FromHandle(
        [IntPtr]([long]$target.window)
    )

    if (
        $root.Current.ProcessId.ToString() -ne
        $target.process
    ) {
        throw 'Root mismatch'
    }

    $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker

    $pending = New-Object 'System.Collections.Generic.Stack[object]'

    $first = $walker.GetFirstChild($root)

    if ($null -ne $first) {
        $pending.Push($first)
    }

    $rows = New-Object 'System.Collections.Generic.List[object]'
    $matches = New-Object 'System.Collections.Generic.List[object]'

    $visited = 0

    while (
        $pending.Count -gt 0 -and
        $visited -lt 160
    ) {

        $node = $pending.Pop()
        $visited++

        $sibling = $walker.GetNextSibling($node)

        if ($null -ne $sibling) {
            $pending.Push($sibling)
        }

        $current = $node.Current

        if (
            $current.ProcessId.ToString() -ne
            $target.process
        ) {
            continue
        }

        $child = $walker.GetFirstChild($node)

        if ($null -ne $child) {
            $pending.Push($child)
        }

        $type = $current.ControlType.ProgrammaticName

        if (
            $type -notin @(
                'ControlType.Button',
                'ControlType.CheckBox',
                'ControlType.RadioButton',
                'ControlType.MenuItem',
                'ControlType.TabItem',
                'ControlType.ComboBox'
            )
        ) {
            continue
        }

        # No text, password or value field contents.

        $name = [string]$current.Name
        $id = [string]$current.AutomationId

        if ($name.Length -gt 100 -or $id.Length -gt 100) {
            continue
        }

        $row = [pscustomobject]@{
            name = $name
            id = $id
            type = $type
            enabled = [bool]$current.IsEnabled
            offscreen = [bool]$current.IsOffscreen
        }

        if ($rows.Count -lt 40) {
            $rows.Add($row)
        }

        if (
            $Action -eq 'invoke' -and
            $type -eq 'ControlType.Button' -and
            $id -ceq $ControlId
        ) {
            $matches.Add($node)
        }
    }

    if (!(Same $target (Target))) {
        throw 'Target changed'
    }

    if ($Action -eq 'invoke') {

        if (
            $pending.Count -gt 0 -or
            $matches.Count -ne 1
        ) {
            throw 'Ambiguous or incomplete target'
        }

        $button = $matches[0]
        $c = $button.Current

        if (
            $c.ProcessId.ToString() -ne $target.process -or
            $c.Name -cne $label -or
            $c.AutomationId -cne $ControlId -or
            !$c.IsEnabled -or
            $c.IsOffscreen
        ) {
            throw 'Control changed'
        }

        $pattern = $null

        if (
            !$button.TryGetCurrentPattern(
                [System.Windows.Automation.InvokePattern]::Pattern,
                [ref]$pattern
            )
        ) {
            throw 'Invoke unavailable'
        }

        if (!(Same $target (Target))) {
            throw 'Target changed'
        }

        $pattern.Invoke()

        @{
            status = 'invocation_sent'
            id = $ControlId
        } | ConvertTo-Json -Compress

    } else {

        @{
            status = 'inspected'
            window = $target.window
            process = $target.process
            start = $target.start
            exe = $target.exe
            controls = @($rows.ToArray())
            limited = (
                $pending.Count -gt 0 -or
                $rows.Count -ge 40
            )
        } | ConvertTo-Json -Depth 5 -Compress
    }

} catch {

    @{
        status = 'unavailable_or_target_changed'
    } | ConvertTo-Json -Compress
}